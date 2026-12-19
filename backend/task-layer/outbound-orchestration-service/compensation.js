// Compensating actions of the saga. Each one is safe to repeat, so it is tried
// three times before giving up and reporting it for manual correction.
const { callService } = require('../../shared/service-client');

async function retry(label, correlationId, action) {
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      await action();
      console.log(`[saga ${correlationId}] compensation: ${label} done`);
      return true;
    } catch (err) {
      console.error(`[saga ${correlationId}] compensation: ${label} attempt ${attempt} failed: ${err.message}`);
      await new Promise((resolve) => setTimeout(resolve, attempt * 200));
    }
  }
  return false;
}

// Undoes step 2/4 (releaseReservation) and step 3 (cancelTransaction).
// transactionCancelled is null when no transaction was saved.
async function compensate({ reservationId, transactionId, reason, sagaId, context }) {
  const reservationReleased = await retry('releaseReservation', context.correlationId, () =>
    callService('InventoryService', 'POST', `/api/v1/inventory/reservations/${reservationId}/release`,
      { idempotencyKey: `${sagaId}:release`, context }));

  const transactionCancelled = transactionId
    ? await retry('cancelTransaction', context.correlationId, () =>
      callService('OutboundTransactionService', 'PATCH', `/api/v1/outbound-transactions/${transactionId}/cancel`,
        { body: { reason }, context }))
    : null;

  return { reservationReleased, transactionCancelled };
}

module.exports = { compensate, retry };
