// Starts a temporary, empty MySQL server (downloaded on first use) and points the
// application at it. Its data is deleted when it stops.
const { randomBytes } = require('crypto');
const { createDB } = require('mysql-memory-server');

async function startTempMySQL(port = 0) {
  const server = await createDB({ version: '8.4.x', logLevel: 'ERROR', port });
  Object.assign(process.env, {
    DB_HOST: '127.0.0.1',
    DB_PORT: String(server.port),
    DB_ADMIN_USER: server.username,
    DB_ADMIN_PASSWORD: '',
    ENABLE_FAULT_INJECTION: 'true',
  });
  process.env.JWT_SECRET ||= randomBytes(32).toString('hex');
  // The temporary server always uses the accounts of 05_service_users.sql
  for (const name of ['AUTH', 'INVENTORY', 'TRANSACTION', 'ACTIVITY_LOG']) {
    process.env[`${name}_DB_USER`] = `wms_${name.toLowerCase()}`;
    process.env[`${name}_DB_PASSWORD`] = `wms_${name.toLowerCase()}_pw`;
  }
  return server;
}

module.exports = { startTempMySQL };
