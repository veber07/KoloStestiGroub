# KoloStestiGroub

Školní projekt pro předmět webové aplikace. Dvě samostatné aplikace si přes HTTP předávají objednávky a výsledky simulovaných plateb. Virtuální kredity nemají peněžní hodnotu a nelze je vybrat ani směnit za peníze. Platební brána pracuje bez platebních údajů.

| Aplikace | Adresa | Úloha |
| --- | --- | --- |
| Kolo štěstí | [localhost:3000](http://localhost:3000) | Účet, kreditový zůstatek, animované kolo, obchod a historie |
| Platební brána | [localhost:4000](http://localhost:4000) | Simulované platby a [historie webhooků](http://localhost:4000/dashboard) |

Projekt používá Node.js, Express, SQLite z modulu `node:sqlite`, bcrypt, express-session, dotenv, HTML, CSS, vanilla JavaScript a OpenAPI se Swagger UI.

## Instalace a spuštění

Nainstalujte Node.js 24 nebo novější. V kořeni repozitáře spusťte v PowerShellu následující příkazy. Příkazy `Copy-Item` použijte při první konfiguraci.

```powershell
npm.cmd ci --prefix wheel-app
npm.cmd ci --prefix payment-gateway
Copy-Item wheel-app/.env.example wheel-app/.env
Copy-Item payment-gateway/.env.example payment-gateway/.env
```

Do obou souborů `.env` zapište stejnou náhodnou hodnotu `WEBHOOK_SECRET`. Pro `SESSION_SECRET` v aplikaci kola vytvořte druhou hodnotu. Příkaz pro vygenerování jedné hodnoty:

```powershell
node -p "require('node:crypto').randomBytes(32).toString('hex')"
```

Výchozí porty a adresy už jsou v příkladech konfigurace. Pokud je změníte, nastavte v obou souborech shodné `WHEEL_URL` a `GATEWAY_URL` s odpovídajícími porty. V prohlížeči používejte hostitele z konfigurace. Databáze se vytvoří při prvním startu. Session je pro lokální vývoj uložena v paměti a restart kola vyžaduje nové přihlášení.

Spusťte bránu a kolo ve dvou samostatných terminálech z kořene projektu.

```powershell
npm.cmd start --prefix payment-gateway
```

```powershell
npm.cmd start --prefix wheel-app
```

## Struktura

```text
wheel-app/         Aplikace kola, REST endpointy, české rozhraní a SQLite
payment-gateway/   Aplikace brány, HTTP webhook, dashboard a samostatná SQLite
docs/              Kontrakt OpenAPI, Swagger UI a dokumentace webhooku
tests/             Integrační testy přes HTTP s dočasnými databázemi
```

Obě aplikace mají vlastní `app.js`, `public/`, `routes/`, `database/`, `package.json` a `.env.example`.

## Komunikace

1. Kolo převezme ID balíčku z prohlížeče, vyhledá serverovou cenu a počet kreditů a uloží objednávku jako `PENDING`.
2. Zavolá `POST /api/payments/init` se svou callback a návratovou URL. Brána odpoví ID transakce a odkazem na platbu. Kolo uloží ID transakce a prohlížeč otevře odkaz.
3. Brána po akci uživatele uloží výsledek a odešle podepsaný webhook. Při doručení vrátí uživatele do obchodu.
4. Kolo ověří podpis a ID transakce. V jedné SQLite transakci zapíše konečný stav objednávky a při úspěchu připíše kredity.

- [Úplný kontrakt OpenAPI](docs/openapi.yaml)
- [Swagger UI Kola štěstí](http://localhost:3000/docs/)
- [Swagger UI platební brány](http://localhost:4000/docs/)
- [Podpis webhooku, stavový diagram a chybové odpovědi](docs/webhook.md)

## Ověření

Zaregistrujte se, otevřete obchod, vyberte balíček 100 kreditů a na bráně klikněte na **Zaplatit**. Po návratu obchod zobrazí připsání 100 kreditů. Na kole klikněte na **Zatočit** a v **Historii** ověřte platbu i výsledek zatočení. Vyzkoušejte také zrušení druhé platby a zkontrolujte oba webhooky na dashboardu brány. Výhra je náhodná a nový zůstatek odpovídá předchozímu zůstatku minus 10 kreditů plus výhra.

Automatické integrační testy spusťte z kořene po instalaci závislostí. Samy spouštějí obě aplikace s dočasnými databázemi a volnými porty.

```powershell
node --test tests/integration.test.js
```
