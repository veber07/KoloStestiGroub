const get = (id) => document.getElementById(id);
const money = new Intl.NumberFormat('cs-CZ', { style: 'currency', currency: 'CZK', maximumFractionDigits: 0 });
const date = new Intl.DateTimeFormat('cs-CZ', { dateStyle: 'short', timeStyle: 'short' });
const orderStates = { PENDING: 'Čeká na potvrzení', PAID: 'Zaplaceno', FAILED: 'Neúspěšná nebo zrušená' };
const pathname = window.location.pathname.replace(/\/$/, '').toLowerCase() || '/';
let segmentCount = 0;
let rotation = 0;

async function api(path, method = 'GET', body) {
  let response;
  try {
    response = await fetch(path, {
      method,
      headers: body === undefined ? {} : { 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body)
    });
  } catch {
    throw new Error('Připojení k aplikaci se nezdařilo.');
  }
  const data = await response.json();
  if (!response.ok) throw Object.assign(new Error(data.error), { status: response.status });
  return data;
}

function showError(error) {
  get('notice').textContent = error.message;
}

function showUser(user) {
  get('auth').hidden = Boolean(user);
  get('account').hidden = !user;
  get('navigation').hidden = !user;
  if (!user) return;
  get('username').textContent = user.username;
  get('credits').textContent = user.credits;
}

function drawWheel(rewards) {
  const canvas = get('wheel');
  const ctx = canvas.getContext('2d');
  const radius = canvas.width / 2;
  const step = 2 * Math.PI / rewards.length;
  const colors = ['#274a7b', '#af5a28', '#2c6e69', '#844365', '#314e81', '#9f492d', '#27685f', '#7c4169'];
  rewards.forEach((reward, index) => {
    const start = -Math.PI / 2 + index * step;
    ctx.beginPath();
    ctx.moveTo(radius, radius);
    ctx.arc(radius, radius, radius, start, start + step);
    ctx.closePath();
    ctx.fillStyle = colors[index % colors.length];
    ctx.fill();
    ctx.strokeStyle = '#fff3d5';
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.save();
    ctx.translate(radius, radius);
    ctx.rotate(start + step / 2);
    ctx.fillStyle = '#fff';
    ctx.font = 'bold 39px system-ui';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(String(reward), radius * 0.72, 0);
    ctx.restore();
  });
  ctx.beginPath();
  ctx.arc(radius, radius, radius * 0.15, 0, 2 * Math.PI);
  ctx.fillStyle = '#fff3d5';
  ctx.fill();
}

get('spin').addEventListener('click', async () => {
  const button = get('spin');
  const result = get('spin-result');
  button.disabled = true;
  result.textContent = 'Kolo se točí…';
  try {
    const spin = await api('/api/wheel/spin', 'POST');
    // Šipka je nahoře. K ní přivedeme střed pole určeného serverem.
    const target = 360 - (spin.segment + 0.5) * 360 / segmentCount;
    const distance = (target - rotation % 360 + 360) % 360;
    const nextRotation = rotation + 4 * 360 + distance;
    const duration = matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 2200;
    const wheel = get('wheel');
    const animation = wheel.animate(
      [{ transform: `rotate(${rotation}deg)` }, { transform: `rotate(${nextRotation}deg)` }],
      { duration, easing: 'cubic-bezier(.13,.65,.18,1)', fill: 'forwards' }
    );
    await animation.finished;
    rotation = nextRotation % 360;
    wheel.style.transform = `rotate(${rotation}deg)`;
    animation.cancel();
    get('credits').textContent = spin.credits;
    result.textContent = spin.reward ? `Výhra ${spin.reward} kreditů.` : 'Tentokrát bez výhry.';
  } catch (error) {
    result.textContent = error.message;
  } finally {
    button.disabled = false;
  }
});

async function loadShop() {
  const packs = await api('/api/shop/packages');
  const container = get('packages');
  for (const pack of packs) {
    const card = document.createElement('article');
    const title = document.createElement('h2');
    const price = document.createElement('p');
    const button = document.createElement('button');
    title.textContent = pack.credits + ' kreditů';
    price.textContent = money.format(pack.amount);
    button.textContent = 'Vybrat balíček';
    button.setAttribute('aria-label', 'Vybrat balíček ' + pack.credits + ' kreditů');
    button.addEventListener('click', async () => {
      const buttons = container.querySelectorAll('button');
      buttons.forEach((item) => { item.disabled = true; });
      get('notice').textContent = '';
      try {
        const order = await api('/api/shop/order', 'POST', { package_id: pack.id });
        window.location.assign(order.payment_url);
      } catch (error) {
        showError(error);
        buttons.forEach((item) => { item.disabled = false; });
      }
    });
    card.append(title, price, button);
    container.append(card);
  }
  const orderId = new URLSearchParams(location.search).get('order');
  if (orderId) {
    const order = (await api('/api/shop/orders')).find((item) => item.order_id === orderId);
    get('order-result').textContent = order
      ? order.status === 'PAID' ? `Připsáno ${order.credits} kreditů.` : orderStates[order.status] + '.'
      : 'Objednávka nebyla nalezena.';
  }
}

function renderRows(id, rows, columns, emptyText) {
  const body = get(id);
  if (!rows.length) {
    const cell = body.insertRow().insertCell();
    cell.colSpan = columns;
    cell.textContent = emptyText;
  }
  for (const values of rows) {
    const row = body.insertRow();
    for (const value of values) row.insertCell().textContent = value;
  }
}

async function loadHistory() {
  const [spins, orders] = await Promise.all([api('/api/wheel/history'), api('/api/shop/orders')]);
  renderRows('spins', spins.map((spin) => [date.format(new Date(spin.created_at)), spin.cost, spin.reward]), 3,
    'Zatím jste netočili.');
  renderRows('orders', orders.map((order) => [
    date.format(new Date(order.created_at)), order.order_id, order.credits, money.format(order.amount), orderStates[order.status]
  ]), 5, 'Zatím nemáte objednávky.');
}

for (const action of ['login', 'register']) {
  get(action).addEventListener('submit', async (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    const button = form.querySelector('button');
    button.disabled = true;
    get('notice').textContent = '';
    try {
      await api('/api/auth/' + action, 'POST', Object.fromEntries(new FormData(form)));
      location.reload();
    } catch (error) {
      showError(error);
    } finally {
      button.disabled = false;
    }
  });
}

get('logout').addEventListener('click', async () => {
  try {
    await api('/api/auth/logout', 'POST');
    location.assign('/');
  } catch (error) {
    showError(error);
  }
});

async function loadPage() {
  let user;
  try {
    user = await api('/api/user');
  } catch (error) {
    if (error.status !== 401) throw error;
  }
  showUser(user);
  if (!user) return;
  document.querySelector(`nav a[href="${pathname}"]`)?.setAttribute('aria-current', 'page');
  if (pathname === '/shop') {
    get('shop').hidden = false;
    await loadShop();
  } else if (pathname === '/history') {
    get('history').hidden = false;
    await loadHistory();
  } else {
    get('game').hidden = false;
    const config = await api('/api/wheel/config');
    get('spin-cost').textContent = config.cost;
    segmentCount = config.rewards.length;
    drawWheel(config.rewards);
    get('spin').disabled = false;
  }
}

loadPage().catch(showError);
