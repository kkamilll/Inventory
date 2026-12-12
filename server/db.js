'use strict';
// Warstwa bazy danych: jedno API (all/get/run/exec/tx) dla SQLite (lokalnie) i PostgreSQL (hosting).
// Zapytania piszemy z placeholderami "?" — dla PostgreSQL są zamieniane na $1, $2, ...
const config = require('./config');
const MIGRATIONS = require('./schema');

const db = {};

function normalize(params) {
  return params.map((v) => (v === undefined ? null : typeof v === 'boolean' ? (v ? 1 : 0) : v));
}

function toPg(sql) {
  let i = 0;
  return sql.replace(/\?/g, () => '$' + ++i);
}

function sqliteAdapter(file) {
  const { DatabaseSync } = require('node:sqlite');
  const raw = new DatabaseSync(file);
  raw.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');
  const cache = new Map();
  const stmt = (sql) => {
    let s = cache.get(sql);
    if (!s) {
      if (cache.size > 500) cache.clear();
      s = raw.prepare(sql);
      cache.set(sql, s);
    }
    return s;
  };
  const api = {
    dialect: 'sqlite',
    describe: `SQLite (${file})`,
    all: async (sql, p = []) => stmt(sql).all(...normalize(p)).map((r) => ({ ...r })),
    get: async (sql, p = []) => {
      const r = stmt(sql).get(...normalize(p));
      return r ? { ...r } : null;
    },
    run: async (sql, p = []) => ({ changes: Number(stmt(sql).run(...normalize(p)).changes) }),
    exec: async (sql) => { raw.exec(sql); },
    close: async () => raw.close(),
  };
  // SQLite ma jedno połączenie — transakcje kolejkujemy, żeby się nie przeplatały.
  let lock = Promise.resolve();
  api.tx = (fn) => {
    const scoped = { ...api, tx: (f) => f(scoped) };
    const run = lock.then(async () => {
      raw.exec('BEGIN');
      try {
        const r = await fn(scoped);
        raw.exec('COMMIT');
        return r;
      } catch (e) {
        raw.exec('ROLLBACK');
        throw e;
      }
    });
    lock = run.catch(() => {});
    return run;
  };
  return api;
}

function pgAdapter(url) {
  const { Pool, types } = require('pg');
  types.setTypeParser(20, (v) => Number(v)); // int8
  types.setTypeParser(1700, (v) => Number(v)); // numeric
  const local = /@(localhost|127\.0\.0\.1|db|postgres)[:/]/.test(url);
  const sslMode = process.env.PGSSL || (local ? 'disable' : 'require');
  const ssl = sslMode === 'disable' ? false : { rejectUnauthorized: sslMode === 'strict' };
  const pool = new Pool({ connectionString: url, ssl, max: Number(process.env.PG_POOL) || 10 });
  const make = (q) => ({
    dialect: 'pg',
    describe: 'PostgreSQL',
    all: async (s, p = []) => (await q(toPg(s), normalize(p))).rows,
    get: async (s, p = []) => (await q(toPg(s), normalize(p))).rows[0] || null,
    run: async (s, p = []) => ({ changes: (await q(toPg(s), normalize(p))).rowCount }),
    exec: async (s) => { await q(s); },
  });
  const api = make((s, p) => pool.query(s, p));
  api.close = () => pool.end();
  api.tx = async (fn) => {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const scoped = make((s, p) => client.query(s, p));
      scoped.tx = (f) => f(scoped);
      const r = await fn(scoped);
      await client.query('COMMIT');
      return r;
    } catch (e) {
      await client.query('ROLLBACK').catch(() => {});
      throw e;
    } finally {
      client.release();
    }
  };
  return api;
}

async function migrate() {
  await db.exec('CREATE TABLE IF NOT EXISTS _migrations (id INTEGER PRIMARY KEY, name TEXT, applied_at TEXT)');
  const done = new Set((await db.all('SELECT id FROM _migrations')).map((r) => Number(r.id)));
  for (const m of MIGRATIONS) {
    if (done.has(m.id)) continue;
    const sql = db.dialect === 'pg' ? m.sql.replace(/\bREAL\b/g, 'DOUBLE PRECISION') : m.sql;
    await db.tx(async (t) => {
      await t.exec(sql);
      await t.run('INSERT INTO _migrations (id, name, applied_at) VALUES (?, ?, ?)', [m.id, m.name, new Date().toISOString()]);
    });
    console.log(`[db] migracja ${m.id} (${m.name}) zastosowana`);
  }
}

async function init() {
  if (db.dialect) return db;
  Object.assign(db, config.databaseUrl ? pgAdapter(config.databaseUrl) : sqliteAdapter(config.sqliteFile));
  await migrate();
  return db;
}

module.exports = { db, init };
