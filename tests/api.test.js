// API tests: the real system on a temporary MySQL server, called through the
// API Gateway. Run with: npm test (stop "npm start" / "npm run demo" first if they
// use the same ports; the tests use ports 5xxx, so normally both can run).
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

Object.assign(process.env, {
  WEB_PORT: '5300', GATEWAY_PORT: '5400', AUTH_PORT: '5401', ORCHESTRATION_PORT: '5402',
  VALIDATION_PORT: '5403', INVENTORY_PORT: '5404', TRANSACTION_PORT: '5405', ACTIVITY_LOG_PORT: '5406',
});
const { startTempMySQL } = require('../scripts/temp-mysql');
const { resetDatabases } = require('../scripts/db-reset');

const GATEWAY = 'http://127.0.0.1:5400/api/v1';
const PASSWORDS = { staff: 'Staff@123', supervisor: 'Supervisor@123', admin: 'Admin@123', superadmin: 'SuperAdmin@123' };
const tokens = {};
let mysql;
let stopAll;
let counter = 0;

async function call(user, method, path, body, headers = {}) {
  const response = await fetch(path.startsWith('http') ? path : GATEWAY + path, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(user && { Authorization: `Bearer ${tokens[user] || user}` }),
      ...headers,
    },
    body: body && JSON.stringify(body),
  });
  return { status: response.status, headers: response.headers, body: await response.json() };
}

