const bcrypt = require('bcryptjs');
const { pool } = require('../../config/db');
const { signAccessToken, signRefreshToken, verifyRefreshToken } = require('../../utils/jwt');

const SALT_ROUNDS = 10;

async function register({ email, password, fullName, phone, gender, dateOfBirth }) {
  const existing = await pool.query('select id from users where email = $1', [email]);
  if (existing.rows.length > 0) {
    const err = new Error('Email already registered');
    err.status = 422;
    err.fields = { email: 'already registered' };
    throw err;
  }

  const passwordHash = await bcrypt.hash(password, SALT_ROUNDS);

  const { rows } = await pool.query(
    `insert into users (email, phone, password_hash, full_name, gender, date_of_birth)
     values ($1, $2, $3, $4, $5, $6)
     returning id, email, full_name, role`,
    [email, phone || null, passwordHash, fullName, gender || null, dateOfBirth || null],
  );

  const user = rows[0];
  return {
    user,
    accessToken: signAccessToken(user),
    refreshToken: signRefreshToken(user),
  };
}

async function login({ email, password }) {
  const { rows } = await pool.query(
    'select id, email, full_name, role, password_hash, is_active from users where email = $1',
    [email],
  );

  const user = rows[0];
  if (!user || !user.is_active) {
    const err = new Error('Invalid email or password');
    err.status = 401;
    throw err;
  }

  const matches = await bcrypt.compare(password, user.password_hash);
  if (!matches) {
    const err = new Error('Invalid email or password');
    err.status = 401;
    throw err;
  }

  return {
    user: { id: user.id, email: user.email, full_name: user.full_name, role: user.role },
    accessToken: signAccessToken(user),
    refreshToken: signRefreshToken(user),
  };
}

async function refresh({ refreshToken }) {
  let payload;
  try {
    payload = verifyRefreshToken(refreshToken);
  } catch {
    const authErr = new Error('Invalid or expired refresh token');
    authErr.status = 401;
    throw authErr;
  }

  const { rows } = await pool.query('select id, role, is_active from users where id = $1', [
    payload.sub,
  ]);
  const user = rows[0];
  if (!user || !user.is_active) {
    const err = new Error('User no longer active');
    err.status = 401;
    throw err;
  }

  return { accessToken: signAccessToken(user) };
}

module.exports = { register, login, refresh };
