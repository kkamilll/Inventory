'use strict';
// Pulpit i raporty. Każdy raport zwraca { title, columns, rows } i może być pobrany jako CSV (?format=csv).
const express = require('express');
const { db } = require('../db');
const { requirePerm, can } = require('../auth');
const { HttpError, today, addDays, monthsBetween, getSettings, sendCsv } = require('../util');
const { STATUS_LABELS } = require('./assets');

const r = express.Router();

r.get('/dashboard', async (req, res) => {
  const t = today();
  const s = await getSettings();
  const warrantyDays = Number(s.warranty_alert_days) || 30;
  const leaseDays = Number(s.lease_alert_days) || 60;
  const one = async (sql, p = []) => (await db.get(sql, p)) || {};
  const [byStatus, totals, byCategory, byBranch, assignments, overdue, maintenance, audits, lowStock, warranties, leases, licenses, recent, monthly] = await Promise.all([
    db.all('SELECT status, CAST(COUNT(*) AS INTEGER) AS n FROM assets WHERE archived = 0 GROUP BY status'),
    one(`SELECT CAST(COUNT(*) AS INTEGER) AS total, COALESCE(SUM(purchase_price), 0) AS value,
      COALESCE(SUM(CASE WHEN ownership = 'leased' AND (lease_end IS NULL OR lease_end >= ?) THEN lease_monthly ELSE 0 END), 0) AS lease_monthly
      FROM assets WHERE archived = 0 AND status NOT IN ('retired', 'disposed')`, [t]),
    db.all(`SELECT c.name, c.color, CAST(COUNT(a.id) AS INTEGER) AS n, COALESCE(SUM(a.purchase_price), 0) AS value
      FROM assets a LEFT JOIN categories c ON c.id = a.category_id WHERE a.archived = 0 GROUP BY c.name, c.color ORDER BY n DESC`),
    db.all(`SELECT b.name, CAST(COUNT(a.id) AS INTEGER) AS n FROM assets a LEFT JOIN branches b ON b.id = a.branch_id
      WHERE a.archived = 0 GROUP BY b.name ORDER BY n DESC`),
    one('SELECT CAST(COUNT(*) AS INTEGER) AS n FROM assignments WHERE returned_at IS NULL'),
    db.all(`SELECT s.id, s.due_at, a.id AS asset_id, a.tag, a.name AS asset_name, e.first_name || ' ' || e.last_name AS employee_name
      FROM assignments s JOIN assets a ON a.id = s.asset_id LEFT JOIN employees e ON e.id = s.employee_id
      WHERE s.returned_at IS NULL AND s.due_at < ? ORDER BY s.due_at LIMIT 50`, [t]),
    one("SELECT CAST(COUNT(*) AS INTEGER) AS n FROM maintenance WHERE status = 'open'"),
    db.all(`SELECT au.id, au.name, (SELECT CAST(COUNT(*) AS INTEGER) FROM audit_items i WHERE i.audit_id = au.id AND i.expected = 1) AS expected_count,
      (SELECT CAST(COUNT(*) AS INTEGER) FROM audit_items i WHERE i.audit_id = au.id AND i.expected = 1 AND i.found = 1) AS found_count
      FROM audits au WHERE au.status = 'open' ORDER BY au.created_at DESC`),
    db.all('SELECT id, name, quantity, min_quantity, unit FROM consumables WHERE min_quantity IS NOT NULL AND quantity <= min_quantity ORDER BY name LIMIT 50'),
    db.all(`SELECT id, tag, name, warranty_until FROM assets WHERE archived = 0 AND status NOT IN ('retired', 'disposed')
      AND warranty_until >= ? AND warranty_until <= ? ORDER BY warranty_until LIMIT 50`, [t, addDays(t, warrantyDays)]),
    db.all(`SELECT a.id, a.tag, a.name, a.lease_end, a.lease_monthly, s.name AS lessor_name FROM assets a LEFT JOIN suppliers s ON s.id = a.lessor_id
      WHERE a.archived = 0 AND a.ownership = 'leased' AND a.lease_end >= ? AND a.lease_end <= ? ORDER BY a.lease_end LIMIT 50`, [t, addDays(t, leaseDays)]),
    db.all('SELECT id, name, valid_until FROM licenses WHERE valid_until >= ? AND valid_until <= ? ORDER BY valid_until LIMIT 50', [t, addDays(t, 60)]),
    db.all('SELECT * FROM activity ORDER BY at DESC LIMIT 12'),
    db.all(`SELECT SUBSTR(created_at, 1, 7) AS month, CAST(COUNT(*) AS INTEGER) AS n FROM assets
      WHERE created_at >= ? GROUP BY SUBSTR(created_at, 1, 7) ORDER BY month`, [addDays(t, -365)]),
  ]);
  const fin = can(req.user, 'finance.view');
  res.json({
    by_status: Object.fromEntries(byStatus.map((x) => [x.status, x.n])),
    total: byStatus.reduce((s, x) => s + x.n, 0),
    value: fin ? totals.value : null,
    lease_monthly: fin ? totals.lease_monthly : null,
    by_category: byCategory.map((x) => ({ ...x, value: fin ? x.value : null })),
    by_branch: byBranch,
    active_assignments: assignments.n || 0,
    overdue,
    open_maintenance: maintenance.n || 0,
    open_audits: audits,
    low_stock: lowStock,
    warranties,
    leases: leases.map((x) => ({ ...x, lease_monthly: fin ? x.lease_monthly : null })),
    licenses,
    recent,
    monthly,
  });
});

