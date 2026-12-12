'use strict';
const express = require('express');
const QRCode = require('qrcode');
const { db } = require('../db');
const { requirePerm, can } = require('../auth');
const {
  HttpError, uuid, now, today, addDays, pick, insertSql, updateSql, logActivity, getSettings, setSetting,
  sendCsv, parseCsv, esc, inList, likeParam, ids,
} = require('../util');

const r = express.Router();

const STATUSES = ['available', 'assigned', 'reserved', 'repair', 'transit', 'lost', 'retired', 'disposed'];
const MANUAL_STATUSES = ['available', 'reserved', 'repair', 'lost', 'retired', 'disposed'];
const LOCKED_STATUSES = ['assigned', 'transit'];
const CONDITIONS = ['new', 'good', 'fair', 'damaged', 'broken'];
const OWNERSHIP = ['owned', 'leased', 'rented', 'private'];
const STATUS_LABELS = {
  available: 'Dostępny', assigned: 'Wydany', reserved: 'Zarezerwowany', repair: 'W serwisie', transit: 'W transporcie',
  lost: 'Zaginiony', retired: 'Wycofany', disposed: 'Zutylizowany / sprzedany',
};

const FIELDS = {
  name: { type: 'string', required: true, label: 'Nazwa' },
  tag: { type: 'string', max: 64 },
  category_id: 'string',
  manufacturer: 'string',
  model: 'string',
  serial: 'string',
  status: { type: 'enum', values: MANUAL_STATUSES, label: 'Status' },
  condition_state: { type: 'enum', values: CONDITIONS, label: 'Stan' },
  branch_id: 'string',
  location_id: 'string',
  supplier_id: 'string',
  purchase_date: 'date',
  purchase_price: 'number',
  invoice_no: 'string',
  warranty_until: 'date',
  ownership: { type: 'enum', values: OWNERSHIP, label: 'Własność' },
  lessor_id: 'string',
  lease_start: 'date',
  lease_end: 'date',
  lease_monthly: 'number',
  lease_contract: 'string',
  custom: 'json',
  notes: 'string',
};
const FINANCE_FIELDS = ['supplier_id', 'purchase_date', 'purchase_price', 'invoice_no', 'warranty_until', 'ownership', 'lessor_id', 'lease_start', 'lease_end', 'lease_monthly', 'lease_contract'];

const FROM = `FROM assets a
  LEFT JOIN categories c ON c.id = a.category_id
  LEFT JOIN branches b ON b.id = a.branch_id
  LEFT JOIN locations l ON l.id = a.location_id
  LEFT JOIN employees e ON e.id = a.employee_id
  LEFT JOIN suppliers s ON s.id = a.supplier_id
  LEFT JOIN suppliers ls ON ls.id = a.lessor_id`;
const COLS = `a.*, c.name AS category_name, c.color AS category_color, c.icon AS category_icon, c.fields AS category_fields,
  b.name AS branch_name, l.name AS location_name, e.first_name || ' ' || e.last_name AS employee_name, e.department AS employee_department,
  s.name AS supplier_name, ls.name AS lessor_name`;

const SORTS = {
  tag: 'a.tag', name: 'LOWER(a.name)', category: 'LOWER(c.name)', status: 'a.status', branch: 'LOWER(b.name)',
  location: 'LOWER(l.name)', employee: 'LOWER(e.last_name)', manufacturer: 'LOWER(a.manufacturer)', serial: 'a.serial',
  purchase_date: 'a.purchase_date', purchase_price: 'a.purchase_price', warranty_until: 'a.warranty_until',
  lease_end: 'a.lease_end', updated_at: 'a.updated_at', created_at: 'a.created_at', condition: 'a.condition_state',
};

