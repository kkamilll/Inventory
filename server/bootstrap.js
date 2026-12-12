'use strict';
const crypto = require('crypto');
const config = require('./config');
const { db } = require('./db');
const { hashPassword } = require('./auth');
const { uuid, now } = require('./util');

// Przy pierwszym uruchomieniu (pusta tabela users) tworzy konto administratora.
async function ensureAdmin() {
  const row = await db.get('SELECT CAST(COUNT(*) AS INTEGER) AS n FROM users');
  if (row.n > 0) return;
  const email = (process.env.ADMIN_EMAIL || 'admin@firma.pl').toLowerCase();
  let password = process.env.ADMIN_PASSWORD;
  let generated = false;
  if (!password) {
    if (config.production) {
      password = crypto.randomBytes(9).toString('base64url');
      generated = true;
    } else password = 'admin123';
  }
  await db.run(
    'INSERT INTO users (id, email, name, password_hash, role, active, created_at) VALUES (?, ?, ?, ?, ?, 1, ?)',
    [uuid(), email, 'Administrator', hashPassword(password), 'admin', now()]
  );
  console.log('\n  Utworzono konto administratora:');
  console.log(`    e-mail: ${email}`);
  console.log(`    hasło:  ${process.env.ADMIN_PASSWORD ? '(z ADMIN_PASSWORD)' : password}`);
  if (generated || !process.env.ADMIN_PASSWORD) console.log('    Zmień hasło po pierwszym logowaniu!\n');
}

module.exports = { ensureAdmin };
