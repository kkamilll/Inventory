'use strict';
// Serwis, naprawy, przeglądy.
const express = require('express');
const { db } = require('../db');
const { requirePerm, can } = require('../auth');
const { HttpError, uuid, now, today, pick, insertSql, updateSql, logActivity, likeParam, sendCsv } = require('../util');

const r = express.Router();
const KINDS = ['repair', 'service', 'inspection', 'upgrade', 'warranty', 'other'];

const SELECT = `SELECT m.*, a.tag, a.name AS asset_name, a.status AS asset_status, s.name AS supplier_name
  FROM maintenance m JOIN assets a ON a.id = m.asset_id LEFT JOIN suppliers s ON s.id = m.supplier_id`;

const FIELDS = {
  kind: { type: 'enum', values: KINDS, label: 'Rodzaj' },
  title: { type: 'string', required: true, label: 'Tytuł' },
  description: 'string', supplier_id: 'string', cost: 'number', opened_at: 'date', resolution: 'string',
};

async function getOne(id) {
  const m = await db.get(`${SELECT} WHERE m.id = ?`, [id]);
  if (!m) throw new HttpError(404, 'Nie znaleziono zgłoszenia');
  return m;
}

r.get('/', async (req, res) => {
  const w = [];
  const p = [];
  if (req.query.status && req.query.status !== 'all') { w.push('m.status = ?'); p.push(req.query.status); }
  if (req.query.asset_id) { w.push('m.asset_id = ?'); p.push(req.query.asset_id); }
  if (req.query.kind) { w.push('m.kind = ?'); p.push(req.query.kind); }
  if (req.query.q) {
    w.push('(LOWER(a.tag) LIKE ? OR LOWER(a.name) LIKE ? OR LOWER(m.title) LIKE ? OR LOWER(s.name) LIKE ?)');
    p.push(...Array(4).fill(likeParam(req.query.q)));
  }
  let rows = await db.all(`${SELECT} ${w.length ? 'WHERE ' + w.join(' AND ') : ''} ORDER BY m.status DESC, m.opened_at DESC LIMIT 2000`, p);
  if (!can(req.user, 'finance.view')) rows = rows.map(({ cost, ...x }) => x);
  if (req.query.format === 'csv') {
    return sendCsv(res, `serwis-${today()}.csv`, [
      { key: 'tag', label: 'Nr inw.' }, { key: 'asset_name', label: 'Zasób' }, { key: 'kind', label: 'Rodzaj' }, { key: 'title', label: 'Tytuł' },
      { key: 'supplier_name', label: 'Serwis' }, { key: 'opened_at', label: 'Otwarto' }, { key: 'closed_at', label: 'Zamknięto' },
      { key: 'status', label: 'Status' }, { key: 'cost', label: 'Koszt' }, { key: 'resolution', label: 'Rozwiązanie' },
    ], rows);
  }
  res.json(rows);
});

r.post('/', requirePerm('maintenance.write'), async (req, res) => {
  const data = pick(req.body, { ...FIELDS, asset_id: { type: 'string', required: true, label: 'Zasób' } });
  const a = await db.get('SELECT * FROM assets WHERE id = ?', [data.asset_id]);
  if (!a) throw new HttpError(404, 'Nie znaleziono zasobu');
  Object.assign(data, { id: uuid(), kind: data.kind || 'repair', status: 'open', opened_at: data.opened_at || today(), created_by: req.user.name, created_at: now() });
  await db.tx(async (t) => {
    if (req.body?.set_repair && !['assigned', 'transit', 'repair'].includes(a.status)) {
      data.prev_status = a.status;
      await t.run('UPDATE assets SET status = ?, updated_at = ? WHERE id = ?', ['repair', now(), a.id]);
    }
    await t.run(...insertSql('maintenance', data));
    await logActivity(req, 'maintenance', 'assets', a.id, `Zgłoszenie serwisowe: ${data.title}`, t);
  });
  res.status(201).json(await getOne(data.id));
});

r.put('/:id', requirePerm('maintenance.write'), async (req, res) => {
  const m = await getOne(req.params.id);
  const data = pick(req.body, { ...FIELDS, closed_at: 'date' }, { partial: true });
  if (Object.keys(data).length) await db.run(...updateSql('maintenance', data, m.id));
  await logActivity(req, 'update', 'assets', m.asset_id, `Zmieniono zgłoszenie serwisowe: ${data.title || m.title}`);
  res.json(await getOne(m.id));
});

r.post('/:id/close', requirePerm('maintenance.write'), async (req, res) => {
  const m = await getOne(req.params.id);
  if (m.status === 'closed') throw new HttpError(409, 'Zgłoszenie jest już zamknięte');
  const data = pick(req.body, { cost: 'number', resolution: 'string', closed_at: 'date' });
  const assetStatus = req.body?.asset_status;
  await db.tx(async (t) => {
    await t.run(...updateSql('maintenance', { ...data, status: 'closed', closed_at: data.closed_at || today() }, m.id));
    if (m.asset_status === 'repair') {
      const next = ['available', 'retired', 'disposed', 'reserved'].includes(assetStatus) ? assetStatus : m.prev_status || 'available';
      await t.run('UPDATE assets SET status = ?, updated_at = ? WHERE id = ?', [next === 'repair' ? 'available' : next, now(), m.asset_id]);
    }
    await logActivity(req, 'maintenance', 'assets', m.asset_id, `Zamknięto zgłoszenie: ${m.title}${data.cost ? ` (koszt ${data.cost})` : ''}`, t);
  });
  res.json(await getOne(m.id));
});

r.delete('/:id', requirePerm('maintenance.write'), async (req, res) => {
  const m = await getOne(req.params.id);
  await db.run('DELETE FROM maintenance WHERE id = ?', [m.id]);
  await logActivity(req, 'delete', 'assets', m.asset_id, `Usunięto zgłoszenie serwisowe: ${m.title}`);
  res.json({ ok: true });
});

module.exports = r;