function buildWhere(q) {
  const where = [];
  const p = [];
  if (q.archived === '1') where.push('a.archived = 1');
  else if (q.archived !== 'all') where.push('a.archived = 0');
  if (q.q) {
    const cols = ['a.tag', 'a.name', 'a.serial', 'a.model', 'a.manufacturer', 'a.notes', 'a.invoice_no', "e.first_name || ' ' || e.last_name", 'c.name'];
    where.push('(' + cols.map((c) => `LOWER(${c}) LIKE ?`).join(' OR ') + ')');
    cols.forEach(() => p.push(likeParam(q.q)));
  }
  for (const f of ['category_id', 'branch_id', 'location_id', 'employee_id', 'supplier_id', 'lessor_id', 'ownership', 'condition_state']) {
    if (q[f]) {
      if (q[f] === 'none') where.push(`a.${f} IS NULL`);
      else where.push(inList(`a.${f}`, ids(q[f]), p));
    }
  }
  if (q.status) where.push(inList('a.status', ids(q.status), p));
  if (q.warranty === 'expired') { where.push('a.warranty_until < ?'); p.push(today()); }
  else if (q.warranty && /^\d+$/.test(q.warranty)) { where.push('a.warranty_until >= ? AND a.warranty_until <= ?'); p.push(today(), addDays(null, +q.warranty)); }
  if (q.lease_ending && /^\d+$/.test(q.lease_ending)) { where.push('a.lease_end >= ? AND a.lease_end <= ?'); p.push(today(), addDays(null, +q.lease_ending)); }
  if (q.ids) where.push(inList('a.id', ids(q.ids), p));
  return { sql: where.length ? 'WHERE ' + where.join(' AND ') : '', p };
}

function orderBy(q) {
  const col = SORTS[q.sort] || 'a.updated_at';
  const dir = q.dir === 'asc' ? 'ASC' : q.dir === 'desc' ? 'DESC' : (SORTS[q.sort] ? 'ASC' : 'DESC');
  return `ORDER BY ${col} ${dir}, a.tag ASC`;
}

async function getAsset(id, t = db) {
  const a = await t.get(`SELECT ${COLS} ${FROM} WHERE a.id = ?`, [id]);
  if (!a) throw new HttpError(404, 'Nie znaleziono zasobu');
  return a;
}

async function nextTag(t, prefix) {
  prefix = String(prefix || 'INV').toUpperCase().replace(/[^A-Z0-9_-]/g, '') || 'INV';
  const key = 'seq:' + prefix;
  const row = await t.get('SELECT value FROM settings WHERE key = ?', [key]);
  let n = row ? Number(row.value) : 0;
  let tag;
  do {
    n++;
    tag = `${prefix}-${String(n).padStart(5, '0')}`;
  } while (await t.get('SELECT id FROM assets WHERE tag = ?', [tag]));
  await setSetting(key, n, t);
  return tag;
}
async function prefixFor(t, categoryId) {
  const cat = categoryId ? await t.get('SELECT prefix FROM categories WHERE id = ?', [categoryId]) : null;
  if (cat?.prefix) return cat.prefix;
  const s = await t.get("SELECT value FROM settings WHERE key = 'tag_prefix'");
  return s?.value || 'INV';
}

function stripFinance(req, data) {
  if (can(req.user, 'finance.view') || can(req.user, 'assets.write')) return data;
  for (const f of FINANCE_FIELDS) delete data[f];
  return data;
}
function hideFinance(req, row) {
  if (can(req.user, 'finance.view')) return row;
  for (const f of ['purchase_price', 'lease_monthly', 'invoice_no', 'lease_contract']) delete row[f];
  return row;
}

