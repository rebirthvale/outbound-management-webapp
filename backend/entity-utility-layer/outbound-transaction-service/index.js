// OUTBOUND TRANSACTION SERVICE (entity). Owns transaction_db and the life cycle:
//   Queued -> Confirmed
//   Queued -> Needs Review -> (edited) Queued, or -> Confirmed
//   Queued / Needs Review -> Cancelled (saga compensation)
const express = require('express');
const config = require('../../shared/config');
const roles = require('../../shared/roles');
const broker = require('../../infrastructure/message-broker');
const { authorize } = require('../../shared/auth');
const { isRealDate } = require('../../shared/dates');
const { createPool, withTransaction } = require('../../shared/db');
const { ApiError } = require('../../shared/errors');
const { startService, simulateFailure } = require('../../shared/service');

const pool = createPool(config.db.transaction);
const router = express.Router();

const STATUSES = ['Queued', 'Needs Review', 'Confirmed', 'Cancelled'];
const COLUMNS = `transaction_id AS transactionId, transaction_no AS transactionNo, item_id AS itemId, quantity, destination,
  reference_no AS referenceNo, outbound_date AS outboundDate, notes, status, reservation_id AS reservationId,
  verified_quantity AS verifiedQuantity, override_reason AS overrideReason, review_reason AS reviewReason,
  cancel_reason AS cancelReason, confirmed_by AS confirmedBy, confirmed_at AS confirmedAt, created_by AS createdBy,
  created_by_username AS createdByUsername, version, created_at AS createdAt, updated_at AS updatedAt`;

const badRequest = (message, details) => new ApiError(400, 'VALIDATION_ERROR', message, details);
const isOpen = (transaction) => ['Queued', 'Needs Review'].includes(transaction.status);

async function findTransaction(db, transactionId, { lock = false } = {}) {
  let row;
  if (/^\d{1,9}$/.test(transactionId)) {
    [[row]] = await db.execute(
      `SELECT ${COLUMNS} FROM outbound_transactions WHERE transaction_id = ? ${lock ? 'FOR UPDATE' : ''}`, [transactionId]);
  }
  if (!row) throw new ApiError(404, 'TRANSACTION_NOT_FOUND', `Outbound transaction ${transactionId} was not found`);
  return row;
}

// Locks the row, lets work() check the rules and choose the changes, saves them
// and returns the new record. work() returns null when nothing has to change.
function changeTransaction(transactionId, work) {
  return withTransaction(pool, async (connection) => {
    const current = await findTransaction(connection, transactionId, { lock: true });
    const changes = work(current);
    if (!changes) return current;
    const columns = Object.keys(changes); // fixed names from the code below, never user input
    await connection.execute(
      `UPDATE outbound_transactions SET ${columns.map((c) => `${c} = ?`).join(', ')}, version = version + 1
       WHERE transaction_id = ?`, [...Object.values(changes), transactionId]);
    return findTransaction(connection, transactionId);
  });
}

function duplicateReference(referenceNo) {
  return new ApiError(409, 'DUPLICATE_REFERENCE', `Reference number ${referenceNo} is already used by another transaction`,
    { field: 'referenceNo' });
}

function publish(type, req, transaction, details) {
  broker.publish(type, {
    userId: req.user.id,
    username: req.user.username,
    entityType: 'OutboundTransaction',
    entityId: String(transaction.transactionId),
    correlationId: req.correlationId,
    details: { transactionNo: transaction.transactionNo, ...details },
  });
}

function readQuantity(value, minimum) {
  if (!Number.isInteger(value) || value < minimum || value > 1000000) {
    throw badRequest(`verifiedQuantity must be a whole number of at least ${minimum}`, { field: 'verifiedQuantity' });
  }
  return value;
}

function readReason(value, name) {
  const reason = typeof value === 'string' ? value.trim() : '';
  if (reason.length > 500) throw badRequest(`${name} must be at most 500 characters`, { field: name });
  return reason || null;
}

