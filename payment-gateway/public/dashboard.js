const button = document.getElementById('refresh');
const status = document.getElementById('status');
const table = document.getElementById('logs');
const date = new Intl.DateTimeFormat('cs-CZ', { dateStyle: 'short', timeStyle: 'medium' });

async function refresh() {
  button.disabled = true;
  status.textContent = '';
  try {
    const response = await fetch('/api/webhooks/logs');
    if (!response.ok) throw new Error('Chyba při čtení historie.');
    const logs = await response.json();
    table.replaceChildren();
    if (!logs.length) status.textContent = 'Zatím nebyl odeslán žádný webhook.';
    for (const log of logs) {
      const row = table.insertRow();
      const pre = document.createElement('pre');
      pre.textContent = JSON.stringify(log.payload, null, 2);
      for (const value of [log.transaction_id, log.order_id, date.format(new Date(log.sent_at))]) {
        row.insertCell().textContent = value;
      }
      row.insertCell().append(pre);
      row.insertCell().textContent = log.http_status ?? 'Bez odpovědi';
      const delivery = row.insertCell();
      delivery.textContent = log.delivered ? 'Doručeno' : 'Nedoručeno. ' + log.error;
      delivery.className = log.delivered ? 'success' : 'warning';
    }
  } catch {
    status.textContent = 'Historii webhooků se nepodařilo načíst.';
  } finally {
    button.disabled = false;
  }
}

button.addEventListener('click', refresh);
refresh();
