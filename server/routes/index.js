'use strict';
const express = require('express');
const { csrf, authenticate } = require('../auth');
const { HttpError } = require('../util');
const { db } = require('../db');

const r = express.Router();
r.use(csrf);
r.get('/health', async (req, res) => {
  await db.get('SELECT 1 AS ok');
  res.json({ ok: true, db: db.dialect, time: new Date().toISOString() });
});
r.use('/auth', require('./auth'));
r.use('/attachments', authenticate, require('./attachments'));
const json = express.json({ limit: '25mb' });
r.use((req, res, next) => (req.path === '/admin/restore' ? next() : json(req, res, next)));
r.use(authenticate);
r.use('/', require('./dictionaries'));
r.use('/assets', require('./assets'));
r.use('/assignments', require('./assignments'));
r.use('/transfers', require('./transfers'));
r.use('/maintenance', require('./maintenance'));
r.use('/audits', require('./audits'));
r.use('/consumables', require('./consumables'));
r.use('/reports', require('./reports'));
r.use('/', require('./admin'));
r.use((req, res, next) => next(new HttpError(404, 'Nie znaleziono')));

module.exports = r;