// ---------- Lista ----------
r.get('/', async (req, res) => {
  const { sql, p } = buildWhere(req.query);
  const pageSize = Math.min(Math.max(Number(req.query.page_size) || 50, 1), 1000);
  const page = Math.max(Number(req.query.page) || 1, 1);
  const total = (await db.get(`SELECT CAST(COUNT(*) AS INTEGER) AS n ${FROM} ${sql}`, p)).n;
  const value = can(req.user, 'finance.view')
    ? (await db.get(`SELECT COALESCE(SUM(a.purchase_price), 0) AS v ${FROM} ${sql}`, p)).v : null;
  const rows = await db.all(`SELECT ${COLS} ${FROM} ${sql} ${orderBy(req.query)} LIMIT ? OFFSET ?`, [...p, pageSize, (page - 1) * pageSize]);
  res.json({ rows: rows.map((x) => hideFinance(req, x)), total, page, page_size: pageSize, value });
});

// ---------- Eksport CSV ----------
const CSV_COLUMNS = [
  { key: 'tag', label: 'Nr inwentarzowy' }, { key: 'name', label: 'Nazwa' }, { key: 'category_name', label: 'Kategoria' },
  { key: 'manufacturer', label: 'Producent' }, { key: 'model', label: 'Model' }, { key: 'serial', label: 'Nr seryjny' },
  { key: 'status', label: 'Status', value: (r) => STATUS_LABELS[r.status] || r.status }, { key: 'condition_state', label: 'Stan' },
  { key: 'branch_name', label: 'Oddział' }, { key: 'location_name', label: 'Lokalizacja' }, { key: 'employee_name', label: 'Pracownik' },
  { key: 'supplier_name', label: 'Dostawca' }, { key: 'purchase_date', label: 'Data zakupu' }, { key: 'purchase_price', label: 'Cena zakupu' },
  { key: 'invoice_no', label: 'Nr faktury' }, { key: 'warranty_until', label: 'Gwarancja do' }, { key: 'ownership', label: 'Własność' },
  { key: 'lessor_name', label: 'Leasingodawca' }, { key: 'lease_start', label: 'Leasing od' }, { key: 'lease_end', label: 'Leasing do' },
  { key: 'lease_monthly', label: 'Rata miesięczna' }, { key: 'notes', label: 'Uwagi' },
];
r.get('/export.csv', async (req, res) => {
  const { sql, p } = buildWhere(req.query);
  const rows = await db.all(`SELECT ${COLS} ${FROM} ${sql} ${orderBy(req.query)}`, p);
  const cols = can(req.user, 'finance.view') ? CSV_COLUMNS : CSV_COLUMNS.filter((c) => !['purchase_price', 'lease_monthly', 'invoice_no'].includes(c.key));
  sendCsv(res, `zasoby-${today()}.csv`, cols, rows);
});

