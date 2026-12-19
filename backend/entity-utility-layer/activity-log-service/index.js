// ACTIVITY LOG SERVICE (utility). Owns activity_log_db (append-only).
// It subscribes to the Outbound events on the Message Broker, so a logging
// problem never delays or fails an outbound transaction.
const express = require('express');
const config = require('../../shared/config');
const roles = require('../../shared/roles');
const broker = require('../../infrastructure/message-broker');
const { authorize } = require('../../shared/auth');
const { createPool } = require('../../shared/db');
const { ApiError } = require('../../shared/errors');
const { startService } = require('../../shared/service');

const pool = createPool(config.db.activityLog);
const router = express.Router();

const OUTBOUND_EVENTS = [
  'OutboundCreated', 'OutboundUpdated', 'OutboundConfirmed', 'OutboundFlaggedForReview', 'OutboundRolledBack',
];

async function saveLog({ userId, username, action, entityType, entityId, correlationId, details }) {
  await pool.execute(
    `INSERT INTO activity_logs (user_id, username, action, entity_type, entity_id, correlation_id, details)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [userId, username ?? null, action, entityType, entityId ?? null, correlationId ?? null,
      details ? JSON.stringify(details) : null]);
}

function positiveInt(value, fallback, name) {
  if (value === undefined) return fallback;
  const number = Number(value);
  if (!Number.isInteger(number) || number < 1 || number > 1e9) {
    throw new ApiError(400, 'VALIDATION_ERROR', `${name} must be a positive whole number`);
  }
  return number;
}

// 12. Record Activity: the REST alternative to the events. 202 = accepted, saved later.
router.post('/api/v1/activity-logs', (req, res) => {
  const { userId, action, entityType, entityId, correlationId, details } = req.body || {};
  const isText = (value, max) => typeof value === 'string' && value.trim() !== '' && value.length <= max;
  if (!Number.isInteger(userId) || userId < 1 || !isText(action, 60) || !isText(entityType, 60)) {
    throw new ApiError(400, 'VALIDATION_ERROR', 'userId, action and entityType are required');
  }
  broker.publish('ActivityRecorded', {
    userId,
    action,
    entityType,
    details,
    entityId: entityId === undefined ? null : String(entityId).slice(0, 60),
    correlationId: String(correlationId || req.correlationId).slice(0, 64),
  });
  res.status(202).json({ accepted: true });
});

// 13. List Activity Logs
router.get('/api/v1/activity-logs', authorize(roles.VIEW_ACTIVITY_LOGS), async (req, res) => {
  const page = positiveInt(req.query.page, 1, 'page');
  const limit = Math.min(positiveInt(req.query.limit, 20, 'limit'), 100);
  const where = [];
  const values = [];
  if (req.query.userId) {
    where.push('user_id = ?');
    values.push(positiveInt(req.query.userId, 0, 'userId'));
  }
  if (req.query.action) {
    where.push('action = ?');
    values.push(String(req.query.action));
  }
  const filter = where.length ? `WHERE ${where.join(' AND ')}` : '';

  const [[{ total }]] = await pool.query(`SELECT COUNT(*) AS total FROM activity_logs ${filter}`, values);
  const [rows] = await pool.query(
    `SELECT log_id AS logId, user_id AS userId, username, action, entity_type AS entityType, entity_id AS entityId,
            correlation_id AS correlationId, details, created_at AS createdAt
     FROM activity_logs ${filter} ORDER BY created_at DESC, log_id DESC LIMIT ? OFFSET ?`,
    [...values, limit, (page - 1) * limit]);
  res.json({ data: rows.map((row) => ({ ...row, details: JSON.parse(row.details) })), page, limit, total });
});

module.exports = {
  pool,
  start: () => {
    for (const type of OUTBOUND_EVENTS) broker.subscribe(type, (event) => saveLog({ ...event, action: event.type }));
    broker.subscribe('ActivityRecorded', saveLog);
    return startService({
      name: 'ActivityLogService',
      port: config.ports.activityLog,
      sla: { timeoutMs: 5000 },
      contract: ['POST /api/v1/activity-logs', 'GET /api/v1/activity-logs'],
      router,
    });
  },
};
