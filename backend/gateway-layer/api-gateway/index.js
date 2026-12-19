// API GATEWAY (infrastructure, gateway layer). The only entry point for clients:
//   1. verifies the JWT on every route except login   -> 401
//   2. checks the role for the requested action       -> 403
//   3. finds the target in the Service Registry and forwards the request
const express = require('express');
const config = require('../../shared/config');
const registry = require('../../infrastructure/service-registry');
const { authenticate, authorize } = require('../../shared/auth');
const { ApiError, errorHandler } = require('../../shared/errors');
const { listen } = require('../../shared/service');
const routes = require('./routes');

// Longer than one service call, so the orchestrator can finish its compensation
// and answer before the gateway gives up.
const TIMEOUT_MS = 60000;
const FORWARDED_HEADERS = ['authorization', 'idempotency-key'];
if (config.faultInjection) FORWARDED_HEADERS.push('x-simulate-failure');

// The browser loads the web application from another port, so allow that origin.
const allowedOrigins = [`http://localhost:${config.ports.web}`, `http://127.0.0.1:${config.ports.web}`];
function cors(req, res, next) {
  const origin = req.get('Origin');
  res.vary('Origin');
  if (allowedOrigins.includes(origin)) {
    res.set({
      'Access-Control-Allow-Origin': origin,
      'Access-Control-Allow-Headers': 'Authorization, Content-Type, Idempotency-Key',
      'Access-Control-Allow-Methods': 'GET, POST, PATCH',
      'Access-Control-Expose-Headers': 'X-Correlation-Id',
    });
  }
  if (req.method === 'OPTIONS') return res.sendStatus(204);
  next();
}

function forwardTo(serviceName) {
  return async (req, res) => {
    const headers = { 'Content-Type': 'application/json' };
    for (const name of FORWARDED_HEADERS) if (req.get(name)) headers[name] = req.get(name);

    let response;
    let body;
    try {
      response = await fetch(registry.discover(serviceName).baseUrl + req.originalUrl, {
        method: req.method,
        headers,
        body: req.method === 'GET' ? undefined : JSON.stringify(req.body ?? {}),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      body = await response.text();
    } catch (err) {
      console.error(`[gateway] ${serviceName} is unreachable: ${err.message}`);
      throw new ApiError(500, 'SERVICE_UNAVAILABLE', 'The service is temporarily unavailable');
    }

    const correlationId = response.headers.get('X-Correlation-Id');
    if (correlationId) res.set('X-Correlation-Id', correlationId);
    res.status(response.status).type('application/json').send(body);
  };
}

function createApp() {
  const app = express();
  app.disable('x-powered-by');
  app.use(cors);

  // Public route
  app.post('/api/v1/auth/login', express.json({ limit: '50kb' }), forwardTo('AuthService'));

  // Everything below needs a valid JWT
  app.use(authenticate());
  app.use(express.json({ limit: '50kb' }));
  for (const route of routes) {
    app[route.method.toLowerCase()](route.path, authorize(route.roles), forwardTo(route.service));
  }

  app.use((req) => { throw new ApiError(404, 'NOT_FOUND', `No endpoint ${req.method} ${req.path}`); });
  app.use(errorHandler);
  return app;
}

async function start() {
  const server = await listen(createApp(), config.ports.gateway);
  console.log(`  ${'API Gateway'.padEnd(30)} http://localhost:${config.ports.gateway}`);
  return server;
}

module.exports = { start };
