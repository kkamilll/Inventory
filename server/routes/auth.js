'use strict';
const express = require('express');
const { db } = require('../db');
const {
  verifyPassword, hashPassword, validatePassword, issueToken, setSessionCookie, clearSessionCookie,
  authenticate, publicUser, loginLimiter, resetLoginLimiter,
} = require('../auth');
const { HttpError, now, logActivity, getSettings } = require('../util');

const r = express.Router();
r.use(express.json({ limit: '100kb' }));

r.post('/login', loginLimiter, async (req, res) => {
  const email = String(req.body?.email || '').trim().toLowerCase();
  const password = String(req.body?.password || '');
  const user = email ? await db.get('SELECT * FROM users WHERE LOWER(email) = ?', [email]) : null;
  if (!user || !verifyPassword(password, user.password_hash)) throw new HttpError(401, 'Nieprawidłowy e-mail lub hasło');
  if (!user.active) throw new HttpError(403, 'Konto zostało zablokowane');
  resetLoginLimiter(req);
  await db.run('UPDATE users SET last_login_at = ? WHERE id = ?', [now(), user.id]);
  await logActivity(user, 'login', 'users', user.id, `Logowanie: ${user.email}`);
  const token = issueToken(user);
  setSessionCookie(res, token);
  res.json({ user: publicUser(user), token: req.body?.want_token ? token : undefined });
});

r.post('/logout', (req, res) => {
  clearSessionCookie(res);
  res.json({ ok: true });
});

r.get('/me', authenticate, async (req, res) => {
  res.json({ user: publicUser(req.user), settings: await getSettings() });
});

r.post('/password', authenticate, async (req, res) => {
  const { current, next } = req.body || {};
  if (!verifyPassword(current || '', req.user.password_hash)) throw new HttpError(400, 'Obecne hasło jest nieprawidłowe');
  validatePassword(next);
  const tv = (req.user.token_version || 0) + 1;
  await db.run('UPDATE users SET password_hash = ?, token_version = ? WHERE id = ?', [hashPassword(next), tv, req.user.id]);
  await logActivity(req, 'update', 'users', req.user.id, 'Zmiana własnego hasła (inne sesje wylogowane)');
  setSessionCookie(res, issueToken({ ...req.user, token_version: tv })); // bieżąca sesja zostaje
  res.json({ ok: true });
});

// Wylogowanie ze wszystkich urządzeń
r.post('/logout-all', authenticate, async (req, res) => {
  await db.run('UPDATE users SET token_version = token_version + 1 WHERE id = ?', [req.user.id]);
  await logActivity(req, 'update', 'users', req.user.id, 'Wylogowanie ze wszystkich urządzeń');
  clearSessionCookie(res);
  res.json({ ok: true });
});

module.exports = r;
