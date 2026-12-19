// The public API: which service handles a route, and which roles may call it.
// Reservation, create/update/cancel transaction and record activity (endpoints
// 5-8, 11, 12, 16, 17 of the design) are internal, so they are not listed here.
const roles = require('../../shared/roles');

module.exports = [
  // Task layer: requests that change both the transaction and the stock
  { method: 'POST', path: '/api/v1/outbounds', service: 'OutboundOrchestrationService', roles: roles.CREATE_OUTBOUND },
  { method: 'PATCH', path: '/api/v1/outbounds/:transactionId', service: 'OutboundOrchestrationService', roles: roles.EDIT_OUTBOUND },

  // Entity and utility layer: requests that involve one service only
  { method: 'GET', path: '/api/v1/outbound-transactions', service: 'OutboundTransactionService', roles: roles.VIEW_OUTBOUND },
  { method: 'GET', path: '/api/v1/outbound-transactions/:transactionId', service: 'OutboundTransactionService', roles: roles.VIEW_OUTBOUND },
  { method: 'PATCH', path: '/api/v1/outbound-transactions/:transactionId/confirm', service: 'OutboundTransactionService', roles: roles.CONFIRM_OUTBOUND },
  { method: 'PATCH', path: '/api/v1/outbound-transactions/:transactionId/review', service: 'OutboundTransactionService', roles: roles.CONFIRM_OUTBOUND },
  { method: 'POST', path: '/api/v1/validations/outbound', service: 'ValidationService', roles: roles.VIEW_OUTBOUND },
  { method: 'GET', path: '/api/v1/inventory/items', service: 'InventoryService', roles: roles.VIEW_OUTBOUND },
  { method: 'GET', path: '/api/v1/inventory/items/:itemId/stock', service: 'InventoryService', roles: roles.VIEW_OUTBOUND },
  { method: 'GET', path: '/api/v1/activity-logs', service: 'ActivityLogService', roles: roles.VIEW_ACTIVITY_LOGS },
];
