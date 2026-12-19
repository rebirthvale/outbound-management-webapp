// =============================================================================
// EDIT OUTBOUND TRANSACTION : PATCH /api/v1/outbounds/:transactionId
// =============================================================================
// The same saga idea as create-outbound.js, for an unconfirmed transaction:
//   1. get the transaction    2. validate the new data
//   3. adjust the stock by the change in quantity
//   4. update the record      (if this fails, the stock adjustment is undone)
// The item of a transaction cannot be changed after it was created.
// =============================================================================
const { randomUUID } = require('crypto');
const { ApiError } = require('../../shared/errors');
const { callService } = require('../../shared/service-client');
const { retry } = require('./compensation');
const { passOn, publish } = require('./create-outbound');

const EDITABLE_FIELDS = ['quantity', 'destination', 'referenceNo', 'outboundDate', 'notes'];

async function editOutbound(transactionId, input, context) {
  const sagaId = randomUUID();
  const transactionPath = `/api/v1/outbound-transactions/${encodeURIComponent(transactionId)}`;

  // --- Step 1: get the current record ---------------------------------------------
  const current = await callService('OutboundTransactionService', 'GET', transactionPath, { context }).catch(passOn(404));
  if (!['Queued', 'Needs Review'].includes(current.status)) {
    throw new ApiError(409, 'INVALID_STATE', `A ${current.status} transaction cannot be edited`);
  }
  if (input.itemId !== undefined && input.itemId !== current.itemId) {
    throw new ApiError(400, 'VALIDATION_ERROR', 'The item of a transaction cannot be changed',
      { missingFields: [], invalidFields: [{ field: 'itemId', message: 'cannot be changed' }] });
  }
  if (input.version !== undefined && input.version !== current.version) {
    throw new ApiError(409, 'EDIT_CONFLICT', 'This transaction was changed by someone else. Reload it and try again.');
  }

  // --- Step 2: validate (a field that was not sent keeps its current value) -------
  const updated = { itemId: current.itemId };
  for (const field of EDITABLE_FIELDS) updated[field] = input[field] === undefined ? current[field] : input[field];
  await callService('ValidationService', 'POST', '/api/v1/validations/outbound', { body: updated, context })
    .catch(passOn(400));
  for (const field of ['destination', 'referenceNo', 'notes']) updated[field] = updated[field]?.trim() || null;

  // --- Step 3: adjust the stock, only when the quantity changed -------------------
  const quantityChanged = updated.quantity !== current.quantity;
  const adjust = (quantity, expectedQuantity, name) =>
    callService('InventoryService', 'POST', `/api/v1/inventory/reservations/${current.reservationId}/adjust`,
      { body: { quantity, expectedQuantity }, idempotencyKey: `${sagaId}:${name}`, context });
  let remainingStock;
  if (quantityChanged) {
    ({ remainingStock } = await adjust(updated.quantity, current.quantity, 'adjust').catch(passOn(409)));
  }

  // --- Step 4: update the record --------------------------------------------------
  let transaction;
  try {
    transaction = await callService('OutboundTransactionService', 'PATCH', transactionPath,
      { body: { ...updated, version: current.version }, context });
  } catch (err) {
    // If no answer came, the update may still have been saved: check before undoing.
    const saved = err.status >= 500
      ? await callService('OutboundTransactionService', 'GET', transactionPath, { context }).catch(() => null)
      : null;
    if (saved && saved.version === current.version + 1 && EDITABLE_FIELDS.every((f) => saved[f] === updated[f])) {
      transaction = saved;
    } else {
      // --- Compensation: put the stock back as it was ---------------------------
      console.error(`[saga ${context.correlationId}] updateTransaction failed: ${err.message}. Rolling back.`);
      const stockRestored = quantityChanged
        ? await retry('undo adjustReservation', context.correlationId,
          () => adjust(current.quantity, updated.quantity, 'undo-adjust'))
        : null;
      publish('OutboundRolledBack', context, current, { failedStep: 'updateTransaction', stockRestored });

      if (stockRestored !== false) await passOnConflict(err);
      throw new ApiError(500, 'SAGA_ROLLED_BACK',
        stockRestored === false
          ? 'The changes could not be saved and the stock needs manual correction. Contact the administrator.'
          : 'The changes could not be saved. The stock was restored.',
        { failedStep: 'updateTransaction', compensation: { stockRestored } });
    }
  }

  publish('OutboundUpdated', context, transaction, {
    changes: Object.fromEntries(EDITABLE_FIELDS
      .filter((field) => updated[field] !== current[field])
      .map((field) => [field, { from: current[field], to: updated[field] }])),
  });

  return {
    status: 200,
    body: {
      message: 'Outbound Transaction Updated Successfully',
      ...transaction,
      ...(remainingStock !== undefined && { remainingStock }),
      correlationId: context.correlationId,
    },
  };
}

// 404 and 409 are for the user to solve (duplicate reference, changed meanwhile).
function passOnConflict(err) {
  if ([404, 409].includes(err.status)) return passOn(404, 409)(err);
}

module.exports = { editOutbound };
