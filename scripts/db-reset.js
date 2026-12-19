// Runs every file in database/ in order. This DROPS and re-creates the tables of
// the four databases, so all data goes back to the seed data.
require('dotenv').config({ quiet: true });
const fs = require('fs');
const path = require('path');
const mysql = require('mysql2/promise');
const { connectionSecurity } = require('../backend/shared/db-connection');

async function resetDatabases() {
  const host = process.env.DB_HOST || '127.0.0.1';
  const connection = await mysql.createConnection({
    host,
    ...connectionSecurity(host),
    port: Number(process.env.DB_PORT || 3306),
    user: process.env.DB_ADMIN_USER || 'root',
    password: process.env.DB_ADMIN_PASSWORD || '',
    multipleStatements: true,
  });
  try {
    await connection.query("SET time_zone = '+00:00'");
    const folder = path.join(__dirname, '..', 'database');
    for (const file of fs.readdirSync(folder).filter((name) => name.endsWith('.sql')).sort()) {
      await connection.query(fs.readFileSync(path.join(folder, file), 'utf8'));
      console.log(`  ${file}`);
    }
  } finally {
    await connection.end();
  }
}

module.exports = { resetDatabases };

if (require.main === module) {
  console.log('Resetting databases:');
  resetDatabases().then(() => console.log('Done.')).catch((err) => {
    console.error(`Failed: ${err.message || err.code}`);
    process.exit(1);
  });
}
