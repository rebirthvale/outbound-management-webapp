// Connection options shared by the services and the database scripts.
// MySQL 8 may need to send its public key during login. Over an unencrypted
// network that key could be swapped by an attacker, so it is accepted only from
// this computer. A remote database must be reached over TLS (DB_SSL=true).
const LOOPBACK = ['127.0.0.1', 'localhost', '::1'];

function connectionSecurity(host) {
  return {
    allowPublicKeyRetrieval: LOOPBACK.includes(host),
    ...(process.env.DB_SSL === 'true' && { ssl: {} }),
  };
}

module.exports = { connectionSecurity };
