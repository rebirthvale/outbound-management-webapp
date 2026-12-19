// OUTBOUND ORCHESTRATION SERVICE (task). Coordinates the other services. It has no
// database and keeps no state between requests.
const express = require('express');
const config = require('../../shared/config');
const roles = require('../../shared/roles');
const { authorize } = require('../../shared/auth');
const { ApiError } = require('../../shared/errors');
const { startService } = require('../../shared/service');
const { createOutbound } = require('./create-outbound');
const { editOutbound } = require('./edit-outbound');

const router = express.Router();

// What travels with every downstream call of one request. startService() has
// already verified the JWT (req.user) and generated the X-Correlation-Id.
function contextOf(req) {
  return {
    user: req.user,
    authorization: req.get('Authorization'),
    correlationId: req.correlationId,
    simulateFailure: config.faultInjection ? req.get('X-Simulate-Failure') : undefined,
  };
}

function readBody(req) {
  return req.body && !Array.isArray(req.body) ? req.body : {};
}

// 2. Create Outbound Transaction
router.post('/api/v1/outbounds', authorize(roles.CREATE_OUTBOUND), async (req, res) => {
  const key = req.get('Idempotency-Key');
  if (key && key.length > 100) throw new ApiError(400, 'VALIDATION_ERROR', 'Idempotency-Key must be at most 100 characters');
  const { status, body } = await createOutbound(readBody(req), contextOf(req), key);
  res.status(status).json(body);
});

// 14. Edit Outbound Transaction
router.patch('/api/v1/outbounds/:transactionId', authorize(roles.EDIT_OUTBOUND), async (req, res) => {
  const { status, body } = await editOutbound(req.params.transactionId, readBody(req), contextOf(req));
  res.status(status).json(body);
});

module.exports = {
  start: () => startService({
    name: 'OutboundOrchestrationService',
    port: config.ports.orchestration,
    sla: { timeoutMs: 60000 },
    contract: ['POST /api/v1/outbounds', 'PATCH /api/v1/outbounds/:transactionId'],
    router,
  }),
};