// ---------- Import CSV ----------
r.post('/import', requirePerm('import'), async (req, res) => {
  const rows = parseCsv(req.body?.csv);
  if (!rows.length) throw new HttpError(400, 'Plik CSV jest pusty');
  if (rows.length > 5000) throw new HttpError(400, 'Maksymalnie 5000 wierszy na raz');
  const dry = !!req.body?.dry_run;
  const createMissing = req.body?.create_missing !== false;
  const byLabel = Object.fromEntries(CSV_COLUMNS.map((c) => [c.label.toLowerCase(), c.key]));
  const get = (row, key) => {
    for (const [h, v] of Object.entries(row)) if ((byLabel[h.toLowerCase()] || h.toLowerCase()) === key) return v;
    return undefined;
  };
  const statusByLabel = Object.fromEntries(Object.entries(STATUS_LABELS).map(([k, v]) => [v.toLowerCase(), k]));
  const result = { created: 0, updated: 0, errors: [], dry_run: dry };

  await db.tx(async (t) => {
    const cache = {};
    async function ref(table, name, extra = {}) {
      if (!name) return null;
      const k = table + ':' + name.toLowerCase();
      if (k in cache) return cache[k];
      let row = await t.get(`SELECT id FROM ${table} WHERE LOWER(name) = ?`, [name.toLowerCase()]);
      if (!row && createMissing) {
        row = { id: uuid() };
        await t.run(...insertSql(table, { id: row.id, name, created_at: now(), ...extra }));
      }
      return (cache[k] = row ? row.id : null);
    }
    for (let i = 0; i < rows.length; i++) {
      const row = rows[i];
      try {
        const name = get(row, 'name');
        if (!name) throw new Error('brak nazwy');
        const data = {
          name,
          manufacturer: get(row, 'manufacturer') || null,
          model: get(row, 'model') || null,
          serial: get(row, 'serial') || null,
          category_id: await ref('categories', get(row, 'category_name')),
          branch_id: await ref('branches', get(row, 'branch_name')),
          supplier_id: await ref('suppliers', get(row, 'supplier_name')),
          lessor_id: await ref('suppliers', get(row, 'lessor_name'), { kind: 'lessor' }),
          invoice_no: get(row, 'invoice_no') || null,
          notes: get(row, 'notes') || null,
        };
        const loc = get(row, 'location_name');
        if (loc && data.branch_id) {
          let l = await t.get('SELECT id FROM locations WHERE LOWER(name) = ? AND branch_id = ?', [loc.toLowerCase(), data.branch_id]);
          if (!l && createMissing) { l = { id: uuid() }; await t.run(...insertSql('locations', { id: l.id, name: loc, branch_id: data.branch_id, created_at: now() })); }
          data.location_id = l?.id || null;
        }
        const st = (get(row, 'status') || '').toLowerCase();
        if (st) {
          const s = statusByLabel[st] || st;
          if (MANUAL_STATUSES.includes(s)) data.status = s;
        }
        const cond = get(row, 'condition_state');
        if (cond && CONDITIONS.includes(cond)) data.condition_state = cond;
        const own = get(row, 'ownership');
        if (own && OWNERSHIP.includes(own)) data.ownership = own;
        const num = (v) => (v ? Number(String(v).replace(/\s/g, '').replace(',', '.')) : null);
        const date = (v) => (v && /^\d{4}-\d{2}-\d{2}/.test(v) ? v.slice(0, 10) : null);
        Object.assign(data, {
          purchase_price: num(get(row, 'purchase_price')), lease_monthly: num(get(row, 'lease_monthly')),
          purchase_date: date(get(row, 'purchase_date')), warranty_until: date(get(row, 'warranty_until')),
          lease_start: date(get(row, 'lease_start')), lease_end: date(get(row, 'lease_end')),
        });
        for (const k of Object.keys(data)) if (data[k] === null || Number.isNaN(data[k])) delete data[k];
        const tag = get(row, 'tag');
        const existing = tag ? await t.get('SELECT id FROM assets WHERE tag = ?', [tag]) : null;
        if (existing) {
          data.updated_at = now();
          await t.run(...updateSql('assets', data, existing.id));
          result.updated++;
        } else {
          data.id = uuid();
          data.tag = tag || (await nextTag(t, await prefixFor(t, data.category_id)));
          data.created_at = data.updated_at = now();
          await t.run(...insertSql('assets', data));
          result.created++;
        }
      } catch (e) {
        result.errors.push({ row: i + 2, error: e.message });
      }
    }
    if (dry) throw Object.assign(new Error('dry-run'), { dryRun: true });
    await logActivity(req, 'import', 'assets', null, `Import CSV: ${result.created} nowych, ${result.updated} zaktualizowanych`, t);
  }).catch((e) => { if (!e.dryRun) throw e; });
  res.json(result);
});

