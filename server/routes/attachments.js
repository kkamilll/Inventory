'use strict';
// Załączniki (faktury, zdjęcia, umowy, protokoły) przechowywane w DATA_DIR/uploads.
const express = require('express');
const fs = require('fs');
const path = require('path');
const config = require('../config');
const { db } = require('../db');
const { requirePerm } = require('../auth');
const { HttpError, uuid, now, logActivity } = require('../util');

const r = express.Router();
const ENTITIES = ['assets', 'maintenance', 'licenses', 'audits', 'employees', 'consumables'];
const INLINE = /^(image\/(png|jpe?g|gif|webp)|application\/pdf)$/;

r.get('/', async (req, res) => {
  const { entity, entity_id: entityId } = req.query;
  if (!ENTITIES.includes(entity) || !entityId) throw new HttpError(400, 'Nieprawidłowe parametry');
  res.json(await db.all('SELECT * FROM attachments WHERE entity = ? AND entity_id = ? ORDER BY created_at DESC', [entity, entityId]));
});

r.post('/', requirePerm('attachments.write', 'assets.write'),
  express.raw({ type: () => true, limit: `${config.maxUploadMb}mb` }),
  async (req, res) => {
    const { entity, entity_id: entityId } = req.query;
    if (!ENTITIES.includes(entity) || !entityId) throw new HttpError(400, 'Nieprawidłowe parametry');
    if (!req.body || !req.body.length) throw new HttpError(400, 'Pusty plik');
    const filename = String(req.query.name || 'plik').replace(/[\\/:*?"<>|\r\n]/g, '_').slice(0, 200);
    const id = uuid();
    fs.writeFileSync(path.join(config.uploadsDir, id), req.body);
    const row = { id, entity, entity_id: entityId, filename, mime: String(req.headers['content-type'] || 'application/octet-stream').slice(0, 100), size: req.body.length, created_by: req.user.name, created_at: now() };
    await db.run('INSERT INTO attachments (id, entity, entity_id, filename, mime, size, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      [row.id, row.entity, row.entity_id, row.filename, row.mime, row.size, row.created_by, row.created_at]);
    await logActivity(req, 'attach', entity, entityId, `Dodano załącznik: ${filename}`);
    res.status(201).json(row);
  });

r.get('/:id/file', async (req, res) => {
  const a = await db.get('SELECT * FROM attachments WHERE id = ?', [req.params.id]);
  if (!a) throw new HttpError(404, 'Nie znaleziono pliku');
  const file = path.join(config.uploadsDir, a.id);
  if (!fs.existsSync(file)) throw new HttpError(404, 'Plik nie istnieje na dysku');
  const inline = INLINE.test(a.mime || '') && req.query.download !== '1';
  res.setHeader('Content-Type', inline ? a.mime : 'application/octet-stream');
  res.setHeader('Content-Disposition', `${inline ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(a.filename)}`);
  res.setHeader('Content-Security-Policy', "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'");
  fs.createReadStream(file).pipe(res);
});

r.delete('/:id', requirePerm('attachments.write', 'assets.write'), async (req, res) => {
  const a = await db.get('SELECT * FROM attachments WHERE id = ?', [req.params.id]);
  if (!a) throw new HttpError(404, 'Nie znaleziono pliku');
  await db.run('DELETE FROM attachments WHERE id = ?', [a.id]);
  fs.rmSync(path.join(config.uploadsDir, a.id), { force: true });
  await logActivity(req, 'delete', a.entity, a.entity_id, `Usunięto załącznik: ${a.filename}`);
  res.json({ ok: true });
});

module.exports = r;
