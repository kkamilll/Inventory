'use strict';
// Fabryka prostych zasobów CRUD (słowniki, pracownicy, licencje, materiały...).
const express = require('express');
const { db } = require('./db');
const { requirePerm } = require('./auth');
const { HttpError, uuid, now, pick, insertSql, updateSql, logActivity, likeParam, sendCsv } = require('./util');

module.exports = function crud(opts) {
  const {
    table, entity = table, fields, search = [], filters = [], order = 't.name', writePerm,
    select = `SELECT t.* FROM ${table} t`, label = (r) => r.name, beforeDelete, csv, extend,
    mapRow = (row) => row, // (row, req) => row — np. ukrycie pól przed rolami bez uprawnień
  } = opts;
  const r = express.Router();

  async function list(query) {
    const where = [];
    const p = [];
    if (query.q && search.length) {
      where.push('(' + search.map((c) => `LOWER(${c}) LIKE ?`).join(' OR ') + ')');
      search.forEach(() => p.push(likeParam(query.q)));
    }
    for (const f of filters) {
      if (query[f] !== undefined && query[f] !== '') {
        where.push(`t.${f} = ?`);
        p.push(query[f]);
      }
    }
    return db.all(`${select} ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY ${order}`, p);
  }
  async function getOne(id) {
    const row = await db.get(`${select} WHERE t.id = ?`, [id]);
    if (!row) throw new HttpError(404, 'Nie znaleziono rekordu');
    return row;
  }

  r.get('/', async (req, res) => {
    const rows = (await list(req.query)).map((x) => mapRow(x, req));
    if (req.query.format === 'csv' && csv) return sendCsv(res, `${entity}.csv`, csv, rows);
    res.json(rows);
  });
  if (extend) extend(r, { getOne });
  r.get('/:id', async (req, res) => res.json(mapRow(await getOne(req.params.id), req)));

  r.post('/', requirePerm(writePerm), async (req, res) => {
    const data = pick(req.body, fields);
    data.id = uuid();
    data.created_at = now();
    await db.run(...insertSql(table, data));
    const row = await getOne(data.id);
    await logActivity(req, 'create', entity, data.id, `Dodano: ${label(row)}`);
    res.status(201).json(row);
  });

  r.put('/:id', requirePerm(writePerm), async (req, res) => {
    await getOne(req.params.id);
    const data = pick(req.body, fields, { partial: true });
    if (Object.keys(data).length) await db.run(...updateSql(table, data, req.params.id));
    const row = await getOne(req.params.id);
    await logActivity(req, 'update', entity, row.id, `Zmieniono: ${label(row)}`);
    res.json(row);
  });

  r.delete('/:id', requirePerm(writePerm), async (req, res) => {
    const row = await getOne(req.params.id);
    if (beforeDelete) await beforeDelete(row);
    await db.run(`DELETE FROM ${table} WHERE id = ?`, [row.id]);
    await logActivity(req, 'delete', entity, row.id, `Usunięto: ${label(row)}`);
    res.json({ ok: true });
  });

  return r;
};