// ---------- Definicje raportów ----------
const money = { type: 'money' };
const REPORTS = {
  'by-category': {
    title: 'Zasoby wg kategorii', finance: false,
    async run() {
      const rows = await db.all(`SELECT COALESCE(c.name, '(bez kategorii)') AS category, CAST(COUNT(a.id) AS INTEGER) AS count,
        CAST(SUM(CASE WHEN a.status = 'available' THEN 1 ELSE 0 END) AS INTEGER) AS available,
        CAST(SUM(CASE WHEN a.status = 'assigned' THEN 1 ELSE 0 END) AS INTEGER) AS assigned,
        COALESCE(SUM(a.purchase_price), 0) AS value
        FROM assets a LEFT JOIN categories c ON c.id = a.category_id WHERE a.archived = 0 GROUP BY c.name ORDER BY count DESC`);
      return { columns: [{ key: 'category', label: 'Kategoria' }, { key: 'count', label: 'Ilość' }, { key: 'available', label: 'Dostępne' }, { key: 'assigned', label: 'Wydane' }, { key: 'value', label: 'Wartość zakupu', ...money, finance: true }], rows };
    },
  },
  'by-branch': {
    title: 'Zasoby wg oddziałów',
    async run() {
      const rows = await db.all(`SELECT COALESCE(b.name, '(bez oddziału)') AS branch, CAST(COUNT(a.id) AS INTEGER) AS count,
        CAST(SUM(CASE WHEN a.status = 'available' THEN 1 ELSE 0 END) AS INTEGER) AS available,
        CAST(SUM(CASE WHEN a.status = 'assigned' THEN 1 ELSE 0 END) AS INTEGER) AS assigned,
        CAST(SUM(CASE WHEN a.status = 'repair' THEN 1 ELSE 0 END) AS INTEGER) AS repair,
        COALESCE(SUM(a.purchase_price), 0) AS value
        FROM assets a LEFT JOIN branches b ON b.id = a.branch_id WHERE a.archived = 0 GROUP BY b.name ORDER BY count DESC`);
      return { columns: [{ key: 'branch', label: 'Oddział' }, { key: 'count', label: 'Ilość' }, { key: 'available', label: 'Dostępne' }, { key: 'assigned', label: 'Wydane' }, { key: 'repair', label: 'W serwisie' }, { key: 'value', label: 'Wartość', ...money, finance: true }], rows };
    },
  },
  'by-status': {
    title: 'Zasoby wg statusu',
    async run() {
      const rows = (await db.all('SELECT status, CAST(COUNT(*) AS INTEGER) AS count, COALESCE(SUM(purchase_price), 0) AS value FROM assets WHERE archived = 0 GROUP BY status ORDER BY count DESC'))
        .map((x) => ({ ...x, status: STATUS_LABELS[x.status] || x.status }));
      return { columns: [{ key: 'status', label: 'Status' }, { key: 'count', label: 'Ilość' }, { key: 'value', label: 'Wartość', ...money, finance: true }], rows };
    },
  },
  'by-employee': {
    title: 'Sprzęt na pracownikach',
    async run() {
      const rows = await db.all(`SELECT e.first_name || ' ' || e.last_name AS employee, e.department, b.name AS branch,
        CAST(COUNT(a.id) AS INTEGER) AS count, COALESCE(SUM(a.purchase_price), 0) AS value
        FROM employees e JOIN assets a ON a.employee_id = e.id LEFT JOIN branches b ON b.id = e.branch_id
        GROUP BY e.id, e.first_name, e.last_name, e.department, b.name ORDER BY count DESC, employee`);
      const tags = await db.all('SELECT employee_id, tag FROM assets WHERE employee_id IS NOT NULL ORDER BY tag');
      return { columns: [{ key: 'employee', label: 'Pracownik' }, { key: 'department', label: 'Dział' }, { key: 'branch', label: 'Oddział' }, { key: 'count', label: 'Ilość' }, { key: 'value', label: 'Wartość', ...money, finance: true }], rows, extra: tags.length };
    },
  },
  overdue: {
    title: 'Przeterminowane zwroty',
    async run() {
      const rows = await db.all(`SELECT a.tag, a.name, e.first_name || ' ' || e.last_name AS employee, e.department, s.issued_at, s.due_at
        FROM assignments s JOIN assets a ON a.id = s.asset_id LEFT JOIN employees e ON e.id = s.employee_id
        WHERE s.returned_at IS NULL AND s.due_at < ? ORDER BY s.due_at`, [today()]);
      rows.forEach((x) => { x.days = Math.round((Date.now() - new Date(x.due_at + 'T12:00:00')) / 86400000); });
      return { columns: [{ key: 'tag', label: 'Nr inw.' }, { key: 'name', label: 'Zasób' }, { key: 'employee', label: 'Pracownik' }, { key: 'department', label: 'Dział' }, { key: 'issued_at', label: 'Wydano', type: 'date' }, { key: 'due_at', label: 'Termin', type: 'date' }, { key: 'days', label: 'Dni po terminie' }], rows };
    },
  },
  warranty: {
    title: 'Gwarancje (kończące się i wygasłe)',
    params: [{ key: 'days', label: 'W ciągu dni', default: 90 }],
    async run(q) {
      const days = Math.min(Number(q.days) || 90, 3650);
      const rows = await db.all(`SELECT a.tag, a.name, a.manufacturer, a.model, a.serial, a.warranty_until, s.name AS supplier FROM assets a
        LEFT JOIN suppliers s ON s.id = a.supplier_id WHERE a.archived = 0 AND a.status NOT IN ('retired', 'disposed')
        AND a.warranty_until IS NOT NULL AND a.warranty_until <= ? ORDER BY a.warranty_until`, [addDays(null, days)]);
      rows.forEach((x) => { x.state = x.warranty_until < today() ? 'wygasła' : 'kończy się'; });
      return { columns: [{ key: 'tag', label: 'Nr inw.' }, { key: 'name', label: 'Zasób' }, { key: 'manufacturer', label: 'Producent' }, { key: 'serial', label: 'Nr seryjny' }, { key: 'supplier', label: 'Dostawca' }, { key: 'warranty_until', label: 'Gwarancja do', type: 'date' }, { key: 'state', label: 'Stan' }], rows };
    },
  },
  leases: {
    title: 'Umowy leasingowe', finance: true,
    async run() {
      const rows = await db.all(`SELECT a.tag, a.name, s.name AS lessor, a.lease_contract, a.lease_start, a.lease_end, a.lease_monthly
        FROM assets a LEFT JOIN suppliers s ON s.id = a.lessor_id WHERE a.archived = 0 AND a.ownership = 'leased' ORDER BY a.lease_end`);
      const t = today();
      rows.forEach((x) => {
        x.months_left = x.lease_end && x.lease_end > t ? Math.max(0, monthsBetween(t, x.lease_end)) : 0;
        x.remaining = (x.lease_monthly || 0) * x.months_left;
      });
      return { columns: [{ key: 'tag', label: 'Nr inw.' }, { key: 'name', label: 'Zasób' }, { key: 'lessor', label: 'Leasingodawca' }, { key: 'lease_contract', label: 'Umowa' }, { key: 'lease_start', label: 'Od', type: 'date' }, { key: 'lease_end', label: 'Do', type: 'date' }, { key: 'lease_monthly', label: 'Rata', ...money }, { key: 'months_left', label: 'Pozostało mies.' }, { key: 'remaining', label: 'Pozostało do zapłaty', ...money }], rows, totals: ['lease_monthly', 'remaining'] };
    },
  },
  depreciation: {
    title: 'Amortyzacja liniowa (szacunkowa)', finance: true,
    async run() {
      const assets = await db.all(`SELECT a.tag, a.name, c.name AS category, a.purchase_date, a.purchase_price, c.depreciation_months
        FROM assets a LEFT JOIN categories c ON c.id = a.category_id
        WHERE a.archived = 0 AND a.ownership = 'owned' AND a.purchase_price > 0 AND a.purchase_date IS NOT NULL AND a.status NOT IN ('disposed')
        ORDER BY a.purchase_date`);
      const t = today();
      const rows = assets.map((a) => {
        const months = a.depreciation_months || 36;
        const used = Math.min(months, Math.max(0, monthsBetween(a.purchase_date, t)));
        const monthly = a.purchase_price / months;
        const acc = monthly * used;
        return { ...a, depreciation_months: months, monthly, accumulated: acc, net: Math.max(0, a.purchase_price - acc) };
      });
      return { columns: [{ key: 'tag', label: 'Nr inw.' }, { key: 'name', label: 'Zasób' }, { key: 'category', label: 'Kategoria' }, { key: 'purchase_date', label: 'Data zakupu', type: 'date' }, { key: 'purchase_price', label: 'Wartość początkowa', ...money }, { key: 'depreciation_months', label: 'Okres (mies.)' }, { key: 'monthly', label: 'Odpis mies.', ...money }, { key: 'accumulated', label: 'Umorzenie', ...money }, { key: 'net', label: 'Wartość netto', ...money }], rows, totals: ['purchase_price', 'monthly', 'accumulated', 'net'] };
    },
  },
  'maintenance-costs': {
    title: 'Koszty serwisu wg miesięcy', finance: true,
    async run() {
      const rows = await db.all(`SELECT SUBSTR(COALESCE(closed_at, opened_at), 1, 7) AS month, CAST(COUNT(*) AS INTEGER) AS count, COALESCE(SUM(cost), 0) AS cost
        FROM maintenance GROUP BY SUBSTR(COALESCE(closed_at, opened_at), 1, 7) ORDER BY month DESC`);
      return { columns: [{ key: 'month', label: 'Miesiąc' }, { key: 'count', label: 'Zgłoszeń' }, { key: 'cost', label: 'Koszt', ...money }], rows, totals: ['count', 'cost'] };
    },
  },
  'low-stock': {
    title: 'Materiały poniżej stanu minimalnego',
    async run() {
      const rows = await db.all(`SELECT t.name, t.sku, t.quantity, t.min_quantity, t.unit, b.name AS branch, s.name AS supplier
        FROM consumables t LEFT JOIN branches b ON b.id = t.branch_id LEFT JOIN suppliers s ON s.id = t.supplier_id
        WHERE t.min_quantity IS NOT NULL AND t.quantity <= t.min_quantity ORDER BY t.name`);
      rows.forEach((x) => { x.to_order = Math.max(0, x.min_quantity * 2 - x.quantity); });
      return { columns: [{ key: 'name', label: 'Materiał' }, { key: 'sku', label: 'Kod' }, { key: 'quantity', label: 'Stan' }, { key: 'min_quantity', label: 'Minimum' }, { key: 'to_order', label: 'Sugerowane zamówienie' }, { key: 'unit', label: 'J.m.' }, { key: 'branch', label: 'Oddział' }, { key: 'supplier', label: 'Dostawca' }], rows };
    },
  },
  licenses: {
    title: 'Licencje — wykorzystanie i ważność',
    async run() {
      const rows = await db.all(`SELECT l.name, s.name AS supplier, l.seats,
        COALESCE(NULLIF((SELECT CAST(COUNT(*) AS INTEGER) FROM license_assignments la WHERE la.license_id = l.id), 0), l.seats_used) AS seats_used, l.valid_until, l.cost, l.billing
        FROM licenses l LEFT JOIN suppliers s ON s.id = l.supplier_id ORDER BY l.valid_until`);
      rows.forEach((x) => { x.free = x.seats != null ? x.seats - (x.seats_used || 0) : null; x.state = !x.valid_until ? 'bezterminowa' : x.valid_until < today() ? 'wygasła' : 'aktywna'; });
      return { columns: [{ key: 'name', label: 'Licencja' }, { key: 'supplier', label: 'Dostawca' }, { key: 'seats', label: 'Stanowiska' }, { key: 'seats_used', label: 'Wykorzystane' }, { key: 'free', label: 'Wolne' }, { key: 'valid_until', label: 'Ważna do', type: 'date' }, { key: 'state', label: 'Stan' }, { key: 'cost', label: 'Koszt', ...money, finance: true }], rows };
    },
  },
  'not-audited': {
    title: 'Zasoby nieinwentaryzowane',
    params: [{ key: 'days', label: 'Brak spisu od dni', default: 365 }],
    async run(q) {
      const days = Number(q.days) || 365;
      const rows = await db.all(`SELECT a.tag, a.name, b.name AS branch, l.name AS location, a.last_audit_at FROM assets a
        LEFT JOIN branches b ON b.id = a.branch_id LEFT JOIN locations l ON l.id = a.location_id
        WHERE a.archived = 0 AND a.status NOT IN ('retired', 'disposed', 'lost') AND (a.last_audit_at IS NULL OR a.last_audit_at < ?)
        ORDER BY a.last_audit_at, a.tag`, [addDays(null, -days)]);
      rows.forEach((x) => { x.last_audit_at = x.last_audit_at ? x.last_audit_at.slice(0, 10) : 'nigdy'; });
      return { columns: [{ key: 'tag', label: 'Nr inw.' }, { key: 'name', label: 'Zasób' }, { key: 'branch', label: 'Oddział' }, { key: 'location', label: 'Lokalizacja' }, { key: 'last_audit_at', label: 'Ostatni spis' }], rows };
    },
  },
  age: {
    title: 'Wiek sprzętu',
    params: [{ key: 'years', label: 'Starszy niż (lat)', default: 4 }],
    async run(q) {
      const years = Number(q.years) || 4;
      const rows = await db.all(`SELECT a.tag, a.name, c.name AS category, a.purchase_date, e.first_name || ' ' || e.last_name AS employee, b.name AS branch
        FROM assets a LEFT JOIN categories c ON c.id = a.category_id LEFT JOIN employees e ON e.id = a.employee_id LEFT JOIN branches b ON b.id = a.branch_id
        WHERE a.archived = 0 AND a.status NOT IN ('retired', 'disposed') AND a.purchase_date <= ? ORDER BY a.purchase_date`, [addDays(null, -365 * years)]);
      rows.forEach((x) => { x.age = (monthsBetween(x.purchase_date, today()) / 12).toFixed(1); });
      return { columns: [{ key: 'tag', label: 'Nr inw.' }, { key: 'name', label: 'Zasób' }, { key: 'category', label: 'Kategoria' }, { key: 'purchase_date', label: 'Data zakupu', type: 'date' }, { key: 'age', label: 'Wiek (lata)' }, { key: 'employee', label: 'Pracownik' }, { key: 'branch', label: 'Oddział' }], rows };
    },
  },
};

r.get('/', requirePerm('reports.view'), (req, res) => {
  const fin = can(req.user, 'finance.view');
  res.json(Object.entries(REPORTS).filter(([, d]) => fin || !d.finance).map(([id, d]) => ({ id, title: d.title, params: d.params || [] })));
});

r.get('/:id', requirePerm('reports.view'), async (req, res) => {
  const def = REPORTS[req.params.id];
  if (!def) throw new HttpError(404, 'Nie ma takiego raportu');
  const fin = can(req.user, 'finance.view');
  if (def.finance && !fin) throw new HttpError(403, 'Brak dostępu do danych finansowych');
  const out = await def.run(req.query);
  out.columns = out.columns.filter((c) => fin || !c.finance);
  if (req.query.format === 'csv') {
    const rows = out.rows.map((x) => Object.fromEntries(out.columns.map((c) => [c.key, c.type === 'money' && x[c.key] != null ? Number(x[c.key]).toFixed(2).replace('.', ',') : x[c.key]])));
    return sendCsv(res, `raport-${req.params.id}-${today()}.csv`, out.columns, rows);
  }
  res.json({ id: req.params.id, title: def.title, ...out });
});

module.exports = r;