// ---------- Wyszukiwanie po kodzie (skaner) ----------
function normalizeCode(code) {
  let c = String(code || '').trim();
  const m = c.match(/\/a\/([^/?#\s]+)/);
  if (m) c = decodeURIComponent(m[1]);
  return c;
}
async function findByCode(code, t = db) {
  const c = normalizeCode(code);
  if (!c) return null;
  const row = await t.get('SELECT id FROM assets WHERE LOWER(tag) = ? OR id = ?', [c.toLowerCase(), c])
    || await t.get('SELECT id FROM assets WHERE LOWER(serial) = ?', [c.toLowerCase()]);
  return row ? getAsset(row.id, t) : null;
}
r.get('/lookup', async (req, res) => {
  const a = await findByCode(req.query.code);
  if (!a) throw new HttpError(404, `Nie znaleziono zasobu o kodzie „${normalizeCode(req.query.code)}”`);
  res.json(hideFinance(req, a));
});

// ---------- Etykiety z kodami QR ----------
async function qrText(asset, settings) {
  const base = settings.app_url || '';
  return base ? `${base.replace(/\/+$/, '')}/a/${encodeURIComponent(asset.tag)}` : asset.tag;
}
r.get('/labels', async (req, res) => {
  const list = ids(req.query.ids);
  if (!list.length) throw new HttpError(400, 'Nie wybrano zasobów');
  const p = [];
  const rows = await db.all(`SELECT ${COLS} ${FROM} WHERE ${inList('a.id', list, p)} ORDER BY a.tag`, p);
  const settings = await getSettings();
  const size = ['small', 'medium', 'large'].includes(req.query.size) ? req.query.size : settings.label_size;
  const labels = await Promise.all(rows.map(async (a) => {
    const svg = await QRCode.toString(await qrText(a, settings), { type: 'svg', margin: 0, errorCorrectionLevel: 'M' });
    return `<div class="label"><div class="qr">${svg}</div><div class="txt">
      <div class="co">${esc(settings.company_name)}</div><div class="tag">${esc(a.tag)}</div>
      <div class="nm">${esc(a.name)}</div>${a.serial ? `<div class="sn">SN: ${esc(a.serial)}</div>` : ''}</div></div>`;
  }));
  const dims = { small: ['48mm', '25mm'], medium: ['63mm', '34mm'], large: ['90mm', '50mm'] }[size];
  res.type('html').send(`<!DOCTYPE html><html lang="pl"><head><meta charset="utf-8"><title>Etykiety (${rows.length})</title>
<style>
  @page { size: A4; margin: 8mm; }
  body { font-family: Arial, sans-serif; margin: 0; }
  .bar { padding: 10px; background: #f1f5f9; display: flex; gap: 10px; align-items: center; font-size: 14px; }
  .sheet { display: flex; flex-wrap: wrap; gap: 3mm; padding: 4mm; }
  .label { width: ${dims[0]}; height: ${dims[1]}; border: 1px dashed #bbb; box-sizing: border-box; padding: 2mm; display: flex; gap: 2mm; overflow: hidden; page-break-inside: avoid; }
  .qr { height: 100%; aspect-ratio: 1; flex-shrink: 0; } .qr svg { width: 100%; height: 100%; }
  .txt { min-width: 0; display: flex; flex-direction: column; justify-content: center; }
  .co { font-size: 7pt; color: #555; text-transform: uppercase; }
  .tag { font-size: ${size === 'small' ? '9pt' : '12pt'}; font-weight: bold; font-family: monospace; }
  .nm { font-size: 8pt; overflow: hidden; text-overflow: ellipsis; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; }
  .sn { font-size: 7pt; color: #333; font-family: monospace; }
  @media print { .bar { display: none; } .label { border-color: #eee; } }
</style></head><body>
<div class="bar"><script src="/js/print.js"></script><button data-print>🖨 Drukuj</button> Rozmiar:
  ${['small', 'medium', 'large'].map((s) => `<a href="?ids=${esc(list.join(','))}&size=${s}">${{ small: 'mały', medium: 'średni', large: 'duży' }[s]}</a>`).join(' · ')}
  <span style="margin-left:auto">${rows.length} etykiet</span></div>
<div class="sheet">${labels.join('')}</div></body></html>`);
});

// ---------- Akcje zbiorcze ----------
r.post('/bulk', requirePerm('assets.write'), async (req, res) => {
  const list = ids(req.body?.ids);
  const { action, value } = req.body || {};
  if (!list.length) throw new HttpError(400, 'Nie wybrano zasobów');
  let changed = 0;
  await db.tx(async (t) => {
    const p = [];
    const assets = await t.all(`SELECT id, tag, status FROM assets WHERE ${inList('id', list, p)}`, p);
    for (const a of assets) {
      let data = null;
      switch (action) {
        case 'status':
          if (!MANUAL_STATUSES.includes(value)) throw new HttpError(400, 'Nieprawidłowy status');
          if (LOCKED_STATUSES.includes(a.status)) continue;
          data = { status: value };
          break;
        case 'move':
          data = { branch_id: value?.branch_id || null, location_id: value?.location_id || null };
          break;
        case 'category':
          data = { category_id: value || null };
          break;
        case 'archive':
          if (LOCKED_STATUSES.includes(a.status)) continue;
          data = { archived: 1 };
          break;
        case 'unarchive':
          data = { archived: 0 };
          break;
        case 'delete':
          if (!can(req.user, 'assets.delete')) throw new HttpError(403, 'Brak uprawnień do usuwania');
          await t.run('DELETE FROM assets WHERE id = ?', [a.id]);
          await logActivity(req, 'delete', 'assets', a.id, `Usunięto ${a.tag}`, t);
          changed++;
          continue;
        default:
          throw new HttpError(400, 'Nieznana akcja');
      }
      data.updated_at = now();
      await t.run(...updateSql('assets', data, a.id));
      await logActivity(req, 'update', 'assets', a.id, `Akcja zbiorcza (${action}) — ${a.tag}`, t);
      changed++;
    }
  });
  res.json({ changed });
});

// ---------- Szczegóły ----------
r.get('/:id', async (req, res) => {
  const a = hideFinance(req, await getAsset(req.params.id));
  const [assignments, maintenance, transfers, activity, attachments, audits] = await Promise.all([
    db.all(`SELECT s.id, s.asset_id, s.employee_id, s.issued_at, s.due_at, s.returned_at, s.condition_out, s.condition_in, s.notes_out, s.notes_in, s.issued_by, s.returned_by,
      CASE WHEN s.signature_out IS NULL THEN 0 ELSE 1 END AS signed_out, CASE WHEN s.signature_in IS NULL THEN 0 ELSE 1 END AS signed_in,
      e.first_name || ' ' || e.last_name AS employee_name FROM assignments s
      LEFT JOIN employees e ON e.id = s.employee_id WHERE s.asset_id = ? ORDER BY s.issued_at DESC, s.created_at DESC`, [a.id]),
    db.all(`SELECT m.*, s.name AS supplier_name FROM maintenance m LEFT JOIN suppliers s ON s.id = m.supplier_id
      WHERE m.asset_id = ? ORDER BY m.opened_at DESC`, [a.id]),
    db.all(`SELECT t.*, fb.name AS from_branch_name, tb.name AS to_branch_name FROM transfers t
      LEFT JOIN branches fb ON fb.id = t.from_branch_id LEFT JOIN branches tb ON tb.id = t.to_branch_id
      WHERE t.asset_id = ? ORDER BY t.sent_at DESC`, [a.id]),
    db.all('SELECT * FROM activity WHERE entity = ? AND entity_id = ? ORDER BY at DESC LIMIT 100', ['assets', a.id]),
    db.all('SELECT * FROM attachments WHERE entity = ? AND entity_id = ? ORDER BY created_at DESC', ['assets', a.id]),
    db.all(`SELECT i.found, i.expected, i.scanned_at, au.id AS audit_id, au.name AS audit_name, au.status AS audit_status
      FROM audit_items i JOIN audits au ON au.id = i.audit_id WHERE i.asset_id = ? ORDER BY au.created_at DESC`, [a.id]),
  ]);
  res.json({ asset: a, assignments, maintenance: can(req.user, 'finance.view') ? maintenance : maintenance.map(({ cost, ...m }) => m), transfers, activity, attachments, audits });
});

r.get('/:id/qr.svg', async (req, res) => {
  const a = await getAsset(req.params.id);
  const svg = await QRCode.toString(await qrText(a, await getSettings()), { type: 'svg', margin: 1 });
  res.type('image/svg+xml').send(svg);
});

// ---------- Tworzenie / edycja ----------
r.post('/', requirePerm('assets.write'), async (req, res) => {
  const count = Math.min(Math.max(Number(req.body?.copies) || 1, 1), 200);
  const created = await db.tx(async (t) => {
    const out = [];
    for (let i = 0; i < count; i++) {
      const data = stripFinance(req, pick(req.body, FIELDS));
      if (count > 1) { data.tag = null; if (i > 0) data.serial = null; }
      data.id = uuid();
      data.tag = data.tag || (await nextTag(t, await prefixFor(t, data.category_id)));
      data.status = data.status || 'available';
      data.ownership = data.ownership || 'owned';
      data.created_at = data.updated_at = now();
      await t.run(...insertSql('assets', data));
      await logActivity(req, 'create', 'assets', data.id, `Dodano ${data.tag} — ${data.name}`, t);
      out.push(data.id);
    }
    return out;
  });
  res.status(201).json(count === 1 ? await getAsset(created[0]) : { ids: created });
});

r.put('/:id', requirePerm('assets.write', 'finance.write'), async (req, res) => {
  const before = await getAsset(req.params.id);
  let data = pick(req.body, FIELDS, { partial: true });
  if (!can(req.user, 'assets.write')) data = Object.fromEntries(Object.entries(data).filter(([k]) => FINANCE_FIELDS.includes(k)));
  if ('archived' in (req.body || {}) && can(req.user, 'assets.write')) data.archived = req.body.archived ? 1 : 0;
  if (data.status && LOCKED_STATUSES.includes(before.status) && data.status !== before.status) {
    throw new HttpError(409, before.status === 'assigned' ? 'Zasób jest wydany — najpierw przyjmij zwrot' : 'Zasób jest w transporcie — najpierw zakończ transfer');
  }
  if (data.tag === null) delete data.tag;
  data.updated_at = now();
  await db.run(...updateSql('assets', data, before.id));
  const changes = Object.keys(data).filter((k) => k !== 'updated_at' && String(data[k] ?? '') !== String(before[k] ?? ''));
  if (changes.length) await logActivity(req, 'update', 'assets', before.id, `Zmieniono ${before.tag}: ${changes.join(', ')}`);
  res.json(await getAsset(before.id));
});

r.post('/:id/duplicate', requirePerm('assets.write'), async (req, res) => {
  const src = await getAsset(req.params.id);
  const id = await db.tx(async (t) => {
    const data = {};
    for (const k of Object.keys(FIELDS)) data[k] = src[k];
    Object.assign(data, {
      id: uuid(), tag: await nextTag(t, await prefixFor(t, src.category_id)), serial: null, status: 'available',
      name: src.name, created_at: now(), updated_at: now(),
    });
    await t.run(...insertSql('assets', data));
    await logActivity(req, 'create', 'assets', data.id, `Skopiowano z ${src.tag} jako ${data.tag}`, t);
    return data.id;
  });
  res.status(201).json(await getAsset(id));
});

r.delete('/:id', requirePerm('assets.delete'), async (req, res) => {
  const a = await getAsset(req.params.id);
  await db.run('DELETE FROM assets WHERE id = ?', [a.id]);
  await logActivity(req, 'delete', 'assets', a.id, `Usunięto ${a.tag} — ${a.name}`);
  res.json({ ok: true });
});

module.exports = r;
module.exports.getAsset = getAsset;
module.exports.findByCode = findByCode;
module.exports.STATUS_LABELS = STATUS_LABELS;
module.exports.COLS = COLS;
module.exports.FROM = FROM;
