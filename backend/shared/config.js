// All settings come from environment variables (.env). See .env.example.
require('dotenv').config({ quiet: true });

const env = process.env;
const port = (name, fallback) => Number(env[name] || fallback);

if (!env.JWT_SECRET) {
  throw new Error('JWT_SECRET is not set. Copy .env.example to .env and fill it in (see README.md).');
}

const dbAccount = (prefix, database, user) => ({
  host: env.DB_HOST || '127.0.0.1',
  port: port('DB_PORT', 3306),
  database,
  user: env[`${prefix}_DB_USER`] || user,
  password: env[`${prefix}_DB_PASSWORD`] ?? `${user}_pw`,
});

module.exports = {
  jwt: { secret: env.JWT_SECRET, expiresInSeconds: Number(env.JWT_EXPIRES_IN_SECONDS || 3600) },
  faultInjection: env.ENABLE_FAULT_INJECTION === 'true',
  ports: {
    web: port('WEB_PORT', 3000),
    gateway: port('GATEWAY_PORT', 4000),
    auth: port('AUTH_PORT', 4001),
    orchestration: port('ORCHESTRATION_PORT', 4002),
    validation: port('VALIDATION_PORT', 4003),
    inventory: port('INVENTORY_PORT', 4004),
    transaction: port('TRANSACTION_PORT', 4005),
    activityLog: port('ACTIVITY_LOG_PORT', 4006),
  },
  // Database-per-service: each service gets only its own account.
  db: {
    auth: dbAccount('AUTH', 'auth_db', 'wms_auth'),
    inventory: dbAccount('INVENTORY', 'inventory_db', 'wms_inventory'),
    transaction: dbAccount('TRANSACTION', 'transaction_db', 'wms_transaction'),
    activityLog: dbAccount('ACTIVITY_LOG', 'activity_log_db', 'wms_activity_log'),
  },
};
