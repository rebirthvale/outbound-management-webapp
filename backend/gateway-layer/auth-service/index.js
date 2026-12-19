// AUTH SERVICE (utility, gateway layer). Owns auth_db.
const express = require('express');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const config = require('../../shared/config');
const { createPool } = require('../../shared/db');
const { ApiError } = require('../../shared/errors');
const { startService } = require('../../shared/service');

const pool = createPool(config.db.auth);
const router = express.Router();

// Compared against when the username is unknown, so both cases take equally long.
const DUMMY_HASH = bcrypt.hashSync('no-such-user', 10);

// 1. Login
router.post('/api/v1/auth/login', async (req, res) => {
  const { username, password } = req.body || {};
  if (typeof username !== 'string' || typeof password !== 'string' || !username.trim() || !password) {
    throw new ApiError(400, 'VALIDATION_ERROR', 'Username and password are required');
  }

  const [[user]] = await pool.execute(
    'SELECT id, username, password_hash, role FROM users WHERE username = ?', [username.trim()]);
  const passwordMatches = await bcrypt.compare(password, user ? user.password_hash : DUMMY_HASH);
  if (!user || !passwordMatches) {
    throw new ApiError(401, 'INVALID_CREDENTIALS', 'Incorrect username or password');
  }

  const token = jwt.sign({ username: user.username, role: user.role }, config.jwt.secret, {
    algorithm: 'HS256',
    subject: String(user.id),
    expiresIn: config.jwt.expiresInSeconds,
  });
  res.json({
    token,
    expiresIn: config.jwt.expiresInSeconds,
    user: { id: user.id, username: user.username, role: user.role },
  });
});

module.exports = {
  pool,
  start: () => startService({
    name: 'AuthService',
    port: config.ports.auth,
    sla: { timeoutMs: 5000 },
    contract: ['POST /api/v1/auth/login'],
    router,
    isPublic: true, // the caller has no token yet
  }),
};
