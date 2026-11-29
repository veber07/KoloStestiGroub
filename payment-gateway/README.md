# Simulovaná platební brána

Brána na portu 4000 zakládá platby, zobrazuje stránku konkrétní transakce a po zvolení výsledku odešle podepsaný webhook.

Návod k instalaci a nastavení je v [hlavním README](../README.md). Po nastavení spusťte v této složce `npm start`. SQLite databáze `database/gateway.sqlite` se vytvoří při startu. Historie je na [localhost:4000/dashboard](http://localhost:4000/dashboard) a Swagger UI na [localhost:4000/docs/](http://localhost:4000/docs/).
