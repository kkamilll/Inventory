'use strict';
// Słowniki i proste zasoby: oddziały, lokalizacje, kategorie, dostawcy, pracownicy, licencje.
const express = require('express');
const crud = require('../crud');
const { db } = require('../db');
const { HttpError, uuid, now, today, insertSql, logActivity } = require('../util');
const { requirePerm, can } = require('../auth');

const r = express.Router();
const count = (table, col) => `(SELECT CAST(COUNT(*) AS INTEGER) FROM ${table} x WHERE x.${col} = t.id AND x.archived = 0)`;

r.use('/branches', crud({
  table: 'branches',
  writePerm: 'dictionaries.write',
  order: 't.is_hq DESC, LOWER(t.name)',
  search: ['t.name', 't.city', 't.code'],
  select: `SELECT t.*, ${count('assets', 'branch_id')} AS asset_count,
    (SELECT CAST(COUNT(*) AS INTEGER) FROM locations l WHERE l.branch_id = t.id) AS location_count FROM branches t`,
  fields: {
    name: { type: 'string', required: true, label: 'Nazwa' }, code: 'string', city: 'string', address: 'string',
    phone: 'string', is_hq: 'bool', notes: 'string',
  },
}));

r.use('/locations', crud({
  table: 'locations',
  writePerm: 'dictionaries.write',
  order: 'LOWER(b.name), LOWER(t.name)',
  search: ['t.name', 'b.name'],
  filters: ['branch_id'],
  select: `SELECT t.*, b.name AS branch_name, ${count('assets', 'location_id')} AS asset_count
    FROM locations t LEFT JOIN branches b ON b.id = t.branch_id`,
  fields: { name: { type: 'string', required: true, label: 'Nazwa' }, branch_id: { type: 'string', required: true, label: 'Oddział' }, floor: 'string', notes: 'string' },
}));

