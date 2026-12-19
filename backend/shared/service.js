// Common start-up code for every service: one Express app on its own port,
// with JSON parsing, correlation ID, JWT re-check and error handling.
const { randomUUID } = require('crypto');
const express = require('express');
const config = require('./config');
const registry = require('../infrastructure/service-registry');
const { authenticate } = require('./auth');
const { ApiError, errorHandler } = require('./errors');

// Uses the X-Correlation-Id of the caller, or starts a new one.
function correlationId(req, res, next) {
  req.correlationId = req.get('X-Correlation-Id') || randomUUID();
  res.set('X-Correlation-Id', req.correlationId);
  next();
}

// Demo only: "X-Simulate-Failure: <step>" makes that step answer 500.
function simulateFailure(step) {
  return (req, res, next) => {
    if (config.faultInjection && req.get('X-Simulate-Failure') === step) {
      throw new ApiError(500, 'SIMULATED_FAILURE', `Simulated failure in step "${step}"`);
    }
    next();
  };
}

// Listens, and resolves only when the port is really open.
function listen(app, port, host) {
  return new Promise((resolve, reject) => {
    const server = app.listen(port, host, (err) => (err ? reject(err) : resolve(server)));
  });
}

async function startService({ name, port, version = '1.0.0', sla, contract, router, isPublic = false }) {
  const app = express();
  app.disable('x-powered-by');
  app.use(correlationId);
  app.use(express.json({ limit: '50kb' }));
  // The gateway already checked the expiry strictly. The small tolerance here keeps
  // a token that expires mid-saga from blocking the compensation calls.
  if (!isPublic) app.use(authenticate({ clockTolerance: 60 }));
  app.use(router);
  app.use((req) => { throw new ApiError(404, 'NOT_FOUND', `No endpoint ${req.method} ${req.path}`); });
  app.use(errorHandler);

  // Services listen on the loopback address only: the gateway is the single entry point.
  const server = await listen(app, port, '127.0.0.1');
  registry.register({ name, version, sla, contract, baseUrl: `http://127.0.0.1:${port}` });
  console.log(`  ${name.padEnd(30)} http://127.0.0.1:${port}`);
  return server;
}

module.exports = { startService, listen, simulateFailure };
