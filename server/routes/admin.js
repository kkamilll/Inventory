'use strict';
// Użytkownicy, ustawienia, dziennik aktywności, słowniki do formularzy, kopia zapasowa.
const express = require('express');
const fs = require('fs');
const path = require('path');
const config = require('../config');
const { db } = require('../db');
const { TABLES } = require('../schema');
const { exportData, runBackup, listBackups, backupsDir, buildDigest, runDigest } = require('../jobs');
const { smtpConfigured } = require('../mailer');
const { requirePerm, ROLES, hashPassword, validatePassword, publicUser } = require('../auth');
const { HttpError, uuid, now, today, pick, insertSql, updateSql, logActivity, getSettings, setSetting, DEFAULT_SETTINGS } = require('../util');

const r = express.Router();

// ---------- Dane do formularzy (listy wyboru) ----------
r.get('/lookups', async (req, res) => {
  const [branches, locations, categories, suppliers, employees] = await Promise.all([
    db.all('SELECT id, name, city, is_hq FROM branches ORDER BY is_hq DESC, LOWER(name)'),
    db.all('SELECT id, name, branch_id FROM locations ORDER BY LOWER(name)'),
    db.all('SELECT id, name, prefix, icon, color, fields FROM categories ORDER BY LOWER(name)'),
    db.all('SELECT id, name, kind FROM suppliers ORDER BY LOWER(name)'),
    db.all("SELECT id, first_name || ' ' || last_name AS name, department, branch_id, active FROM employees ORDER BY LOWER(last_name), LOWER(first_name)"),
  ]);
  const departments = [...new Set((await db.all('SELECT DISTINCT department FROM employees WHERE department IS NOT NULL')).map((x) => x.department))].sort();
  const groups = (await db.all('SELECT DISTINCT group_name FROM consumables WHERE group_name IS NOT NULL ORDER BY group_name')).map((x) => x.group_name);
  res.json({ branches, locations, categories, suppliers, employees, departments, groups, roles: Object.entries(ROLES).map(([id, r]) => ({ id, name: r.label })) });
});

// ---------- Globalne wyszukiwanie ----------
r.get('/search', async (req, res) => {
  const q = String(req.query.q || '').trim().toLowerCase();
  if (q.length < 2) return res.json({ assets: [], employees: [] });
  const like = '%' + q.replace(/[%_]/g, '') + '%';
  const [assets, employees] = await Promise.all([
    db.all(`SELECT id, tag, name, serial, status FROM assets WHERE LOWER(tag) LIKE ? OR LOWER(name) LIKE ? OR LOWER(serial) LIKE ? OR LOWER(model) LIKE ?
      ORDER BY archived, tag LIMIT 8`, [like, like, like, like]),
    db.all(`SELECT id, first_name || ' ' || last_name AS name, department FROM employees
      WHERE LOWER(first_name || ' ' || last_name) LIKE ? OR LOWER(email) LIKE ? ORDER BY last_name LIMIT 5`, [like, like]),
  ]);
  res.json({ assets, employees });
});

// ---------- Dziennik aktywności ----------
r.get('/activity', async (req, res) => {
  const w = [];
  const p = [];
  for (const f of ['entity', 'entity_id', 'user_id', 'action']) if (req.query[f]) { w.push(`${f} = ?`); p.push(req.query[f]); }
  if (req.query.q) { w.push('(LOWER(summary) LIKE ? OR LOWER(user_name) LIKE ?)'); p.push(`%${String(req.query.q).toLowerCase()}%`, `%${String(req.query.q).toLowerCase()}%`); }
  if (req.query.from) { w.push('at >= ?'); p.push(req.query.from); }
  if (req.query.to) { w.push('at <= ?'); p.push(req.query.to + 'T23:59:59'); }
  const pageSize = Math.min(Number(req.query.page_size) || 100, 500);
  const page = Math.max(Number(req.query.page) || 1, 1);
  const sql = w.length ? 'WHERE ' + w.join(' AND ') : '';
  const total = (await db.get(`SELECT CAST(COUNT(*) AS INTEGER) AS n FROM activity ${sql}`, p)).n;
  const rows = await db.all(`SELECT * FROM activity ${sql} ORDER BY at DESC LIMIT ? OFFSET ?`, [...p, pageSize, (page - 1) * pageSize]);
  res.json({ rows, total, page, page_size: pageSize });
});

