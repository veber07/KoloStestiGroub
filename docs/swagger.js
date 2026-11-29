const { readFileSync } = require('node:fs');
const path = require('node:path');

function mountDocs(app, express, swagger, yaml, service) {
  const spec = yaml.parse(readFileSync(path.join(__dirname, 'openapi.yaml'), 'utf8'));
  // Swagger volá pouze lokální endpointy. Úplný kontrakt je v repozitáři.
  for (const [route, operations] of Object.entries(spec.paths)) {
    const isGateway = operations.servers?.[0].url === 'http://localhost:4000';
    if (isGateway !== (service === 'gateway')) delete spec.paths[route];
    else delete operations.servers;
  }
  spec.servers = [{ url: '/' }];
  app.get('/docs/openapi.json', (req, res) => res.json(spec));
  app.get('/docs/', (req, res) => res.type('html').send(`<!doctype html>
<html lang="cs">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>KoloStestiGroub | Swagger UI</title>
  <link rel="stylesheet" href="/docs/swagger-ui.css">
</head>
<body>
  <div id="swagger-ui"></div>
  <script src="/docs/swagger-ui-bundle.js"></script>
  <script>
    SwaggerUIBundle({ url: '/docs/openapi.json', dom_id: '#swagger-ui', validatorUrl: null });
  </script>
</body>
</html>`));
  app.use('/docs', express.static(swagger.getAbsoluteFSPath(), { index: false }));
}

module.exports = mountDocs;
