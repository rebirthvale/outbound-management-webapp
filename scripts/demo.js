// "npm run demo": the whole system without installing MySQL. The data is reset to
// the seed data at every start. For permanent data use "npm start" (see README.md).
require('dotenv').config({ quiet: true });
const { startTempMySQL } = require('./temp-mysql');
const { resetDatabases } = require('./db-reset');

async function main() {
  console.log('Starting a temporary MySQL server (the first time it is downloaded, which can take a few minutes)...');
  const mysql = await startTempMySQL();
  console.log(`MySQL is running on port ${mysql.port} (user "root", no password). Loading the seed data:`);

  let stopAll = async () => {};
  let stopping = false;
  const stop = async (code) => {
    if (stopping) return;
    stopping = true;
    console.log('\nStopping...');
    await stopAll().catch(() => {});
    await mysql.stop().catch(() => {});
    process.exit(code);
  };
  process.on('SIGINT', () => stop(0));
  process.on('SIGTERM', () => stop(0));

  try {
    await resetDatabases();
    stopAll = await require('../backend/server').startAll();
    console.log('Press Ctrl+C to stop.');
  } catch (err) {
    console.error(`Could not start: ${err.message || err.code}`);
    await stop(1);
  }
}

main().catch((err) => {
  console.error(`Could not start the temporary MySQL server: ${err.message || err}`);
  process.exit(1);
});
