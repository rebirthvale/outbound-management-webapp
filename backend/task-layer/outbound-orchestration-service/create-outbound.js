// =============================================================================
// CREATE OUTBOUND TRANSACTION : POST /api/v1/outbounds
// =============================================================================
// This is the business process of the use case. It is a SAGA: four steps in four
// separate services, each with its own database, so one SQL transaction cannot
// cover them all. When a later step fails, the earlier steps are undone with
// compensating calls instead.
//
//   Step                         Service                       If it fails
//   ---------------------------  ----------------------------  ------------------------
//   1. validate the input        ValidationService             400, nothing to undo
//   2. reserve the stock         InventoryService              409, nothing to undo
//   3. create the transaction    OutboundTransactionService    release the stock
//   4. commit the stock          InventoryService              release + cancel
//   5. publish OutboundCreated   Message Broker (async)        never fails the request
// =============================================================================
const { randomUUID } = require('crypto');
const broker = require('../../infrastructure/message-broker');
const { ApiError } = require('../../shared/errors');
const { callService } = require('../../shared/service-client');
const { compensate } = require('./compensation');

// Input: "input" is the JSON body sent by the client. "context" holds what came
// with the request: the user (from the JWT), the token and the correlation ID.
// Output: { status, body }, which the route handler sends back to the client.
async function createOutbound(input, context, clientKey) {
  // The Idempotency-Key identifies the client's request. The sagaId identifies
  // this attempt; the keys of the inventory calls are built from it.
  const requestKey = clientKey || randomUUID();
  const sagaId = randomUUID();

  // --- Before the saga: is this a retry of a request that already succeeded? ---
  // For example the user clicked twice, or the first answer was lost.
  if (clientKey) {
    const existing = await findByRequestKey(requestKey, context);
    if (existing) return alreadyCreated(existing, context);
  }

  // --- Step 1: validate ---------------------------------------------------------
  // Alternative flow 1: the service answers 400 "All Attributes Are Mandatory",
  // and that answer is passed on to the client (see passOn below).
  await callService('ValidationService', 'POST', '/api/v1/validations/outbound', { body: input, context })
    .catch(passOn(400));

  const outbound = {
    itemId: input.itemId.trim(),
    quantity: input.quantity,
    destination: input.destination.trim(),
    referenceNo: input.referenceNo.trim(),
    outboundDate: input.outboundDate,
    notes: input.notes?.trim() || null,
  };

  // --- Step 2: reserve the stock (check and hold in one call) -------------------
  // Alternative flow 2: the service answers 409 "Insufficient stock quantity".
  const reservation = await callService('InventoryService', 'POST', '/api/v1/inventory/reservations', {
    body: { itemId: outbound.itemId, quantity: outbound.quantity, referenceNo: outbound.referenceNo },
    idempotencyKey: `${sagaId}:reserve`,
    context,
  }).catch((err) => {
    if (err.body?.code === 'ITEM_NOT_FOUND') {
      throw new ApiError(400, 'VALIDATION_ERROR', err.body.message,
        { missingFields: [], invalidFields: [{ field: 'itemId', message: 'does not exist' }] });
    }
    return passOn(409)(err);
  });

  // From here on stock is being held, so every failure must be compensated.
  let transaction = null;
  let step = 'createTransaction';
  let remainingStock;
  try {
    // --- Step 3: create the transaction, with status "Queued" -------------------
    // createdBy comes from the verified JWT, never from the client's body.
    transaction = await callService('OutboundTransactionService', 'POST', '/api/v1/outbound-transactions', {
      body: { ...outbound, reservationId: reservation.reservationId, createdBy: context.user.id },
      idempotencyKey: requestKey,
      context,
    }).catch(async (err) => {
      if (err.body?.code !== 'DUPLICATE_REQUEST') throw err;
      // The request key is already stored. If it is our own reservation, our first
      // call did work and only its answer was lost: simply continue.
      const existing = await findByRequestKey(requestKey, context);
      if (existing?.reservationId === reservation.reservationId) return existing;
      throw err;
    });

    // --- Step 4: commit the reservation (permanently deduct the stock) ----------
    step = 'commitReservation';
    ({ remainingStock } = await callService(
      'InventoryService', 'POST', `/api/v1/inventory/reservations/${reservation.reservationId}/commit`,
      { idempotencyKey: `${sagaId}:commit`, context }));
  } catch (err) {
    // --- Saga compensation: undo the completed steps ----------------------------
    console.error(`[saga ${context.correlationId}] ${step} failed: ${err.message}. Rolling back.`);
    if (!transaction && err.status >= 500) {
      // No answer does not mean "not saved", so look before deciding.
      transaction = await findByRequestKey(requestKey, context).catch(() => null);
    }
    const compensation = await compensate({
      reservationId: reservation.reservationId,
      transactionId: transaction?.transactionId,
      reason: `Saga rollback: ${step} failed`,
      sagaId,
      context,
    });

    // A second copy of the same request won the race: give its result.
    if (err.body?.code === 'DUPLICATE_REQUEST') {
      const existing = await findByRequestKey(requestKey, context);
      if (existing) return alreadyCreated(existing, context);
    }

    publish('OutboundRolledBack', context, transaction, {
      referenceNo: outbound.referenceNo, failedStep: step, ...compensation,
    });

    // The reference number is already in use: the user can fix this, so it is a 409.
    if (step === 'createTransaction' && err.status === 409) return passOn(409)(err);

    const complete = compensation.reservationReleased && compensation.transactionCancelled !== false;
    throw new ApiError(500, 'SAGA_ROLLED_BACK',
      complete
        ? 'The outbound transaction could not be completed. All changes were rolled back.'
        : 'The outbound transaction could not be completed and needs manual correction. Contact the administrator.',
      { failedStep: step, compensation });
  }

  // --- Step 5: publish the event --------------------------------------------------
  // publish() returns at once. The Activity Log Service writes the audit record
  // later, so the client does not wait for it.
  publish('OutboundCreated', context, transaction, {
    itemId: outbound.itemId, quantity: outbound.quantity, referenceNo: outbound.referenceNo,
  });

  return {
    status: 201,
    body: {
      message: 'Outbound transaction created successfully',
      ...transaction,
      remainingStock,
      correlationId: context.correlationId,
    },
  };
}

// --- Helpers ----------------------------------------------------------------------

async function findByRequestKey(requestKey, context) {
  const query = `idempotencyKey=${encodeURIComponent(requestKey)}`;
  const { data } = await callService('OutboundTransactionService', 'GET', `/api/v1/outbound-transactions?${query}`, { context });
  return data[0] || null;
}

function alreadyCreated(transaction, context) {
  return {
    status: 200,
    body: {
      message: 'This request was already processed. Returning the existing transaction.',
      ...transaction,
      correlationId: context.correlationId,
    },
  };
}

// Passes an expected error (such as 400 or 409) of a called service on to the
// client. Anything else is unexpected and becomes a 500.
function passOn(...expectedStatuses) {
  return (err) => {
    if (!expectedStatuses.includes(err.status)) throw err;
    const { code, message, correlationId, ...details } = err.body;
    throw new ApiError(err.status, code, message, details);
  };
}

function publish(type, context, transaction, details) {
  broker.publish(type, {
    userId: context.user.id,
    username: context.user.username,
    entityType: 'OutboundTransaction',
    entityId: transaction ? String(transaction.transactionId) : null,
    correlationId: context.correlationId,
    details: { ...(transaction && { transactionNo: transaction.transactionNo }), ...details },
  });
}

module.exports = { createOutbound, passOn, publish };