r.use('/categories', crud({
  table: 'categories',
  writePerm: 'dictionaries.write',
  order: 'LOWER(t.name)',
  search: ['t.name', 't.prefix'],
  select: `SELECT t.*, ${count('assets', 'category_id')} AS asset_count FROM categories t`,
  fields: {
    name: { type: 'string', required: true, label: 'Nazwa' }, prefix: { type: 'string', max: 12 }, icon: 'string',
    color: { type: 'string', pattern: /^#[0-9a-fA-F]{3,8}$/, label: 'Kolor' }, fields: 'json', depreciation_months: 'int', notes: 'string',
  },
}));

r.use('/suppliers', crud({
  table: 'suppliers',
  writePerm: 'suppliers.write',
  order: 'LOWER(t.name)',
  search: ['t.name', 't.tax_id', 't.email', 't.contact_person'],
  filters: ['kind'],
  select: `SELECT t.*, (SELECT CAST(COUNT(*) AS INTEGER) FROM assets a WHERE a.supplier_id = t.id OR a.lessor_id = t.id) AS asset_count FROM suppliers t`,
  fields: {
    name: { type: 'string', required: true, label: 'Nazwa' }, kind: 'string', tax_id: 'string', contact_person: 'string',
    email: 'string', phone: 'string', address: 'string', website: 'string', notes: 'string',
  },
}));

r.use('/employees', crud({
  table: 'employees',
  entity: 'employees',
  writePerm: 'dictionaries.write',
  order: 't.active DESC, LOWER(t.last_name), LOWER(t.first_name)',
  search: ['t.first_name', 't.last_name', 't.email', 't.department', 't.employee_no', "t.first_name || ' ' || t.last_name"],
  filters: ['branch_id', 'department', 'active'],
  label: (e) => `${e.first_name} ${e.last_name}`,
  select: `SELECT t.*, t.first_name || ' ' || t.last_name AS full_name, b.name AS branch_name,
    (SELECT CAST(COUNT(*) AS INTEGER) FROM assets a WHERE a.employee_id = t.id) AS asset_count
    FROM employees t LEFT JOIN branches b ON b.id = t.branch_id`,
  fields: {
    first_name: { type: 'string', required: true, label: 'Imię' }, last_name: { type: 'string', required: true, label: 'Nazwisko' },
    email: 'string', phone: 'string', department: 'string', job_title: 'string', employee_no: 'string',
    branch_id: 'string', active: 'bool', notes: 'string',
  },
  csv: [
    { key: 'first_name', label: 'Imię' }, { key: 'last_name', label: 'Nazwisko' }, { key: 'email', label: 'E-mail' },
    { key: 'phone', label: 'Telefon' }, { key: 'department', label: 'Dział' }, { key: 'job_title', label: 'Stanowisko' },
    { key: 'employee_no', label: 'Nr ewidencyjny' }, { key: 'branch_name', label: 'Oddział' }, { key: 'asset_count', label: 'Liczba sprzętu' },
  ],
  beforeDelete: async (e) => {
    const n = await db.get('SELECT CAST(COUNT(*) AS INTEGER) AS n FROM assets WHERE employee_id = ?', [e.id]);
    if (n.n) throw new HttpError(409, `Pracownik ma ${n.n} wydanych pozycji — najpierw przyjmij zwroty lub oznacz go jako nieaktywnego`);
  },
}));

r.use('/licenses', crud({
  table: 'licenses',
  writePerm: 'licenses.write',
  order: 'LOWER(t.name)',
  search: ['t.name', 't.license_key', 's.name'],
  filters: ['supplier_id'],
  select: `SELECT t.*, s.name AS supplier_name,
    (SELECT CAST(COUNT(*) AS INTEGER) FROM license_assignments la WHERE la.license_id = t.id) AS assigned_count
    FROM licenses t LEFT JOIN suppliers s ON s.id = t.supplier_id`,
  // klucz licencji i koszt tylko dla osób zarządzających licencjami / finansami
  mapRow: (row, req) => {
    const out = { ...row };
    if (!can(req.user, 'licenses.write')) delete out.license_key;
    if (!can(req.user, 'finance.view')) delete out.cost;
    return out;
  },
  fields: {
    name: { type: 'string', required: true, label: 'Nazwa' }, supplier_id: 'string', license_key: 'string',
    seats: 'int', seats_used: 'int', valid_from: 'date', valid_until: 'date', cost: 'number', billing: 'string', notes: 'string',
  },
  csv: [
    { key: 'name', label: 'Nazwa' }, { key: 'supplier_name', label: 'Dostawca' }, { key: 'seats', label: 'Stanowiska' },
    { key: 'seats_used', label: 'Wykorzystane' }, { key: 'valid_from', label: 'Ważna od' }, { key: 'valid_until', label: 'Ważna do' },
    { key: 'cost', label: 'Koszt' }, { key: 'billing', label: 'Rozliczenie' },
  ],
  // Przypisania licencji do pracowników i/lub sprzętu
  extend(lr, { getOne }) {
    const ASG = `SELECT la.*, l.name AS license_name, e.first_name || ' ' || e.last_name AS employee_name, a.tag AS asset_tag, a.name AS asset_name
      FROM license_assignments la JOIN licenses l ON l.id = la.license_id
      LEFT JOIN employees e ON e.id = la.employee_id LEFT JOIN assets a ON a.id = la.asset_id`;
    lr.get('/assignments', async (req, res) => {
      const w = [];
      const p = [];
      if (req.query.employee_id) { w.push('la.employee_id = ?'); p.push(req.query.employee_id); }
      if (req.query.asset_id) { w.push('la.asset_id = ?'); p.push(req.query.asset_id); }
      if (!w.length) throw new HttpError(400, 'Podaj pracownika lub zasób');
      res.json(await db.all(`${ASG} WHERE ${w.join(' AND ')} ORDER BY l.name`, p));
    });
    lr.get('/:id/assignments', async (req, res) => {
      res.json(await db.all(`${ASG} WHERE la.license_id = ? ORDER BY la.assigned_at DESC`, [req.params.id]));
    });
    lr.post('/:id/assignments', requirePerm('licenses.write'), async (req, res) => {
      const lic = await getOne(req.params.id);
      const employeeId = req.body?.employee_id || null;
      const assetId = req.body?.asset_id || null;
      if (!employeeId && !assetId) throw new HttpError(400, 'Wybierz pracownika lub sprzęt');
      if (lic.seats && lic.assigned_count >= lic.seats) throw new HttpError(409, `Brak wolnych stanowisk (${lic.assigned_count}/${lic.seats})`);
      const dup = await db.get('SELECT id FROM license_assignments WHERE license_id = ? AND COALESCE(employee_id, \'\') = ? AND COALESCE(asset_id, \'\') = ?',
        [lic.id, employeeId || '', assetId || '']);
      if (dup) throw new HttpError(409, 'To przypisanie już istnieje');
      const row = {
        id: uuid(), license_id: lic.id, employee_id: employeeId, asset_id: assetId, assigned_at: req.body?.assigned_at || today(),
        note: req.body?.note ? String(req.body.note).slice(0, 500) : null, created_by: req.user.name, created_at: now(),
      };
      await db.run(...insertSql('license_assignments', row));
      await logActivity(req, 'assign', 'licenses', lic.id, `Przypisano licencję „${lic.name}”`);
      res.status(201).json(await db.get(`${ASG} WHERE la.id = ?`, [row.id]));
    });
    lr.delete('/:id/assignments/:aid', requirePerm('licenses.write'), async (req, res) => {
      const lic = await getOne(req.params.id);
      await db.run('DELETE FROM license_assignments WHERE id = ? AND license_id = ?', [req.params.aid, lic.id]);
      await logActivity(req, 'update', 'licenses', lic.id, `Odebrano przypisanie licencji „${lic.name}”`);
      res.json({ ok: true });
    });
  },
}));

module.exports = r;
