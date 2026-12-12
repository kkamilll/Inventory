'use strict';
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');

const root = path.resolve(__dirname, '..');
try { process.loadEnvFile(path.join(root, '.env')); } catch { /* .env jest opcjonalny */ }

const env = process.env;
const production = env.NODE_ENV === 'production';
const dataDir = path.resolve(root, env.DATA_DIR || 'data');
const uploadsDir = path.join(dataDir, 'uploads');
fs.mkdirSync(uploadsDir, { recursive: true });

// Sekret JWT: ze zmiennej środowiskowej, a jeśli jej brak — generowany raz i zapisywany w katalogu danych.
function resolveSecret() {
  if (env.JWT_SECRET) return env.JWT_SECRET;
  const file = path.join(dataDir, '.jwt-secret');
  if (fs.existsSync(file)) return fs.readFileSync(file, 'utf8').trim();
  const secret = crypto.randomBytes(48).toString('hex');
  fs.writeFileSync(file, secret, { mode: 0o600 });
  return secret;
}

function bool(v, def) {
  if (v === undefined || v === '') return def;
  return ['1', 'true', 'yes', 'on'].includes(String(v).toLowerCase());
}

module.exports = {
  root,
  production,
  dataDir,
  uploadsDir,
  publicDir: path.join(root, 'public'),
  port: Number(env.PORT) || 3000,
  host: env.HOST || '0.0.0.0',
  databaseUrl: env.DATABASE_URL || '',
  sqliteFile: env.SQLITE_FILE ? path.resolve(root, env.SQLITE_FILE) : path.join(dataDir, 'inventory.db'),
  jwtSecret: resolveSecret(),
  sessionHours: Number(env.SESSION_HOURS) || 12,
  cookieSecure: bool(env.COOKIE_SECURE, production),
  trustProxy: env.TRUST_PROXY || (production ? '1' : ''),
  maxUploadMb: Number(env.MAX_UPLOAD_MB) || 15,
  appUrl: (env.APP_URL || '').replace(/\/+$/, ''),
};
