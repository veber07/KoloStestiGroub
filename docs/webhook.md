# Webhook simulované platby

Brána odesílá po akci uživatele `POST http://localhost:3000/api/webhooks/payment`. Při založení platby povolí přesné adresy `${WHEEL_URL}/api/webhooks/payment` a `${WHEEL_URL}/shop?order=<order_id>`. Brána při odeslání webhooku nenásleduje HTTP přesměrování.

## Požadavek

```http
Content-Type: application/json
X-Webhook-Signature: <64 hexadecimálních znaků>
```

```json
{
  "event": "payment.completed",
  "transaction_id": "tx_998877",
  "order_id": "ord_1054",
  "status": "PAID",
  "paid_at": "2026-11-24T15:10:00Z"
}
```

Úspěšná simulovaná platba používá `payment.completed`, stav `PAID` a čas platby. Zrušení a simulovaná chyba používají `payment.failed`, stav `FAILED` a `paid_at: null`.

## HMAC SHA-256

Obě aplikace používají stejný `WEBHOOK_SECRET` z vlastního souboru `.env`. Brána převede payload na JSON jednou. Ze stejného řetězce, který odešle, spočítá podpis.

```js
const { createHmac } = require('node:crypto');
const body = JSON.stringify(payload);
const signature = createHmac('sha256', process.env.WEBHOOK_SECRET).update(body).digest('hex');
```

Kolo spočítá HMAC z původních bajtů těla a porovná oba podpisy pomocí `timingSafeEqual`. JSON parsuje až po ověření. Změna mezer nebo pořadí klíčů změní podepsané bajty.

## Stav a odpovědi

```text
PENDING ──> PAID
        └─> FAILED
```

Kolo ověří, že `transaction_id` odpovídá objednávce. Kontrola stavu, změna objednávky a připsání kreditů probíhají atomicky. Opakovaný webhook pro stejnou transakci se stejným konečným stavem znovu vrátí HTTP 200 a zůstatek zůstane stejný.

| HTTP | Význam |
| --- | --- |
| 200 | `{"received":true}` pro přijatý nebo opakovaný výsledek |
| 400 | Neplatné JSON tělo nebo pole |
| 401 | Chybějící nebo neplatný podpis |
| 404 | Neznámá objednávka |
| 409 | Nesouhlasí ID transakce nebo se webhook pokouší změnit konečný stav |
| 415 | Nepodporovaný typ či kódování těla |

## Nedostupnost

Pokud kolo nezaloží platbu na bráně, uloží objednávku jako `FAILED` a uživatel dostane HTTP 502. Pokud nedorazí webhook, výsledek platby zůstane uložený v bráně. Brána zaznamená neúspěšné doručení, HTTP status nebo chybějící odpověď a zobrazí informaci na stránce platby s odkazem zpět do kola. Kolo v takovém případě ponechá objednávku `PENDING`. Každá konečná akce spouští jeden pokus o doručení s limitem pěti sekund.
