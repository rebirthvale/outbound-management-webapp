// INVENTORY SERVICE (entity). Owns inventory_db and is the only authority on stock.
//   available = on_hand - reserved
//   reserve : reserved + q   |  commit  : on_hand - q, reserved - q
//   release : undoes either  |  adjust  : changes the quantity of a reservation
const { randomUUID } = require('crypto');
const express = require('express');
const config = require('../../shared/config');
const roles = require('../../shared/roles');
const { authorize } = require('../../shared/auth');
const { createPool, withTransaction } = require('../../shared/db');
const { ApiError } = require('../../shared/errors');
const { startService, simulateFailure } = require('../../shared/service');

const pool = createPool(config.db.inventory);
const router = express.Router();

const STOCK_COLUMNS = `item_id AS itemId, item_name AS itemName, unit, location,
  on_hand AS onHand, reserved, on_hand - reserved AS available`;

async function getStock(db, itemId) {
  const [[item]] = await db.execute(`SELECT ${STOCK_COLUMNS} FROM items WHERE item_id = ?`, [itemId]);
  if (!item) throw new ApiError(404, 'ITEM_NOT_FOUND', `Item ${itemId} was not found`);
  return item;
}

// FOR UPDATE locks the row, so two calls cannot change one reservation together.
async function lockReservation(connection, reservationId) {
  const [[row]] = await connection.execute(
    `SELECT reservation_id AS reservationId, item_id AS itemId, quantity, reference_no AS referenceNo, status
     FROM reservations WHERE reservation_id = ? FOR UPDATE`, [reservationId]);
  if (!row) throw new ApiError(404, 'RESERVATION_NOT_FOUND', `Reservation ${reservationId} was not found`);
  return row;
}

async function insufficientStock(connection, itemId, requested) {
  const { available } = await getStock(connection, itemId);
  return new ApiError(409, 'INSUFFICIENT_STOCK', 'Insufficient stock quantity', { itemId, requested, available });
}

function requireQuantity(quantity) {
  if (!Number.isInteger(quantity) || quantity <= 0) {
    throw new ApiError(400, 'VALIDATION_ERROR', 'quantity must be a whole number greater than 0');
  }
}

// Runs a state-changing operation in one database transaction. With an
// Idempotency-Key the result is saved in that same transaction, so a retry gets
// the saved result and the stock is changed only once.
function changeStock(req, operation, work) {
  const key = req.get('Idempotency-Key');
  if (key && key.length > 120) throw new ApiError(400, 'VALIDATION_ERROR', 'Idempotency-Key is too long');

  return withTransaction(pool, async (connection) => {
    if (!key) return work(connection);
    try {
      await connection.execute('INSERT INTO idempotency_keys (idem_key, operation) VALUES (?, ?)', [key, operation]);
    } catch (err) {
      if (err.code !== 'ER_DUP_ENTRY') throw err;
      const [[saved]] = await connection.execute(
        'SELECT operation, response FROM idempotency_keys WHERE idem_key = ?', [key]);
      if (saved.operation !== operation) {
        throw new ApiError(409, 'IDEMPOTENCY_KEY_REUSED', 'This Idempotency-Key was used for a different request');
      }
      return JSON.parse(saved.response);
    }
    const result = await work(connection);
    await connection.execute('UPDATE idempotency_keys SET response = ? WHERE idem_key = ?', [JSON.stringify(result), key]);
    return result;
  });
}

// 15. List Items
router.get('/api/v1/inventory/items', async (req, res) => {
  const [items] = await pool.execute(`SELECT ${STOCK_COLUMNS} FROM items ORDER BY item_id`);
  res.json({ data: items });
});

// 4. Get Stock Availability
router.get('/api/v1/inventory/items/:itemId/stock', async (req, res) => {
  res.json(await getStock(pool, req.params.itemId));
});

// 5. Reserve Stock: check and hold in one atomic step
router.post('/api/v1/inventory/reservations', authorize(roles.CREATE_OUTBOUND), async (req, res) => {
  const { itemId, quantity, referenceNo } = req.body || {};
  requireQuantity(quantity);
  if (typeof itemId !== 'string' || typeof referenceNo !== 'string') {
    throw new ApiError(400, 'VALIDATION_ERROR', 'itemId and referenceNo are required');
  }

  const result = await changeStock(req, `reserve:${itemId}:${quantity}:${referenceNo}`, async (connection) => {
    // The check is part of the UPDATE, so two outbounds cannot both take the last stock.
    const [update] = await connection.execute(
      'UPDATE items SET reserved = reserved + ? WHERE item_id = ? AND on_hand - reserved >= ?',
      [quantity, itemId, quantity]);
    if (update.affectedRows === 0) throw await insufficientStock(connection, itemId, quantity);

    const reservationId = randomUUID();
    await connection.execute(
      'INSERT INTO reservations (reservation_id, item_id, quantity, reference_no) VALUES (?, ?, ?, ?)',
      [reservationId, itemId, quantity, referenceNo]);
    return { reservationId, itemId, quantity, referenceNo, status: 'HELD' };
  });
  res.status(201).json(result);
});

