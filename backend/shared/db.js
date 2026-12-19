// MySQL connection pool and transaction helper.
const mysql = require('mysql2/promise');
const { connectionSecurity } = require('./db-connection');

function createPool(account) {
  const pool = mysql.createPool({
    ...account,
    ...connectionSecurity(account.host),
    connectionLimit: 10,
    timezone: 'Z',           // TIMESTAMP values are handled in UTC
    dateStrings: ['DATE'],   // DATE stays 'YYYY-MM-DD', with no time zone shift
  });
  pool.on('connection', (connection) => connection.query("SET time_zone = '+00:00'"));
  return pool;
}

// Runs work(connection) in one transaction: commit on success, rollback on error.
// A deadlock is a normal, temporary condition in InnoDB, so it is tried again.
async function withTransaction(pool, work) {
  for (let attempt = 1; ; attempt++) {
    const connection = await pool.getConnection();
    try {
      await connection.beginTransaction();
      const result = await work(connection);
      await connection.commit();
      return result;
    } catch (err) {
      await connection.rollback().catch(() => {});
      if (err.code !== 'ER_LOCK_DEADLOCK' || attempt >= 3) throw err;
    } finally {
      connection.release();
    }
  }
}

module.exports = { createPool, withTransaction };
