'use strict';
// Transfery sprzętu między oddziałami.
const express = require('express');
const { db } = require('../db');
const { requirePerm } = require('../auth');
const { HttpError, uuid, now, today, pick, insertSql, updateSql, logActivity, ids, likeParam } = require('../util');

const r = express.Router();

const SELECT = `SELECT t.*, a.tag, a.name AS asset_name, a.serial, fb.name AS from_branch_name, tb.name AS to_branch_name, l.name AS to_location_name
  FROM transfers t JOIN assets a ON a.id = t.asset_id
  LEFT JOIN branches fb ON fb.id = t.from_branch_id
  LEFT JOIN branches tb ON tb.id = t.to_branch_id
  LEFT JOIN locations l ON l.id = t.to_location_id`;

r.get('/', async (req, res) => {
  const w = [];
  const p = [];
  if (req.query.status && req.query.status !== 'all') { w.push('t.status = ?'); p.push(req.query.status); }
  if (req.query.branch_id) { w.push('(t.from_branch_id = ? OR t.to_branch_id = ?)'); p.push(req.query.branch_id, req.query.branch_id); }
  if (req.query.q) {
    w.push('(LOWER(a.tag) LIKE ? OR LOWER(a.name) LIKE ? OR LOWER(t.batch_no) LIKE ? OR LOWER(t.tracking_no) LIKE ?)');
    p.push(...Array(4).fill(likeParam(req.query.q)));
  }
  res.json(await db.all(`${SELECT} ${w.length ? 'WHERE ' + w.join(' AND ') : ''} ORDER BY t.sent_at DESC LIMIT 2000`, p));
});

r.post('/', requirePerm('transfers.write'), async (req, res) => {
  const list = ids(req.body?.asset_ids);
  if (!list.length) throw new HttpError(400, 'Wybierz sprzęt do przesłania');
  const data = pick(req.body, {
    to_branch_id: { type: 'string', required: true, label: 'Oddział docelowy' }, to_location_id: 'string',
    carrier: 'string', tracking_no: 'string', notes: 'string', sent_at: 'date',
  });
  const target = await db.get('SELECT * FROM branches WHERE id = ?', [data.to_branch_id]);
  if (!target) throw new HttpError(400, 'Nie znaleziono oddziału docelowego');
  const batch = `TR-${today().replace(/-/g, '')}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`;
  const instant = !!req.body?.instant;
  await db.tx(async (t) => {
    for (const id of list) {
      const a = await t.get('SELECT * FROM assets WHERE id = ?', [id]);
      if (!a) throw new HttpError(404, 'Nie znaleziono zasobu');
      if (['assigned', 'transit'].includes(a.status)) throw new HttpError(409, `${a.tag} jest ${a.status === 'assigned' ? 'wydany pracownikowi' : 'już w transporcie'}`);
      if (a.branch_id === data.to_branch_id && !data.to_location_id) throw new HttpError(409, `${a.tag} jest już w oddziale ${target.name}`);
      const row = {
        ...data, id: uuid(), batch_no: batch, asset_id: a.id, from_branch_id: a.branch_id, prev_status: a.status,
        sent_at: data.sent_at || today(), created_by: req.user.name, status: instant ? 'completed' : 'in_transit',
      };
      if (instant) { row.received_at = row.sent_at; row.received_by = req.user.name; }
      await t.run(...insertSql('transfers', row));
      if (instant) {
        await t.run('UPDATE assets SET branch_id = ?, location_id = ?, updated_at = ? WHERE id = ?', [data.to_branch_id, data.to_location_id || null, now(), a.id]);
      } else {
        await t.run('UPDATE assets SET status = ?, prev_status = ?, updated_at = ? WHERE id = ?', ['transit', a.status, now(), a.id]);
      }
      await logActivity(req, 'transfer', 'assets', a.id, `${instant ? 'Przeniesiono' : 'Wysłano'} ${a.tag} do: ${target.name} (${batch})`, t);
    }
  });
  res.status(201).json({ batch_no: batch });
});

async function finish(req, res, mode) {
  const list = ids(req.body?.ids);
  if (!list.length) throw new HttpError(400, 'Nie wybrano transferów');
  const locationId = req.body?.location_id || null;
  await db.tx(async (t) => {
    for (const id of list) {
      const tr = await t.get('SELECT t.*, a.tag FROM transfers t JOIN assets a ON a.id = t.asset_id WHERE t.id = ?', [id]);
      if (!tr) throw new HttpError(404, 'Nie znaleziono transferu');
      if (tr.status !== 'in_transit') throw new HttpError(409, `Transfer ${tr.tag} jest już zakończony`);
      const restore = tr.prev_status && tr.prev_status !== 'transit' ? tr.prev_status : 'available';
      if (mode === 'receive') {
        await t.run(...updateSql('transfers', { status: 'completed', received_at: today(), received_by: req.user.name, to_location_id: locationId || tr.to_location_id }, id));
        await t.run('UPDATE assets SET status = ?, branch_id = ?, location_id = ?, prev_status = NULL, updated_at = ? WHERE id = ?',
          [restore, tr.to_branch_id, locationId || tr.to_location_id, now(), tr.asset_id]);
        await logActivity(req, 'transfer', 'assets', tr.asset_id, `Odebrano ${tr.tag} w oddziale docelowym`, t);
      } else {
        await t.run(...updateSql('transfers', { status: 'cancelled', received_at: today(), received_by: req.user.name }, id));
        await t.run('UPDATE assets SET status = ?, prev_status = NULL, updated_at = ? WHERE id = ?', [restore, now(), tr.asset_id]);
        await logActivity(req, 'transfer', 'assets', tr.asset_id, `Anulowano transfer ${tr.tag}`, t);
      }
    }
  });
  res.json({ ok: true });
}
r.post('/receive', requirePerm('transfers.write'), (req, res) => finish(req, res, 'receive'));
r.post('/cancel', requirePerm('transfers.write'), (req, res) => finish(req, res, 'cancel'));

module.exports = r;
