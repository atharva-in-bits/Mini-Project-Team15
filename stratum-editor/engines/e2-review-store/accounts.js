// E2: accounts and login sessions.
import { pool, UserError } from './pool.js';
import { hashPassword, verifyPassword, newToken, tokenHash } from '../e4-crypto-audit/crypto.js';

const COLORS = ['#e03e3e', '#d9730d', '#cb912f', '#0f7b6c', '#0b6e99', '#6940a5', '#ad1a72', '#64473a'];

export async function registerUser({ username, name, password }) {
  username = String(username || '').trim().toLowerCase();
  name = String(name || '').trim().slice(0, 60) || username;

  if (!/^[a-z0-9_.-]{3,32}$/.test(username)) throw new UserError('Username: 3–32 characters, letters, digits, . _ -');
  if (String(password || '').length < 6) throw new UserError('Password must be at least 6 characters');

  const color = COLORS[Math.floor(Math.random() * COLORS.length)];
  try {
    const { rows } = await pool.query(
      `INSERT INTO users(username, name, color, password_hash) VALUES ($1, $2, $3, $4)
       RETURNING id, username, name, color`,
      [username, name, color, hashPassword(password)]);
    return rows[0];
  } catch (err) {
    if (err.code === '23505') throw new UserError('That username is taken'); // unique violation
    throw err;
  }
}

export async function login(username, password) {
  const { rows } = await pool.query(
    'SELECT id, username, name, color, password_hash FROM users WHERE username = $1',
    [String(username || '').trim().toLowerCase()]);

  // same message for unknown user and wrong password
  if (!rows.length || !verifyPassword(String(password || ''), rows[0].password_hash)) {
    throw new UserError('Wrong username or password', 401);
  }
  const { password_hash, ...user } = rows[0];
  return user;
}

export async function createSession(userId) {
  const token = newToken();
  await pool.query(
    `INSERT INTO sessions(token_hash, user_id, expires_at) VALUES ($1, $2, now() + interval '7 days')`,
    [tokenHash(token), userId]);
  return token;
}

export async function userForToken(token) {
  if (!token) return null;
  const { rows } = await pool.query(
    `SELECT u.id, u.username, u.name, u.color FROM sessions s JOIN users u ON u.id = s.user_id
      WHERE s.token_hash = $1 AND s.expires_at > now()`,
    [tokenHash(token)]);
  return rows[0] || null;
}

export async function deleteSession(token) {
  if (token) await pool.query('DELETE FROM sessions WHERE token_hash = $1', [tokenHash(token)]);
}
