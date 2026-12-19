// HTTP client for service-to-service calls. It discovers the address in the
// Service Registry and passes the JWT, correlation ID and idempotency key along.
const registry = require('../infrastructure/service-registry');

const TIMEOUT_MS = 5000;

// Thrown when a called service answers with an error or cannot be reached (status 503).
class ServiceCallError extends Error {
  constructor(service, status, body) {
    super(`${service} answered ${status}: ${body?.message || 'no message'}`);
    this.service = service;
    this.status = status;
    this.body = body || {};
  }
}

async function callService(service, method, path, { body, idempotencyKey, context }) {
  const headers = {
    'Content-Type': 'application/json',
    Authorization: context.authorization,
    'X-Correlation-Id': context.correlationId,
  };
  if (idempotencyKey) headers['Idempotency-Key'] = idempotencyKey;
  if (context.simulateFailure) headers['X-Simulate-Failure'] = context.simulateFailure;

  // If no answer arrives we cannot know whether the call was applied. A read, or a
  // call with an Idempotency-Key, is safe to send once more.
  const attempts = method === 'GET' || idempotencyKey ? 2 : 1;
  for (let attempt = 1; ; attempt++) {
    try {
      const response = await fetch(registry.discover(service).baseUrl + path, {
        method,
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      const data = await response.json();
      if (!response.ok) throw new ServiceCallError(service, response.status, data);
      return data;
    } catch (err) {
      if (err instanceof ServiceCallError) throw err;
      if (attempt >= attempts) throw new ServiceCallError(service, 503, { message: `Unreachable (${err.message})` });
    }
  }
}

module.exports = { callService, ServiceCallError };
