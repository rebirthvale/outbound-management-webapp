// Starts every service, each as its own Express app on its own port, followed by
// the API Gateway and the web application. They run in one Node.js process so the
// in-memory Service Registry and Message Broker can be shared; all calls between
// the services still go over HTTP.
const path = require('path');
const express = require('express');
const config = require('./shared/config');
const { listen } = require('./shared/service');

const services = [
  // Gateway layer
  require('./gateway-layer/auth-service'),
  // Task layer
  require('./task-layer/outbound-orchestration-service'),
  // Entity and utility layer
  require('./entity-utility-layer/validation-service'),
  require('./entity-utility-layer/inventory-service'),
  require('./entity-utility-layer/outbound-transaction-service'),
  require('./entity-utility-layer/activity-log-service'),
];

async function startAll() {
  // Check each database first: a clear message now is better than a 500 later.
  for (const { pool } of services) if (pool) await pool.query('SELECT 1');

  const servers = [];
  console.log('Starting services:');
  for (const service of services) servers.push(await service.start());
  servers.push(await require('./gateway-layer/api-gateway').start());

  // Consumer layer: static files only. The browser calls the API Gateway itself.
  const web = express();
  web.disable('x-powered-by');
  web.get('/config.js', (req, res) => {
    res.type('js').send(`window.GATEWAY_PORT = ${config.ports.gateway};`);
  });
  web.use(express.static(path.join(__dirname, '..', 'frontend')));
  servers.push(await listen(web, config.ports.web));
  console.log(`\nWeb application: http://localhost:${config.ports.web}\n`);

  return async function stopAll() {
    await Promise.all(servers.map((server) => new Promise((resolve) => {
      server.close(resolve);
      server.closeAllConnections();
    })));
    await Promise.all(services.map(({ pool }) => pool?.end()));
  };
}

module.exports = { startAll };

if (require.main === module) {
  startAll().catch((err) => {
    console.error(`\nCould not start: ${err.message || err.code}`);
    if (err.code === 'EADDRINUSE') console.error('That port is in use. Stop the other program, or change the port in .env.');
    else if (err.code) console.error('Check that MySQL is running, the DB_* values in .env are right, and "npm run db:reset" was run.');
    process.exit(1);
  });
}
