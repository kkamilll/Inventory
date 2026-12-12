'use strict';
const crypto = require('crypto');
const { db } = require('./db');

class HttpError extends Error {
  constructor(status, message, details) {
    super(message);
    this.status = status;
    this.details = details;
  }
}

const uuid = () => crypto.randomUUID();
const now = () => new Date().toISOString();
const today = () => localDate(new Date());

function localDate(d) {
  const z = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())}`;
}
function addDays(dateStr, days) {
  const d = dateStr ? new Date(dateStr + 'T12:00:00') : new Date();
  d.setDate(d.getDate() + days);
  return localDate(d);
}
function monthsBetween(a, b) {
  const d1 = new Date(a + 'T12:00:00');
  const d2 = new Date(b + 'T12:00:00');
  return (d2.getFullYear() - d1.getFullYear()) * 12 + (d2.getMonth() - d1.getMonth()) + (d2.getDate() >= d1.getDate() ? 0 : -1);
}

/**
 * Wybiera i konwertuje pola z body według specyfikacji.
 * spec: { pole: 'string' | 'number' | 'int' | 'bool' | 'date' | 'json' | { type, required, values, max } }
 */
function pick(body, spec, { partial = false } = {}) {
  const out = {};
  body = body || {};
  for (const [key, raw] of Object.entries(spec)) {
    const def = typeof raw === 'string' ? { type: raw } : raw;
    if (!(key in body)) {
      if (!partial && def.required) throw new HttpError(400, `Pole "${def.label || key}" jest wymagane`);
      continue;
    }
    const v = coerce(body[key], def, key);
    if (def.required && (v === null || v === '')) throw new HttpError(400, `Pole "${def.label || key}" jest wymagane`);
    out[key] = v;
  }
  return out;
}

function coerce(val, def, key) {
  const type = def.type || 'string';
  if (val === null || val === undefined || (val === '' && type !== 'bool')) return null;
  switch (type) {
    case 'number':
    case 'int': {
      const n = Number(String(val).replace(/\s/g, '').replace(',', '.'));
      if (!Number.isFinite(n)) throw new HttpError(400, `Pole "${def.label || key}" musi być liczbą`);
      return type === 'int' ? Math.round(n) : n;
    }
    case 'bool':
      return val === true || val === 1 || ['1', 'true', 'on', 'tak'].includes(String(val).toLowerCase()) ? 1 : 0;
    case 'date': {
      const s = String(val).slice(0, 10);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) throw new HttpError(400, `Pole "${def.label || key}" musi być datą (RRRR-MM-DD)`);
      return s;
    }
    case 'json':
      return typeof val === 'string' ? val : JSON.stringify(val);
    case 'enum': {
      const s = String(val);
      if (!def.values.includes(s)) throw new HttpError(400, `Nieprawidłowa wartość pola "${def.label || key}"`);
      return s;
    }
    default: {
      const s = String(val).trim();
      if (s.length > (def.max || 5000)) throw new HttpError(400, `Pole "${def.label || key}" jest za długie`);
      if (def.pattern && s !== '' && !def.pattern.test(s)) throw new HttpError(400, `Nieprawidłowy format pola "${def.label || key}"`);
      return s === '' ? null : s;
    }
  }
}

function insertSql(table, data) {
  const cols = Object.keys(data);
  return [`INSERT INTO ${table} (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`, cols.map((c) => data[c])];
}
function updateSql(table, data, id) {
  const cols = Object.keys(data);
  return [`UPDATE ${table} SET ${cols.map((c) => `${c} = ?`).join(', ')} WHERE id = ?`, [...cols.map((c) => data[c]), id]];
}

async function logActivity(reqOrUser, action, entity, entityId, summary, t = db) {
  const user = reqOrUser && reqOrUser.user ? reqOrUser.user : reqOrUser;
  await t.run(
    'INSERT INTO activity (id, at, user_id, user_name, action, entity, entity_id, summary) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
    [uuid(), now(), user?.id || null, user?.name || 'system', action, entity, entityId, summary ? String(summary).slice(0, 1000) : null]
  );
}

async function getSettings(t = db) {
  const rows = await t.all('SELECT key, value FROM settings');
  const s = { ...DEFAULT_SETTINGS };
  for (const r of rows) if (!r.key.startsWith('seq:') && !r.key.startsWith('job:')) s[r.key] = r.value;
  return s;
}
async function setSetting(key, value, t = db) {
  await t.run('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', [key, value == null ? null : String(value)]);
}

const DEFAULT_SETTINGS = {
  company_name: 'Moja Firma',
  company_address: '',
  company_tax_id: '',
  tag_prefix: 'INV',
  currency: 'PLN',
  default_loan_days: '365',
  warranty_alert_days: '30',
  lease_alert_days: '60',
  app_url: '',
  label_size: 'medium',
  notify_enabled: '0',
  notify_emails: '',
  notify_hour: '7',
  notify_employees: '0',
  backup_enabled: '1',
  backup_hour: '2',
  backup_keep: '14',
};

// ---------- CSV ----------
function csvCell(v) {
  if (v === null || v === undefined) return '';
  const s = String(v);
  return /[";\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}
function toCsv(columns, rows) {
  const head = columns.map((c) => csvCell(c.label)).join(';');
  const body = rows.map((r) => columns.map((c) => csvCell(typeof c.value === 'function' ? c.value(r) : r[c.key])).join(';'));
  return '﻿' + [head, ...body].join('\r\n');
}
function sendCsv(res, filename, columns, rows) {
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
  res.send(toCsv(columns, rows));
}
function parseCsv(text) {
  text = String(text || '').replace(/^﻿/, '');
  const firstLine = text.split(/\r?\n/)[0] || '';
  const sep = (firstLine.match(/;/g) || []).length >= (firstLine.match(/,/g) || []).length ? ';' : ',';
  const rows = [];
  let row = [], cell = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) {
      if (ch === '"') {
        if (text[i + 1] === '"') { cell += '"'; i++; } else q = false;
      } else cell += ch;
    } else if (ch === '"') q = true;
    else if (ch === sep) { row.push(cell); cell = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(cell); rows.push(row); row = []; cell = '';
    } else cell += ch;
  }
  if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
  const nonEmpty = rows.filter((r) => r.some((c) => c.trim() !== ''));
  if (!nonEmpty.length) return [];
  const header = nonEmpty[0].map((h) => h.trim());
  return nonEmpty.slice(1).map((r) => Object.fromEntries(header.map((h, i) => [h, (r[i] ?? '').trim()])));
}

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function inList(column, values, params) {
  params.push(...values);
  return `${column} IN (${values.map(() => '?').join(', ')})`;
}
function likeParam(q) {
  return '%' + String(q).toLowerCase().replace(/[%_]/g, '') + '%';
}
function ids(v) {
  const arr = Array.isArray(v) ? v : String(v || '').split(',');
  return [...new Set(arr.map((x) => String(x).trim()).filter(Boolean))].slice(0, 2000);
}

module.exports = {
  HttpError, uuid, now, today, localDate, addDays, monthsBetween, pick, insertSql, updateSql,
  logActivity, getSettings, setSetting, DEFAULT_SETTINGS, toCsv, sendCsv, parseCsv, esc, inList, likeParam, ids,
};
