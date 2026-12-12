'use strict';
const crypto = require('crypto');
const jwt = require('jsonwebtoken');
const config = require('./config');
const { db } = require('./db');
const { HttpError } = require('./util');

const COOKIE = 'inv_session';

// ---------- Role i uprawnienia ----------
const ROLES = {
  admin: { label: 'Administrator', perms: ['*'] },
  manager: {
    label: 'Kierownik / IT',
    perms: [
      'assets.write', 'assets.delete', 'assignments.write', 'transfers.write', 'maintenance.write',
      'audits.manage', 'audits.scan', 'consumables.write', 'dictionaries.write', 'suppliers.write',
      'licenses.write', 'reports.view', 'finance.view', 'import', 'attachments.write',
    ],
  },
  accountant: {
    label: 'Księgowość',
    perms: ['suppliers.write', 'licenses.write', 'reports.view', 'finance.view', 'finance.write', 'maintenance.write', 'attachments.write'],
  },
  auditor: { label: 'Inwentaryzator', perms: ['audits.scan', 'reports.view'] },
  viewer: { label: 'Podgląd', perms: [] },
};

function permissionsOf(role) {
  return ROLES[role]?.perms || [];
}
function can(user, perm) {
  const p = permissionsOf(user?.role);
  return p.includes('*') || p.includes(perm);
}

// ---------- Hasła (scrypt, bez zewnętrznych zależności) ----------
function hashPassword(pw) {
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(String(pw), salt, 64);
  return `scrypt$${salt.toString('hex')}$${hash.toString('hex')}`;
}
function verifyPassword(pw, stored) {
  const [alg, salt, hash] = String(stored || '').split('$');
  if (alg !== 'scrypt' || !salt || !hash) return false;
  const calc = crypto.scryptSync(String(pw), Buffer.from(salt, 'hex'), 64);
  const expected = Buffer.from(hash, 'hex');
  return expected.length === calc.length && crypto.timingSafeEqual(expected, calc);
}
function validatePassword(pw) {
  if (!pw || String(pw).length < 8) throw new HttpError(400, 'Hasło musi mieć co najmniej 8 znaków');
}

// ---------- Sesje (JWT w ciasteczku httpOnly lub nagłówek Bearer) ----------
function issueToken(user) {
  return jwt.sign({ sub: user.id, tv: user.token_version || 0 }, config.jwtSecret, { expiresIn: `${config.sessionHours}h` });
}
function setSessionCookie(res, token) {
  res.cookie(COOKIE, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: config.cookieSecure,
    maxAge: config.sessionHours * 3600 * 1000,
    path: '/',
  });
}
function clearSessionCookie(res) {
  res.clearCookie(COOKIE, { path: '/' });
}
function readCookie(req, name) {
  const header = req.headers.cookie || '';
  for (const part of header.split(';')) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i).trim() === name) return decodeURIComponent(part.slice(i + 1).trim());
  }
  return null;
}

function publicUser(u) {
  return {
    id: u.id, email: u.email, name: u.name, role: u.role, role_label: ROLES[u.role]?.label || u.role,
    branch_id: u.branch_id, active: !!u.active, last_login_at: u.last_login_at, created_at: u.created_at,
    permissions: permissionsOf(u.role),
  };
}

async function authenticate(req, res, next) {
  const bearer = (req.headers.authorization || '').match(/^Bearer\s+(.+)$/i);
  const token = bearer ? bearer[1] : readCookie(req, COOKIE);
  if (!token) return next(new HttpError(401, 'Wymagane logowanie'));
  let payload;
  try {
    payload = jwt.verify(token, config.jwtSecret);
  } catch {
    return next(new HttpError(401, 'Sesja wygasła — zaloguj się ponownie'));
  }
  const user = await db.get('SELECT * FROM users WHERE id = ?', [payload.sub]);
  if (!user || !user.active) return next(new HttpError(401, 'Konto nieaktywne'));
  // zmiana hasła / „wyloguj wszędzie” podbija token_version i unieważnia starsze sesje
  if ((payload.tv || 0) !== (user.token_version || 0)) return next(new HttpError(401, 'Sesja została zakończona — zaloguj się ponownie'));
  req.user = user;
  next();
}

function requirePerm(...perms) {
  return (req, res, next) => (perms.some((p) => can(req.user, p)) ? next() : next(new HttpError(403, 'Brak uprawnień do tej operacji')));
}

// Prosta ochrona CSRF: zapytania modyfikujące z przeglądarki muszą mieć własny nagłówek.
function csrf(req, res, next) {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
  if (req.get('X-Requested-With') === 'inventory' || /^Bearer /i.test(req.get('authorization') || '')) return next();
  next(new HttpError(403, 'Brak nagłówka X-Requested-With'));
}

// Ogranicznik prób logowania (w pamięci).
const attempts = new Map();
function loginLimiter(req, res, next) {
  const key = req.ip;
  const t = Date.now();
  const a = attempts.get(key);
  if (a && a.reset > t && a.count >= 10) {
    return next(new HttpError(429, 'Zbyt wiele prób logowania. Spróbuj ponownie za kilka minut.'));
  }
  if (!a || a.reset <= t) attempts.set(key, { count: 1, reset: t + 15 * 60 * 1000 });
  else a.count++;
  if (attempts.size > 10000) attempts.clear();
  next();
}
function resetLoginLimiter(req) {
  attempts.delete(req.ip);
}

module.exports = {
  ROLES, can, permissionsOf, hashPassword, verifyPassword, validatePassword, issueToken,
  setSessionCookie, clearSessionCookie, authenticate, requirePerm, csrf, publicUser, loginLimiter, resetLoginLimiter,
};
