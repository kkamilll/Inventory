'use strict';
// Tworzy konto administratora lub resetuje hasło istniejącego konta.
// Użycie: npm run create-admin -- email@firma.pl NoweHaslo123 "Imię Nazwisko"
const { init, db } = require('../server/db');
const { hashPassword } = require('../server/auth');
const { uuid, now } = require('../server/util');

(async () => {
  const [email, password, name = 'Administrator'] = process.argv.slice(2);
  if (!email || !password || password.length < 8) {
    console.log('Użycie: npm run create-admin -- <email> <hasło (min. 8 znaków)> ["Imię Nazwisko"]');
    process.exit(1);
  }
  await init();
  const existing = await db.get('SELECT id FROM users WHERE LOWER(email) = ?', [email.toLowerCase()]);
  if (existing) {
    await db.run("UPDATE users SET password_hash = ?, role = 'admin', active = 1 WHERE id = ?", [hashPassword(password), existing.id]);
    console.log(`Zaktualizowano konto ${email} (rola: admin, nowe hasło).`);
  } else {
    await db.run("INSERT INTO users (id, email, name, password_hash, role, active, created_at) VALUES (?, ?, ?, ?, 'admin', 1, ?)",
      [uuid(), email.toLowerCase(), name, hashPassword(password), now()]);
    console.log(`Utworzono administratora ${email}.`);
  }
  await db.close();
})().catch((e) => { console.error(e); process.exit(1); });