// 8. Create Transaction (called by the orchestrator only)
router.post('/api/v1/outbound-transactions',
  authorize(roles.CREATE_OUTBOUND), simulateFailure('create'), async (req, res) => {
    const { itemId, quantity, destination, referenceNo, outboundDate, notes, reservationId, createdBy } = req.body || {};
    if (![itemId, quantity, destination, referenceNo, outboundDate, reservationId, createdBy].every(Boolean)) {
      throw badRequest('All Attributes Are Mandatory');
    }
    const idempotencyKey = req.get('Idempotency-Key') || null;

    try {
      const transaction = await withTransaction(pool, async (connection) => {
        const [{ insertId }] = await connection.execute(
          `INSERT INTO outbound_transactions (item_id, quantity, destination, reference_no, outbound_date, notes,
             reservation_id, created_by, created_by_username, idempotency_key)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [itemId, quantity, destination, referenceNo, outboundDate, notes || null,
            reservationId, createdBy, req.user.username, idempotencyKey]);
        const transactionNo = `OUT-${new Date().getUTCFullYear()}-${String(insertId).padStart(5, '0')}`;
        await connection.execute(
          'UPDATE outbound_transactions SET transaction_no = ? WHERE transaction_id = ?', [transactionNo, insertId]);
        return findTransaction(connection, String(insertId));
      });
      res.status(201).json(transaction);
    } catch (err) {
      if (err.code !== 'ER_DUP_ENTRY') throw err;
      // A repeated request breaks both unique rules (key and reference number) and MySQL
      // names only one of them, so look the key up to tell the two cases apart.
      const [[sameRequest]] = await pool.execute(
        'SELECT 1 FROM outbound_transactions WHERE created_by = ? AND idempotency_key = ?', [createdBy, idempotencyKey]);
      if (sameRequest) {
        throw new ApiError(409, 'DUPLICATE_REQUEST', 'This request was already processed');
      }
      throw duplicateReference(referenceNo);
    }
  });

// 18. List Transactions. "idempotencyKey" finds the caller's own earlier request;
// the orchestrator uses it to recognise a repeated create.
router.get('/api/v1/outbound-transactions', async (req, res) => {
  const { dateFrom, dateTo, status, search, idempotencyKey } = req.query;
  const where = [];
  const values = [];

  if (dateFrom) {
    if (!isRealDate(dateFrom)) throw badRequest('dateFrom must be a valid date (YYYY-MM-DD)');
    where.push('outbound_date >= ?');
    values.push(dateFrom);
  }
  if (dateTo) {
    if (!isRealDate(dateTo)) throw badRequest('dateTo must be a valid date (YYYY-MM-DD)');
    where.push('outbound_date <= ?');
    values.push(dateTo);
  }
  if (dateFrom && dateTo && dateFrom > dateTo) throw badRequest('The start date must not be after the end date');
  if (status) {
    if (!STATUSES.includes(status)) throw badRequest(`status must be one of: ${STATUSES.join(', ')}`);
    where.push('status = ?');
    values.push(status);
  }
  if (search) {
    const pattern = `%${String(search).replace(/[\\%_]/g, '\\$&')}%`;
    where.push('(transaction_no LIKE ? OR reference_no LIKE ? OR destination LIKE ? OR item_id LIKE ?)');
    values.push(pattern, pattern, pattern, pattern);
  }
  if (idempotencyKey) {
    where.push('created_by = ? AND idempotency_key = ?');
    values.push(req.user.id, String(idempotencyKey));
  }

  const page = Number(req.query.page ?? 1);
  const limit = Number(req.query.limit ?? 10);
  if (![page, limit].every((n) => Number.isInteger(n) && n >= 1 && n <= 1e6)) {
    throw badRequest('page and limit must be positive whole numbers');
  }
  const size = Math.min(limit, 100);
  const filter = where.length ? `WHERE ${where.join(' AND ')}` : '';

  const [[{ total }]] = await pool.query(`SELECT COUNT(*) AS total FROM outbound_transactions ${filter}`, values);
  const [data] = await pool.query(
    `SELECT ${COLUMNS} FROM outbound_transactions ${filter}
     ORDER BY outbound_date DESC, transaction_id DESC LIMIT ? OFFSET ?`, [...values, size, (page - 1) * size]);
  res.json({ data, page, limit: size, total });
});

// 9. Get Transaction Detail
router.get('/api/v1/outbound-transactions/:transactionId', async (req, res) => {
  res.json(await findTransaction(pool, req.params.transactionId));
});

// 17. Update Transaction (called by the orchestrator only). Saving a correction
// puts a transaction that needed review back in the queue, to be verified again.
router.patch('/api/v1/outbound-transactions/:transactionId',
  authorize(roles.EDIT_OUTBOUND), simulateFailure('update'), async (req, res) => {
    const { quantity, destination, referenceNo, outboundDate, notes, version } = req.body || {};
    if (![quantity, destination, referenceNo, outboundDate].every(Boolean)) throw badRequest('All Attributes Are Mandatory');
    try {
      const transaction = await changeTransaction(req.params.transactionId, (current) => {
        if (!isOpen(current)) throw new ApiError(409, 'INVALID_STATE', `A ${current.status} transaction cannot be edited`);
        if (version !== undefined && version !== current.version) {
          throw new ApiError(409, 'EDIT_CONFLICT', 'This transaction was changed by someone else. Reload it and try again.');
        }
        return {
          quantity,
          destination,
          reference_no: referenceNo,
          outbound_date: outboundDate,
          notes: notes || null,
          status: 'Queued',
          verified_quantity: null,
          review_reason: null,
        };
      });
      res.json(transaction);
    } catch (err) {
      if (err.code === 'ER_DUP_ENTRY') throw duplicateReference(referenceNo);
      throw err;
    }
  });

// 10. Confirm Transaction. The stock was already deducted when the outbound was
// created, so confirming does not change it.
router.patch('/api/v1/outbound-transactions/:transactionId/confirm',
  authorize(roles.CONFIRM_OUTBOUND), async (req, res) => {
    const verifiedQuantity = readQuantity(req.body?.verifiedQuantity, 1);
    const overrideReason = readReason(req.body?.overrideReason, 'overrideReason');
    const transaction = await changeTransaction(req.params.transactionId, (current) => {
      if (!isOpen(current)) throw new ApiError(409, 'INVALID_STATE', `The transaction is already ${current.status}`);
      const matches = verifiedQuantity === current.quantity;
      if (!matches && !overrideReason) {
        throw badRequest('An override reason is required because the verified quantity differs',
          { field: 'overrideReason', expectedQuantity: current.quantity, verifiedQuantity });
      }
      return {
        status: 'Confirmed',
        verified_quantity: verifiedQuantity,
        override_reason: matches ? null : overrideReason,
        confirmed_by: req.user.username,
        confirmed_at: new Date(),
      };
    });
    publish('OutboundConfirmed', req, transaction, { verifiedQuantity, overrideReason: transaction.overrideReason });
    res.json(transaction);
  });

// 19. Flag for Review
router.patch('/api/v1/outbound-transactions/:transactionId/review',
  authorize(roles.CONFIRM_OUTBOUND), async (req, res) => {
    const verifiedQuantity = readQuantity(req.body?.verifiedQuantity, 0);
    const reason = readReason(req.body?.reason, 'reason');
    if (!reason) throw badRequest('A reason is required to flag a transaction for review', { field: 'reason' });
    const transaction = await changeTransaction(req.params.transactionId, (current) => {
      if (!isOpen(current)) throw new ApiError(409, 'INVALID_STATE', `The transaction is already ${current.status}`);
      return { status: 'Needs Review', verified_quantity: verifiedQuantity, review_reason: reason };
    });
    publish('OutboundFlaggedForReview', req, transaction, { verifiedQuantity, reason });
    res.json(transaction);
  });

// 11. Cancel Transaction (compensation, called by the orchestrator only).
// Cancelling twice is harmless, so the compensation can be retried.
router.patch('/api/v1/outbound-transactions/:transactionId/cancel',
  authorize(roles.CREATE_OUTBOUND), async (req, res) => {
    const reason = readReason(req.body?.reason, 'reason');
    const transaction = await changeTransaction(req.params.transactionId, (current) => {
      if (current.status === 'Cancelled') return null;
      if (!isOpen(current)) throw new ApiError(409, 'INVALID_STATE', `A ${current.status} transaction cannot be cancelled`);
      // The key is cleared so that the client may send the same request again.
      return { status: 'Cancelled', cancel_reason: reason, idempotency_key: null };
    });
    res.json(transaction);
  });

module.exports = {
  pool,
  start: () => startService({
    name: 'OutboundTransactionService',
    port: config.ports.transaction,
    sla: { timeoutMs: 5000 },
    contract: [
      'POST /api/v1/outbound-transactions',
      'GET /api/v1/outbound-transactions',
      'GET /api/v1/outbound-transactions/:transactionId',
      'PATCH /api/v1/outbound-transactions/:transactionId',
      'PATCH /api/v1/outbound-transactions/:transactionId/confirm',
      'PATCH /api/v1/outbound-transactions/:transactionId/review',
      'PATCH /api/v1/outbound-transactions/:transactionId/cancel',
    ],
    router,
  }),
};