// 6. Commit Reservation: permanently deducts the held stock
router.post('/api/v1/inventory/reservations/:reservationId/commit',
  authorize(roles.CREATE_OUTBOUND), simulateFailure('commit'), async (req, res) => {
    const { reservationId } = req.params;
    const result = await changeStock(req, `commit:${reservationId}`, async (connection) => {
      const reservation = await lockReservation(connection, reservationId);
      if (reservation.status !== 'HELD') {
        throw new ApiError(409, 'INVALID_STATE', `The reservation is already ${reservation.status}`);
      }
      await connection.execute(
        'UPDATE items SET reserved = reserved - ?, on_hand = on_hand - ? WHERE item_id = ?',
        [reservation.quantity, reservation.quantity, reservation.itemId]);
      await connection.execute("UPDATE reservations SET status = 'COMMITTED' WHERE reservation_id = ?", [reservationId]);
      const stock = await getStock(connection, reservation.itemId);
      return { reservationId, status: 'COMMITTED', remainingStock: stock.available };
    });
    res.json(result);
  });

// 7. Release Reservation (compensation). It also returns stock that was already
// committed, for the case where the commit worked but its answer was lost.
router.post('/api/v1/inventory/reservations/:reservationId/release',
  authorize(roles.CREATE_OUTBOUND), async (req, res) => {
    const { reservationId } = req.params;
    const result = await changeStock(req, `release:${reservationId}`, async (connection) => {
      const { status, quantity, itemId } = await lockReservation(connection, reservationId);
      if (status === 'HELD') {
        await connection.execute('UPDATE items SET reserved = reserved - ? WHERE item_id = ?', [quantity, itemId]);
      } else if (status === 'COMMITTED') {
        await connection.execute('UPDATE items SET on_hand = on_hand + ? WHERE item_id = ?', [quantity, itemId]);
      }
      await connection.execute("UPDATE reservations SET status = 'RELEASED' WHERE reservation_id = ?", [reservationId]);
      return { reservationId, status: 'RELEASED' };
    });
    res.json(result);
  });

// 16. Adjust Reservation (edit). "quantity" is the new total. "expectedQuantity"
// is what the caller believes the current total is; if another edit changed it,
// the call is refused instead of mixing up the two edits.
router.post('/api/v1/inventory/reservations/:reservationId/adjust',
  authorize(roles.EDIT_OUTBOUND), async (req, res) => {
    const { reservationId } = req.params;
    const { quantity, expectedQuantity } = req.body || {};
    requireQuantity(quantity);

    const operation = `adjust:${reservationId}:${expectedQuantity}:${quantity}`;
    const result = await changeStock(req, operation, async (connection) => {
      const reservation = await lockReservation(connection, reservationId);
      const { itemId, status } = reservation;
      if (status === 'RELEASED') throw new ApiError(409, 'INVALID_STATE', 'The reservation is already RELEASED');
      if (expectedQuantity !== undefined && expectedQuantity !== reservation.quantity) {
        throw new ApiError(409, 'EDIT_CONFLICT', 'This transaction was changed by someone else. Reload it and try again.');
      }

      const extra = quantity - reservation.quantity; // negative = stock is given back
      if (extra !== 0) {
        const change = status === 'HELD' ? 'reserved = reserved + ?' : 'on_hand = on_hand - ?';
        const [update] = await connection.execute(
          `UPDATE items SET ${change} WHERE item_id = ? AND on_hand - reserved >= ?`, [extra, itemId, extra]);
        if (update.affectedRows === 0) throw await insufficientStock(connection, itemId, extra);
        await connection.execute('UPDATE reservations SET quantity = ? WHERE reservation_id = ?', [quantity, reservationId]);
      }
      const stock = await getStock(connection, itemId);
      return { reservationId, itemId, quantity, status, remainingStock: stock.available };
    });
    res.json(result);
  });

module.exports = {
  pool,
  start: () => startService({
    name: 'InventoryService',
    port: config.ports.inventory,
    sla: { timeoutMs: 5000 },
    contract: [
      'GET /api/v1/inventory/items',
      'GET /api/v1/inventory/items/:itemId/stock',
      'POST /api/v1/inventory/reservations',
      'POST /api/v1/inventory/reservations/:reservationId/commit',
      'POST /api/v1/inventory/reservations/:reservationId/release',
      'POST /api/v1/inventory/reservations/:reservationId/adjust',
    ],
    router,
  }),
};