// ---------- Użytkownicy ----------
const USER_FIELDS = {
  email: { type: 'string', required: true, label: 'E-mail' },
  name: { type: 'string', required: true, label: 'Imię i nazwisko' },
  role: { type: 'enum', values: Object.keys(ROLES), label: 'Rola' },
  branch_id: 'string',
  active: 'bool',
};
r.get('/users', requirePerm('users.manage'), async (req, res) => {
  res.json((await db.all('SELECT * FROM users ORDER BY LOWER(name)')).map(publicUser));
});
r.post('/users', requirePerm('users.manage'), async (req, res) => {
  const data = pick(req.body, USER_FIELDS);
  validatePassword(req.body?.password);
  Object.assign(data, { id: uuid(), email: data.email.toLowerCase(), role: data.role || 'viewer', active: data.active ?? 1, password_hash: hashPassword(req.body.password), created_at: now() });
  await db.run(...insertSql('users', data));
  await logActivity(req, 'create', 'users', data.id, `Dodano użytkownika ${data.email} (${data.role})`);
  res.status(201).json(publicUser(data));
});
r.put('/users/:id', requirePerm('users.manage'), async (req, res) => {
  const u = await db.get('SELECT * FROM users WHERE id = ?', [req.params.id]);
  if (!u) throw new HttpError(404, 'Nie znaleziono użytkownika');
  const data = pick(req.body, USER_FIELDS, { partial: true });
  if (data.email) data.email = data.email.toLowerCase();
  if (u.id === req.user.id && (data.role && data.role !== 'admin' || data.active === 0)) throw new HttpError(400, 'Nie możesz odebrać sobie uprawnień administratora ani zablokować własnego konta');
  if (req.body?.password) {
    validatePassword(req.body.password);
    data.password_hash = hashPassword(req.body.password);
    data.token_version = (u.token_version || 0) + 1; // reset hasła wylogowuje użytkownika wszędzie
  }  if (Object.keys(data).length) await db.run(...updateSql('users', data, u.id));
  await logActivity(req, 'update', 'users', u.id, `Zmieniono użytkownika ${data.email || u.email}${data.password_hash ? ' (nowe hasło)' : ''}`);
  res.json(publicUser(await db.get('SELECT * FROM users WHERE id = ?', [u.id])));
});
r.delete('/users/:id', requirePerm('users.manage'), async (req, res) => {
  if (req.params.id === req.user.id) throw new HttpError(400, 'Nie możesz usunąć własnego konta');
  const u = await db.get('SELECT * FROM users WHERE id = ?', [req.params.id]);
  if (!u) throw new HttpError(404, 'Nie znaleziono użytkownika');
  await db.run('DELETE FROM users WHERE id = ?', [u.id]);
  await logActivity(req, 'delete', 'users', u.id, `Usunięto użytkownika ${u.email}`);
  res.json({ ok: true });
});

// ---------- Ustawienia ----------
r.get('/settings', async (req, res) => res.json(await getSettings()));
r.put('/settings', requirePerm('settings.manage'), async (req, res) => {
  for (const key of Object.keys(DEFAULT_SETTINGS)) {
    if (key in (req.body || {})) await setSetting(key, String(req.body[key] ?? '').slice(0, 500));
  }
  await logActivity(req, 'update', 'settings', null, 'Zmieniono ustawienia');
  res.json(await getSettings());
});

// ---------- Kopia zapasowa ----------
r.get('/admin/backup', requirePerm('backup'), async (req, res) => {
  const includeFiles = req.query.files === '1';
  const data = await exportData(includeFiles);
  await logActivity(req, 'backup', 'settings', null, `Pobrano kopię zapasową${includeFiles ? ' (z załącznikami)' : ''}`);
  res.setHeader('Content-Disposition', `attachment; filename="inventory-backup-${today()}.json"`);
  res.json(data);
});

r.post('/admin/restore', requirePerm('backup'), express.json({ limit: '500mb' }), async (req, res) => {
  const data = req.body;
  if (!data || data.app !== 'inventory' || !data.tables) throw new HttpError(400, 'To nie jest plik kopii zapasowej tej aplikacji');
  if (!(data.tables.users || []).some((u) => u.role === 'admin' && u.active)) throw new HttpError(400, 'Kopia nie zawiera aktywnego administratora');
  let count = 0;
  await db.tx(async (t) => {
    for (const table of [...TABLES].reverse()) await t.run(`DELETE FROM ${table}`);
    for (const table of TABLES) {
      for (const row of data.tables[table] || []) {
        const clean = Object.fromEntries(Object.entries(row).filter(([k]) => /^[a-z_]+$/.test(k)));
        await t.run(...insertSql(table, clean));
        count++;
      }
    }
  });
  if (data.files) {
    for (const [id, b64] of Object.entries(data.files)) {
      if (/^[0-9a-f-]{36}$/.test(id)) fs.writeFileSync(path.join(config.uploadsDir, id), Buffer.from(b64, 'base64'));
    }
  }
  await logActivity(req, 'restore', 'settings', null, `Przywrócono kopię zapasową z ${data.created_at} (${count} rekordów)`);
  res.json({ ok: true, records: count });
});

// ---------- Zadania automatyczne: kopie i powiadomienia ----------
r.get('/admin/jobs', requirePerm('settings.manage'), async (req, res) => {
  const done = Object.fromEntries((await db.all("SELECT key, value FROM settings WHERE key LIKE 'job:%'")).map((x) => [x.key, x.value]));
  res.json({ smtp: smtpConfigured(), last_digest: done['job:digest_date'] || null, last_backup: done['job:backup_date'] || null, backups: listBackups() });
});
r.post('/admin/backups', requirePerm('backup'), async (req, res) => {
  res.status(201).json({ name: await runBackup(req.user), backups: listBackups() });
});
r.get('/admin/backups/:name', requirePerm('backup'), async (req, res) => {
  const name = req.params.name;
  if (!/^inventory-[\d_-]+\.json$/.test(name) || !fs.existsSync(path.join(backupsDir, name))) throw new HttpError(404, 'Nie ma takiej kopii');
  res.download(path.join(backupsDir, name), name);
});
r.get('/admin/notifications/preview', requirePerm('settings.manage'), async (req, res) => {
  const d = await buildDigest();
  res.json({ total: d.total, html: d.html });
});
r.post('/admin/notifications/send', requirePerm('settings.manage'), async (req, res) => {
  res.json(await runDigest({ force: true, user: req.user }));
});

module.exports = r;
