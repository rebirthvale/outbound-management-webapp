// VALIDATION SERVICE (utility). Stateless: it has no database.
const express = require('express');
const config = require('../../shared/config');
const { isRealDate } = require('../../shared/dates');
const { startService } = require('../../shared/service');

const router = express.Router();

const MANDATORY_FIELDS = ['itemId', 'quantity', 'destination', 'referenceNo', 'outboundDate'];
const MAX_QUANTITY = 1000000;
const MAX_LENGTH = { itemId: 20, destination: 255, referenceNo: 50, notes: 500 };

const isEmpty = (value) => value === undefined || value === null || (typeof value === 'string' && !value.trim());

// Returns a message when a filled-in field has an unacceptable value.
function checkValue(field, value) {
  if (field === 'quantity') {
    const ok = Number.isInteger(value) && value > 0 && value <= MAX_QUANTITY;
    return ok ? null : `must be a whole number from 1 to ${MAX_QUANTITY}`;
  }
  if (field === 'outboundDate') return isRealDate(value) ? null : 'must be a valid date (YYYY-MM-DD)';
  if (typeof value !== 'string') return 'must be text';
  return value.trim().length <= MAX_LENGTH[field] ? null : `must be at most ${MAX_LENGTH[field]} characters`;
}

function validateOutbound(input) {
  const missingFields = MANDATORY_FIELDS.filter((field) => isEmpty(input[field]));
  const invalidFields = [...MANDATORY_FIELDS, 'notes']
    .filter((field) => !isEmpty(input[field]))
    .map((field) => ({ field, message: checkValue(field, input[field]) }))
    .filter((problem) => problem.message);
  return { valid: !missingFields.length && !invalidFields.length, missingFields, invalidFields };
}

// 3. Validate Outbound Input
router.post('/api/v1/validations/outbound', (req, res) => {
  const result = validateOutbound(req.body || {});
  if (result.valid) return res.json(result);
  const message = result.missingFields.length
    ? 'All Attributes Are Mandatory'
    : result.invalidFields.map(({ field, message: problem }) => `${field} ${problem}`).join('; ');
  res.status(400).json({ code: 'VALIDATION_ERROR', message, ...result });
});

module.exports = {
  start: () => startService({
    name: 'ValidationService',
    port: config.ports.validation,
    sla: { timeoutMs: 5000 },
    contract: ['POST /api/v1/validations/outbound'],
    router,
  }),
};
