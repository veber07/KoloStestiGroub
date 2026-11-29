const assert = require('node:assert/strict');
const { test } = require('node:test');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const { createHmac, randomBytes } = require('node:crypto');
const { mkdtemp, rm } = require('node:fs/promises');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');

async function freePort() {
  const server = net.createServer().listen(0);
  await once(server, 'listening');
  const { port } = server.address();
  await new Promise((resolve) => server.close(resolve));
  return port;
}

async function start(service, env, port, directory) {
  const child = spawn(process.execPath, ['app.js'], {
    cwd: path.join(__dirname, '..', service),
    env: { ...process.env, ...env, PORT: String(port), DB_PATH: path.join(directory, service + '.sqlite') }
  });
  const output = [];
  child.stdout.on('data', (chunk) => output.push(chunk.toString()));
  child.stderr.on('data', (chunk) => output.push(chunk.toString()));
  try {
    const deadline = Date.now() + 30000;
    while (Date.now() < deadline && child.exitCode === null) {
      try {
        const response = await fetch('http://localhost:' + port + '/docs/openapi.json', {
          signal: AbortSignal.timeout(500)
        });
        await response.body?.cancel();
        if (response.ok) return child;
      } catch {
        // Server se ještě spouští.
      }
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    throw new Error('Služba se nespustila. ' + output.join(''));
  } catch (error) {
    await stop(child);
    throw error;
  }
}

async function stop(child) {
  if (!child || child.exitCode !== null || child.signalCode !== null) return;
  const closed = once(child, 'exit');
  child.kill();
  await closed;
}

test('Integrace Kola štěstí a platební brány', async (t) => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'kolo-test-'));
  let wheel;
  let gateway;
  t.after(async () => {
    await Promise.all([stop(wheel), stop(gateway)]);
    await rm(directory, { recursive: true, force: true });
  });
  const wheelPort = await freePort();
  let gatewayPort = await freePort();
  while (wheelPort === gatewayPort) gatewayPort = await freePort();
  const wheelUrl = 'http://localhost:' + wheelPort;
  const gatewayUrl = 'http://localhost:' + gatewayPort;
  const secret = randomBytes(32).toString('hex');
  const env = { WHEEL_URL: wheelUrl, GATEWAY_URL: gatewayUrl, WEBHOOK_SECRET: secret, SESSION_SECRET: secret };
  wheel = await start('wheel-app', env, wheelPort, directory);
  gateway = await start('payment-gateway', env, gatewayPort, directory);

  let cookie;
  async function request(url, { body, status = 200, method = 'GET', headers = {} } = {}) {
    const options = { method, headers, redirect: 'manual', signal: AbortSignal.timeout(9000) };
    if (body !== undefined) {
      options.body = typeof body === 'string' ? body : JSON.stringify(body);
      options.headers = { 'Content-Type': 'application/json', ...headers };
    }
    const response = await fetch(url, options);
    const contentType = response.headers.get('content-type');
    const data = contentType?.includes('application/json') ? await response.json() : await response.text();
    assert.equal(response.status, status, method + ' ' + url + ' ' + JSON.stringify(data).slice(0, 200));
    return { data, headers: response.headers };
  }

  function account(endpoint, options = {}) {
    return request(wheelUrl + endpoint, { ...options, headers: { Cookie: cookie, ...options.headers } });
  }

  async function balance(expected) {
    assert.equal((await account('/api/user')).data.credits, expected);
  }

  async function createOrder(packageId = '100') {
    const { data } = await account('/api/shop/order', {
      method: 'POST', body: { package_id: packageId, amount: 1, credits: 9999 }, status: 201
    });
    return data;
  }

  function finish(order, action, status = 303) {
    return request(gatewayUrl + '/api/payments/' + order.transaction_id + '/' + action, { method: 'POST', status });
  }

  function webhook(payload, status, signature) {
    // Ověřujeme netriviální formátování a podpis z přesného těla.
    const body = typeof payload === 'string' ? payload : JSON.stringify(payload, null, 2) + '\n';
    const signed = signature ?? createHmac('sha256', secret).update(body).digest('hex');
    return request(wheelUrl + '/api/webhooks/payment', {
      method: 'POST', body, status, headers: { 'X-Webhook-Signature': signed }
    });
  }

  await t.test('Registrace, ověření hesla, přihlášení, odhlášení a chráněné endpointy', async () => {
    const credentials = { username: 'student', password: 'testHeslo123' };
    await request(wheelUrl + '/api/user', { status: 401 });
    await request(wheelUrl + '/api/auth/register', { method: 'POST', body: {}, status: 400 });
    const { headers, data } = await request(wheelUrl + '/api/auth/register', {
      method: 'POST', body: credentials, status: 201
    });
    assert.equal(data.username, credentials.username);
    assert.equal(data.credits, 0);
    assert.equal('password_hash' in data, false);
    cookie = headers.get('set-cookie').split(';')[0];
    await account('/api/auth/logout', { method: 'POST' });
    await account('/api/user', { status: 401 });
    await request(wheelUrl + '/api/auth/register', {
      method: 'POST', body: { ...credentials, username: 'STUDENT' }, status: 409
    });
    await request(wheelUrl + '/api/auth/login', {
      method: 'POST', body: { ...credentials, password: 'SpatneHeslo' }, status: 401
    });
    const login = await request(wheelUrl + '/api/auth/login', { method: 'POST', body: credentials });
    const session = login.headers.get('set-cookie');
    assert.match(session, /HttpOnly/i);
    assert.match(session, /SameSite=Lax/i);
    cookie = session.split(';')[0];
    await balance(0);
  });

  await t.test('Nedostatek kreditů nezanechá zatočení v historii', async () => {
    await account('/api/wheel/spin', { method: 'POST', status: 409 });
    assert.deepEqual((await account('/api/wheel/history')).data, []);
    await balance(0);
  });

  let paidOrder;
  let paidPayload;
  await t.test('Objednávka, přesměrování, úspěšná platba a připsání přesně 100 kreditů', async () => {
    await account('/api/shop/order', { method: 'POST', body: { package_id: 'fake' }, status: 400 });
    const { data: packs } = await request(wheelUrl + '/api/shop/packages');
    assert.deepEqual(packs.map(({ amount, credits }) => [amount, credits]), [[50, 100], [100, 250], [200, 600]]);
    paidOrder = await createOrder();
    assert.equal(paidOrder.payment_url, gatewayUrl + '/pay/' + paidOrder.transaction_id);
    const [pending] = (await account('/api/shop/orders')).data;
    assert.equal(pending.status, 'PENDING');
    assert.equal(pending.amount, 50);
    assert.equal(pending.credits, 100);
    await balance(0);
    const page = await request(paidOrder.payment_url);
    assert.match(page.data, /Zaplatit/);
    const result = await finish(paidOrder, 'complete');
    assert.equal(result.headers.get('location'), wheelUrl + '/shop?order=' + paidOrder.order_id);
    await request(result.headers.get('location'));
    await balance(100);
    assert.equal((await account('/api/shop/orders')).data[0].status, 'PAID');
    const [log] = (await request(gatewayUrl + '/api/webhooks/logs')).data;
    assert.equal(log.order_id, paidOrder.order_id);
    assert.equal(log.transaction_id, paidOrder.transaction_id);
    assert.equal(log.http_status, 200);
    assert.equal(log.delivered, true);
    paidPayload = log.payload;
    assert.equal(paidPayload.event, 'payment.completed');
    assert.equal(paidPayload.status, 'PAID');
    await finish(paidOrder, 'complete', 409);
  });

  await t.test('Souběžná opakování webhooku jsou idempotentní a konečný stav je neměnný', async () => {
    const replies = await Promise.all([webhook(paidPayload, 200), webhook(paidPayload, 200)]);
    for (const reply of replies) assert.deepEqual(reply.data, { received: true });
    await webhook({ ...paidPayload, transaction_id: 'tx_jina' }, 409);
    await webhook({ ...paidPayload, order_id: 'ord_jina' }, 404);
    await webhook({ ...paidPayload, event: 'payment.failed', status: 'FAILED', paid_at: null }, 409);
    await balance(100);
  });

  await t.test('Neplatný či chybějící HMAC a změna těla jsou odmítnuty před připsáním', async () => {
    const order = await createOrder('250');
    const payload = { ...paidPayload, order_id: order.order_id, transaction_id: order.transaction_id };
    const signature = createHmac('sha256', secret).update(JSON.stringify(payload)).digest('hex');
    await webhook(payload, 401, signature); // Podpis kompaktního JSON, odeslané tělo obsahuje mezery.
    await webhook(payload, 401, '0'.repeat(64));
    await request(wheelUrl + '/api/webhooks/payment', { method: 'POST', body: payload, status: 401 });
    await balance(100);
    assert.equal((await account('/api/shop/orders')).data[0].status, 'PENDING');
    await finish(order, 'cancel');
    await balance(100);
  });

  await t.test('Zrušení a simulovaná chyba nepřipíšou kredity', async () => {
    for (const action of ['cancel', 'fail']) {
      const order = await createOrder();
      const { headers } = await finish(order, action);
      assert.equal(headers.get('location'), wheelUrl + '/shop?order=' + order.order_id);
      const history = (await account('/api/shop/orders')).data;
      assert.equal(history.find((item) => item.order_id === order.order_id).status, 'FAILED');
      const [entry] = (await request(gatewayUrl + '/api/webhooks/logs')).data;
      assert.equal(entry.payload.status, 'FAILED');
      assert.equal(entry.payload.paid_at, null);
      assert.equal(entry.delivered, true);
    }
    await balance(100);
  });

  await t.test('Zatočení vrátí správné pole, zůstatek a historii', async () => {
    const { data: config } = await account('/api/wheel/config');
    const { data: result } = await account('/api/wheel/spin', { method: 'POST', body: { reward: 999 } });
    assert.equal(result.cost, 10);
    assert.equal(result.reward, config.rewards[result.segment]);
    assert.equal(result.credits, 100 - 10 + result.reward);
    await balance(result.credits);
    const [spin] = (await account('/api/wheel/history')).data;
    assert.equal(spin.cost, 10);
    assert.equal(spin.reward, result.reward);
  });

  await t.test('Brána odmítne cizí adresy a neznámou transakci', async () => {
    const input = {
      order_id: 'ord_test',
      user_id: 12,
      amount: 50,
      currency: 'CZK',
      credits_to_add: 100,
      callback_url: wheelUrl + '/api/webhooks/payment',
      return_url: wheelUrl + '/shop?order=ord_test'
    };
    for (const key of ['callback_url', 'return_url']) {
      await request(gatewayUrl + '/api/payments/init', {
        method: 'POST', body: { ...input, [key]: 'http://example.invalid/' }, status: 400
      });
    }
    await request(gatewayUrl + '/pay/tx_neznama', { status: 404 });
    await finish({ transaction_id: 'tx_neznama' }, 'complete', 404);
  });

  await t.test('Swagger UI a OpenAPI jsou dostupné pro obě služby', async () => {
    const [wheelSpec, gatewaySpec] = await Promise.all([
      request(wheelUrl + '/docs/openapi.json'), request(gatewayUrl + '/docs/openapi.json')
    ]);
    assert.ok(wheelSpec.data.paths['/api/wheel/spin'].post);
    assert.ok(gatewaySpec.data.paths['/api/payments/init'].post);
    assert.equal(wheelSpec.data.paths['/api/payments/init'], undefined);
    for (const url of [wheelUrl, gatewayUrl]) {
      assert.match((await request(url + '/docs/')).data, /SwaggerUIBundle/);
    }
  });

  await t.test('Výpadek brány označí objednávku jako FAILED', async () => {
    await stop(gateway);
    await account('/api/shop/order', { method: 'POST', body: { package_id: '600' }, status: 502 });
    const [order] = (await account('/api/shop/orders')).data;
    assert.equal(order.status, 'FAILED');
    assert.equal(order.transaction_id, null);
    gateway = await start('payment-gateway', env, gatewayPort, directory);
  });

  await t.test('Výpadek kola se uloží do historie doručení a platba zůstane finální', async () => {
    const order = await createOrder();
    const initial = (await account('/api/user')).data.credits;
    await stop(wheel);
    const result = await finish(order, 'complete');
    assert.equal(result.headers.get('location'), '/pay/' + order.transaction_id);
    assert.match((await request(order.payment_url)).data, /nepodařilo doručit/);
    const [log] = (await request(gatewayUrl + '/api/webhooks/logs')).data;
    assert.equal(log.transaction_id, order.transaction_id);
    assert.equal(log.delivered, false);
    assert.equal(log.http_status, null);
    assert.equal(log.payload.status, 'PAID');
    await finish(order, 'complete', 409);
    wheel = await start('wheel-app', env, wheelPort, directory);
    const login = await request(wheelUrl + '/api/auth/login', {
      method: 'POST', body: { username: 'student', password: 'testHeslo123' }
    });
    cookie = login.headers.get('set-cookie').split(';')[0];
    await balance(initial);
    const stillPending = (await account('/api/shop/orders')).data.find((item) => item.order_id === order.order_id);
    assert.equal(stillPending.status, 'PENDING');
  });
});