const outbound = (changes) => ({
  itemId: 'ITM-001', quantity: 1, destination: 'Test Store', referenceNo: `TEST-${++counter}`, outboundDate: '2026-12-20', ...changes,
});
const create = (changes, headers) => call('staff', 'POST', '/outbounds', outbound(changes), headers);
const stock = async (itemId = 'ITM-001') => (await call('staff', 'GET', `/inventory/items/${itemId}/stock`)).body;
async function waitForLog(action, correlationId) {
  for (let i = 0; i < 50; i++) {
    const { body } = await call('admin', 'GET', `/activity-logs?action=${action}&limit=100`);
    const log = body.data.find((entry) => entry.correlationId === correlationId);
    if (log) return log;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error(`No ${action} log for ${correlationId}`);
}

before(async () => {
  mysql = await startTempMySQL();
  await resetDatabases();
  stopAll = await require('../backend/server').startAll();
  for (const [username, password] of Object.entries(PASSWORDS)) {
    const { status, body } = await call(null, 'POST', '/auth/login', { username, password });
    assert.equal(status, 200);
    tokens[username] = body.token;
  }
});

after(async () => {
  await stopAll?.();
  await mysql?.stop();
});

test('login: 200 returns token, expiresIn and user; 400 and 401 on bad input', async () => {
  const ok = await call(null, 'POST', '/auth/login', { username: 'staff', password: 'Staff@123' });
  assert.equal(ok.body.expiresIn, 3600);
  assert.deepEqual(ok.body.user, { id: 1, username: 'staff', role: 'Warehouse Staff' });
  assert.equal((await call(null, 'POST', '/auth/login', { username: 'staff' })).status, 400);
  assert.equal((await call(null, 'POST', '/auth/login', { username: 'staff', password: 'x' })).status, 401);
  assert.equal((await call(null, 'POST', '/auth/login', { username: 'nobody', password: 'x' })).status, 401);
});

test('gateway: 401 without or with an invalid JWT, on every route', async () => {
  assert.equal((await call(null, 'POST', '/outbounds', outbound())).status, 401);
  assert.equal((await call('not.a.jwt', 'GET', '/outbound-transactions')).status, 401);
  assert.equal((await call(null, 'GET', '/does-not-exist')).status, 401);
  // "alg: none" token claiming to be Super Admin
  const part = (value) => Buffer.from(JSON.stringify(value)).toString('base64url');
  const forged = `${part({ alg: 'none', typ: 'JWT' })}.${part({ sub: '4', role: 'Super Admin' })}.`;
  assert.equal((await call(forged, 'GET', '/outbound-transactions')).status, 401);
});

test('gateway: role matrix', async () => {
  const users = ['staff', 'supervisor', 'admin', 'superadmin'];
  // An allowed role gets past the gateway and then receives 200, 400 or 404.
  const matrix = [
    ['GET', '/outbound-transactions', users],
    ['POST', '/outbounds', ['staff', 'superadmin']],
    ['PATCH', '/outbounds/999999', ['staff', 'supervisor', 'superadmin']],
    ['PATCH', '/outbound-transactions/999999/confirm', ['supervisor', 'superadmin']],
    ['PATCH', '/outbound-transactions/999999/review', ['supervisor', 'superadmin']],
    ['GET', '/activity-logs', ['admin', 'superadmin']],
  ];
  for (const [method, path, allowed] of matrix) {
    for (const user of users) {
      const { status } = await call(user, method, path, method === 'GET' ? undefined : {});
      assert.equal(status !== 403, allowed.includes(user), `${user} ${method} ${path} -> ${status}`);
    }
  }
});

test('gateway: internal endpoints are not reachable', async () => {
  for (const [method, path] of [
    ['POST', '/inventory/reservations'],
    ['POST', '/outbound-transactions'],
    ['PATCH', '/outbound-transactions/1'],
    ['PATCH', '/outbound-transactions/1/cancel'],
    ['POST', '/activity-logs'],
  ]) assert.equal((await call('superadmin', method, path, {})).status, 404, `${method} ${path}`);
});

test('create: 201 deducts the stock and writes the audit log', async () => {
  const before = await stock();
  const { status, body, headers } = await create({ quantity: 7 });
  assert.equal(status, 201);
  assert.match(body.transactionNo, /^OUT-\d{4}-\d{5}$/);
  assert.equal(body.status, 'Queued');
  assert.equal(body.createdBy, 1);
  assert.equal(body.outboundDate, '2026-12-20');
  assert.equal(headers.get('X-Correlation-Id'), body.correlationId);
  const after = await stock();
  assert.equal(after.onHand, before.onHand - 7);
  assert.equal(after.reserved, 0);
  assert.equal(body.remainingStock, after.available);
  assert.equal((await waitForLog('OutboundCreated', body.correlationId)).username, 'staff');
});

test('create: 400 for missing and for invalid fields', async () => {
  const missing = await call('staff', 'POST', '/outbounds', { itemId: 'ITM-001', destination: '  ' });
  assert.equal(missing.status, 400);
  assert.equal(missing.body.message, 'All Attributes Are Mandatory');
  assert.deepEqual(missing.body.missingFields, ['quantity', 'destination', 'referenceNo', 'outboundDate']);
  for (const bad of [{ quantity: -5 }, { quantity: 0 }, { quantity: 1.5 }, { quantity: '3' }, { outboundDate: '2026-02-30' },
    { destination: 'x'.repeat(256) }, { referenceNo: 12 }, { itemId: 'NOPE' }]) {
    const { status, body } = await create(bad);
    assert.equal(status, 400, JSON.stringify(bad));
    assert.equal(body.invalidFields[0].field, Object.keys(bad)[0]);
  }
});

test('create: 409 for insufficient stock and for a used reference number', async () => {
  const before = await stock();
  const tooMany = await create({ quantity: 9999 });
  assert.equal(tooMany.status, 409);
  assert.equal(tooMany.body.message, 'Insufficient stock quantity');
  assert.equal(tooMany.body.available, before.available);
  const duplicate = await create({ referenceNo: 'DO-2026-1001' });
  assert.equal(duplicate.status, 409);
  assert.equal(duplicate.body.code, 'DUPLICATE_REFERENCE');
  assert.deepEqual(await stock(), before);
});

for (const [step, failedStep, cancelled] of [['create', 'createTransaction', null], ['commit', 'commitReservation', true]]) {
  test(`saga: failure in "${step}" returns 500 and restores everything`, async () => {
    const before = await stock();
    const referenceNo = `SAGA-${step}`;
    const { status, body } = await create({ quantity: 3, referenceNo }, { 'X-Simulate-Failure': step, 'Idempotency-Key': `k-${step}` });
    assert.equal(status, 500);
    assert.equal(body.failedStep, failedStep);
    assert.deepEqual(body.compensation, { reservationReleased: true, transactionCancelled: cancelled });
    assert.deepEqual(await stock(), before);
    const list = await call('staff', 'GET', `/outbound-transactions?search=${referenceNo}`);
    assert.deepEqual(list.body.data.map((t) => t.status), cancelled ? ['Cancelled'] : []);
    await waitForLog('OutboundRolledBack', body.correlationId);
    // The same request can be sent again after a rollback
    assert.equal((await create({ quantity: 3, referenceNo }, { 'Idempotency-Key': `k-${step}` })).status, 201);
  });
}

test('idempotency: a repeated request returns the first transaction, also in parallel', async () => {
  const before = await stock();
  const request = outbound({ quantity: 2 });
  const send = () => call('staff', 'POST', '/outbounds', request, { 'Idempotency-Key': 'same-key' });
  const results = await Promise.all([send(), send(), send()]);
  results.push(await send());
  assert.deepEqual(results.map((r) => r.status).sort(), [200, 200, 200, 201]);
  assert.equal(new Set(results.map((r) => r.body.transactionId)).size, 1);
  const after = await stock();
  assert.equal(after.onHand, before.onHand - 2);
  assert.equal(after.reserved, 0);
});

test('concurrency: parallel outbounds cannot oversell the last stock', async () => {
  const results = await Promise.all(Array.from({ length: 12 }, () => create({ itemId: 'ITM-005' }))); // 5 in stock
  assert.equal(results.filter((r) => r.status === 201).length, 5);
  assert.equal(results.filter((r) => r.status === 409).length, 7);
  const { onHand, reserved } = await stock('ITM-005');
  assert.deepEqual({ onHand, reserved }, { onHand: 0, reserved: 0 });
});

test('edit: adjusts the stock, validates, and undoes the adjustment on failure', async () => {
  const { body: created } = await create({ itemId: 'ITM-004', quantity: 10 });
  const path = `/outbounds/${created.transactionId}`;
  const before = await stock('ITM-004');
  const edit = (body, headers) => call('supervisor', 'PATCH', path, body, headers);

  const more = await edit({ quantity: 12, destination: 'New Place', version: created.version });
  assert.equal(more.status, 200);
  assert.equal(more.body.message, 'Outbound Transaction Updated Successfully');
  assert.equal(more.body.destination, 'New Place');
  assert.equal((await stock('ITM-004')).available, before.available - 2);
  await waitForLog('OutboundUpdated', more.body.correlationId);

  assert.equal((await edit({ version: created.version, notes: 'old' })).status, 409); // stale version
  assert.equal((await edit({ destination: '' })).body.message, 'All Attributes Are Mandatory');
  assert.equal((await edit({ itemId: 'ITM-001' })).status, 400);
  assert.equal((await edit({ quantity: 9999 })).body.message, 'Insufficient stock quantity');
  assert.equal((await edit({ quantity: 20, referenceNo: 'DO-2026-1001' })).body.code, 'DUPLICATE_REFERENCE');
  assert.equal((await edit({ quantity: 20 }, { 'X-Simulate-Failure': 'update' })).status, 500);
  assert.equal((await stock('ITM-004')).available, before.available - 2);

  assert.equal((await edit({ quantity: 4 })).status, 200);
  assert.equal((await stock('ITM-004')).available, before.available + 6);
  assert.equal((await call('staff', 'PATCH', '/outbounds/999999', {})).status, 404);
  assert.equal((await call('staff', 'PATCH', '/outbounds/4', { notes: 'x' })).status, 409); // confirmed
});

test('edit: parallel edits keep the stock equal to the saved quantity', async () => {
  const { body: created } = await create({ itemId: 'ITM-002', quantity: 10 });
  const before = await stock('ITM-002');
  const results = await Promise.all([20, 30, 40].map((quantity) => call('staff', 'PATCH', `/outbounds/${created.transactionId}`, { quantity })));
  assert.ok(results.every((r) => [200, 409].includes(r.status)), results.map((r) => r.status).join());
  const { body: saved } = await call('staff', 'GET', `/outbound-transactions/${created.transactionId}`);
  assert.equal((await stock('ITM-002')).available, before.available + 10 - saved.quantity);
});

test('confirm and review', async () => {
  const { body: created } = await create({ quantity: 5 });
  const before = await stock();
  const path = `/outbound-transactions/${created.transactionId}`;
  const act = (action, body) => call('supervisor', 'PATCH', `${path}/${action}`, body);

  assert.equal((await act('confirm', { verifiedQuantity: 4 })).status, 400); // no override reason
  assert.equal((await act('confirm', {})).status, 400);
  assert.equal((await act('review', { verifiedQuantity: 4 })).status, 400); // no reason
  const flagged = await act('review', { verifiedQuantity: 4, reason: 'One is damaged' });
  assert.equal(flagged.body.status, 'Needs Review');
  await waitForLog('OutboundFlaggedForReview', flagged.headers.get('X-Correlation-Id'));

  // Saving a correction puts it back in the queue
  const corrected = await call('staff', 'PATCH', `/outbounds/${created.transactionId}`, { notes: 'Counted again' });
  assert.equal(corrected.body.status, 'Queued');
  assert.equal(corrected.body.reviewReason, null);

  const confirmed = await act('confirm', { verifiedQuantity: 4, overrideReason: 'Customer agreed' });
  assert.equal(confirmed.status, 200);
  assert.equal(confirmed.body.status, 'Confirmed');
  assert.equal(confirmed.body.confirmedBy, 'supervisor');
  await waitForLog('OutboundConfirmed', confirmed.headers.get('X-Correlation-Id'));
  assert.equal((await act('confirm', { verifiedQuantity: 5 })).status, 409);
  assert.deepEqual(await stock(), before); // confirming never changes the stock
});

test('list: filters by date range and status, and rejects bad filters', async () => {
  const list = async (query) => call('admin', 'GET', `/outbound-transactions?${query}`);
  const range = await list('dateFrom=2026-12-08&dateTo=2026-12-10');
  assert.deepEqual(range.body.data.map((t) => t.transactionId), [4, 5]);
  assert.deepEqual((await list('dateTo=2026-12-16&status=Needs%20Review')).body.data.map((t) => t.transactionId), [3]);
  assert.deepEqual((await list('dateFrom=2030-01-01')).body.data, []);
  assert.equal((await list('limit=2')).body.data.length, 2);
  for (const bad of ['status=Nope', 'dateFrom=2026-02-30', 'page=0', 'dateFrom=2026-12-10&dateTo=2026-12-01']) {
    assert.equal((await list(bad)).status, 400, bad);
  }
  assert.equal((await call('admin', 'GET', '/outbound-transactions/abc')).status, 404);
});

test('record activity (internal): 202 and 400; services re-check the JWT', async () => {
  const url = 'http://127.0.0.1:5406/api/v1/activity-logs';
  const entry = { userId: 1, action: 'ManualTest', entityType: 'Test', correlationId: 'manual-1' };
  assert.equal((await call('staff', 'POST', url, entry)).status, 202);
  await waitForLog('ManualTest', 'manual-1');
  assert.equal((await call('staff', 'POST', url, {})).status, 400);
  assert.equal((await call(null, 'POST', url, entry)).status, 401);
});

test('database-per-service: an account cannot read another service\'s database', async () => {
  const { createConnection } = require('mysql2/promise');
  const connection = await createConnection({ host: '127.0.0.1', port: mysql.port, user: 'wms_transaction', password: 'wms_transaction_pw', allowPublicKeyRetrieval: true });
  await assert.rejects(connection.query('SELECT * FROM inventory_db.items'), /denied/);
  await connection.end();
});
