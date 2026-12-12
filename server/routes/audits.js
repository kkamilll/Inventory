'use strict';
// Inwentaryzacja (spis z natury): lista oczekiwanych zasobów, skanowanie kodów, rozliczenie różnic.
const express = require('express');
const { db } = require('../db');
const { requirePerm } = require('../auth');
const { HttpError, uuid, now, today, pick, insertSql, updateSql, logActivity, sendCsv, getSettings, esc } = require('../util');
const { findByCode } = require('./assets');

const r = express.Router();

const SELECT = `SELECT au.*, b.name AS branch_name, l.name AS location_name, c.name AS category_name,
  (SELECT CAST(COUNT(*) AS INTEGER) FROM audit_items i WHERE i.audit_id = au.id AND i.expected = 1) AS expected_count,
  (SELECT CAST(COUNT(*) AS INTEGER) FROM audit_items i WHERE i.audit_id = au.id AND i.expected = 1 AND i.found = 1) AS found_count,
  (SELECT CAST(COUNT(*) AS INTEGER) FROM audit_items i WHERE i.audit_id = au.id AND i.expected = 0) AS unexpected_count
  FROM audits au LEFT JOIN branches b ON b.id = au.branch_id LEFT JOIN locations l ON l.id = au.location_id LEFT JOIN categories c ON c.id = au.category_id`;

const ITEMS = `SELECT i.*, a.tag, a.name AS asset_name, a.serial, a.status AS asset_status, a.branch_id AS asset_branch_id,
  b.name AS asset_branch_name, l.name AS asset_location_name, e.first_name || ' ' || e.last_name AS employee_name
  FROM audit_items i LEFT JOIN assets a ON a.id = i.asset_id
  LEFT JOIN branches b ON b.id = a.branch_id LEFT JOIN locations l ON l.id = a.location_id LEFT JOIN employees e ON e.id = a.employee_id`;

async function getAudit(id, t = db) {
  const a = await t.get(`${SELECT} WHERE au.id = ?`, [id]);
  if (!a) throw new HttpError(404, 'Nie znaleziono inwentaryzacji');
  return a;
}
function ensureOpen(a) {
  if (a.status !== 'open') throw new HttpError(409, 'Inwentaryzacja jest zamknięta');
}

r.get('/', async (req, res) => {
  const st = req.query.status;
  res.json(await db.all(`${SELECT} ${st && st !== 'all' ? 'WHERE au.status = ?' : ''} ORDER BY au.created_at DESC`, st && st !== 'all' ? [st] : []));
});

r.post('/', requirePerm('audits.manage'), async (req, res) => {
  const data = pick(req.body, {
    name: { type: 'string', required: true, label: 'Nazwa' }, branch_id: 'string', location_id: 'string', category_id: 'string', notes: 'string',
  });
  const includeAssigned = req.body?.include_assigned !== false;
  Object.assign(data, { id: uuid(), status: 'open', created_by: req.user.name, created_at: now() });
  await db.tx(async (t) => {
    await t.run(...insertSql('audits', data));
    const w = ["a.archived = 0", "a.status NOT IN ('retired', 'disposed', 'lost')"];
    const p = [];
    if (data.branch_id) { w.push('a.branch_id = ?'); p.push(data.branch_id); }
    if (data.location_id) { w.push('a.location_id = ?'); p.push(data.location_id); }
    if (data.category_id) { w.push('a.category_id = ?'); p.push(data.category_id); }
    if (!includeAssigned) w.push("a.status <> 'assigned'");
    const assets = await t.all(`SELECT a.id FROM assets a WHERE ${w.join(' AND ')}`, p);
    for (const a of assets) {
      await t.run('INSERT INTO audit_items (id, audit_id, asset_id, expected, found) VALUES (?, ?, ?, 1, 0)', [uuid(), data.id, a.id]);
    }
    await logActivity(req, 'create', 'audits', data.id, `Rozpoczęto inwentaryzację „${data.name}” (${assets.length} pozycji)`, t);
  });
  res.status(201).json(await getAudit(data.id));
});

r.get('/:id', async (req, res) => {
  const audit = await getAudit(req.params.id);
  const items = await db.all(`${ITEMS} WHERE i.audit_id = ? ORDER BY i.found ASC, a.tag ASC`, [audit.id]);
  res.json({ audit, items });
});

r.get('/:id/export.csv', async (req, res) => {
  const audit = await getAudit(req.params.id);
  const items = await db.all(`${ITEMS} WHERE i.audit_id = ? ORDER BY a.tag`, [audit.id]);
  const result = (i) => (i.expected && i.found ? 'Znaleziono' : i.expected ? 'BRAK' : i.asset_id ? 'Nadwyżka (spoza zakresu)' : 'Nieznany kod');
  sendCsv(res, `inwentaryzacja-${today()}.csv`, [
    { key: 'tag', label: 'Nr inw.', value: (i) => i.tag || i.scanned_code }, { key: 'asset_name', label: 'Nazwa' }, { key: 'serial', label: 'Nr seryjny' },
    { key: 'asset_branch_name', label: 'Oddział (ewidencja)' }, { key: 'asset_location_name', label: 'Lokalizacja (ewidencja)' },
    { key: 'employee_name', label: 'Pracownik' }, { key: 'result', label: 'Wynik', value: result }, { key: 'scanned_at', label: 'Zeskanowano' },
    { key: 'scanned_by', label: 'Kto' }, { key: 'condition_state', label: 'Stan' }, { key: 'note', label: 'Uwagi' },
  ], items);
});

// Arkusz spisowy do druku
r.get('/:id/sheet', async (req, res) => {
  const audit = await getAudit(req.params.id);
  const items = await db.all(`${ITEMS} WHERE i.audit_id = ? ORDER BY l.name, a.tag`, [audit.id]);
  const s = await getSettings();
  res.type('html').send(`<!DOCTYPE html><html lang="pl"><head><meta charset="utf-8"><title>Arkusz spisowy</title>
<style>body{font-family:Arial,sans-serif;font-size:10pt;margin:10mm}table{width:100%;border-collapse:collapse}th,td{border:1px solid #999;padding:4px 6px;text-align:left}
th{background:#eee}h1{font-size:14pt;margin:0}.bar{background:#f1f5f9;padding:8px;margin-bottom:10px}@media print{.bar{display:none}}.sign{display:flex;justify-content:space-between;margin-top:50px}.sign div{width:30%;border-top:1px solid #333;text-align:center;font-size:9pt;padding-top:3px}</style></head><body>
<div class="bar"><script src="/js/print.js"></script><button data-print>🖨 Drukuj</button></div>
<p>${esc(s.company_name)}</p><h1>ARKUSZ SPISU Z NATURY — ${esc(audit.name)}</h1>
<p>Oddział: ${esc(audit.branch_name || 'wszystkie')} · Lokalizacja: ${esc(audit.location_name || 'wszystkie')} · Rozpoczęto: ${esc(audit.created_at.slice(0, 10))} · Status: ${audit.status === 'open' ? 'w toku' : 'zamknięta'}</p>
<table><thead><tr><th>Lp.</th><th>Nr inw.</th><th>Nazwa</th><th>Nr seryjny</th><th>Lokalizacja</th><th>Pracownik</th><th>Jest</th><th>Uwagi</th></tr></thead><tbody>
${items.map((i, n) => `<tr><td>${n + 1}</td><td>${esc(i.tag || i.scanned_code)}</td><td>${esc(i.asset_name || '')}</td><td>${esc(i.serial || '')}</td>
<td>${esc(i.asset_location_name || '')}</td><td>${esc(i.employee_name || '')}</td><td>${i.found ? '✔' : '☐'}</td><td>${esc(i.note || '')}</td></tr>`).join('')}
</tbody></table><div class="sign"><div>Przewodniczący komisji</div><div>Członek komisji</div><div>Osoba odpowiedzialna</div></div></body></html>`);
});

// Skanowanie kodu (czytnik USB, kamera lub wpisanie ręczne)
r.post('/:id/scan', requirePerm('audits.scan', 'audits.manage'), async (req, res) => {
  const code = String(req.body?.code || '').trim();
  if (!code) throw new HttpError(400, 'Pusty kod');
  const extra = pick(req.body, { condition_state: 'string', note: 'string' });
  const result = await db.tx(async (t) => {
    const audit = await getAudit(req.params.id, t);
    ensureOpen(audit);
    const asset = await findByCode(code, t);
    const stamp = { found: 1, scanned_code: code, scanned_at: now(), scanned_by: req.user.name, ...extra };
    if (!asset) {
      const existing = await t.get('SELECT id FROM audit_items WHERE audit_id = ? AND asset_id IS NULL AND scanned_code = ?', [audit.id, code]);
      if (!existing) await t.run(...insertSql('audit_items', { id: uuid(), audit_id: audit.id, asset_id: null, expected: 0, ...stamp }));
      return { result: 'unknown', message: `Nieznany kod: ${code}` };
    }
    const item = await t.get('SELECT * FROM audit_items WHERE audit_id = ? AND asset_id = ?', [audit.id, asset.id]);
    const base = { asset: { id: asset.id, tag: asset.tag, name: asset.name, branch_name: asset.branch_name, location_name: asset.location_name, employee_name: asset.employee_name } };
    if (item) {
      if (item.found) return { ...base, result: 'duplicate', message: `${asset.tag} był już zeskanowany` };
      await t.run(...updateSql('audit_items', stamp, item.id));
      await t.run('UPDATE assets SET last_audit_at = ? WHERE id = ?', [now(), asset.id]);
      return { ...base, result: item.expected ? 'found' : 'unexpected', message: `${asset.tag} — ${asset.name}` };
    }
    await t.run(...insertSql('audit_items', { id: uuid(), audit_id: audit.id, asset_id: asset.id, expected: 0, ...stamp }));
    await t.run('UPDATE assets SET last_audit_at = ? WHERE id = ?', [now(), asset.id]);
    return { ...base, result: 'unexpected', message: `${asset.tag} nie należy do zakresu tej inwentaryzacji (ewidencja: ${asset.branch_name || '—'})` };
  });
  res.json(result);
});

// Ręczne oznaczenie pozycji
r.put('/:id/items/:itemId', requirePerm('audits.scan', 'audits.manage'), async (req, res) => {
  const audit = await getAudit(req.params.id);
  ensureOpen(audit);
  const item = await db.get('SELECT * FROM audit_items WHERE id = ? AND audit_id = ?', [req.params.itemId, audit.id]);
  if (!item) throw new HttpError(404, 'Nie znaleziono pozycji');
  const data = pick(req.body, { found: 'bool', note: 'string', condition_state: 'string' }, { partial: true });
  if (data.found === 1 && !item.found) Object.assign(data, { scanned_at: now(), scanned_by: req.user.name });
  if (data.found === 0) Object.assign(data, { scanned_at: null, scanned_by: null });
  if (Object.keys(data).length) await db.run(...updateSql('audit_items', data, item.id));
  res.json({ ok: true });
});

r.delete('/:id/items/:itemId', requirePerm('audits.manage'), async (req, res) => {
  const audit = await getAudit(req.params.id);
  ensureOpen(audit);
  await db.run('DELETE FROM audit_items WHERE id = ? AND audit_id = ? AND expected = 0', [req.params.itemId, audit.id]);
  res.json({ ok: true });
});

// Zamknięcie z opcjonalnym rozliczeniem różnic w ewidencji
r.post('/:id/close', requirePerm('audits.manage'), async (req, res) => {
  const apply = !!req.body?.apply;
  await db.tx(async (t) => {
    const audit = await getAudit(req.params.id, t);
    ensureOpen(audit);
    let summary = '';
    if (apply) {
      const missing = await t.all(`SELECT i.asset_id, a.tag, a.status FROM audit_items i JOIN assets a ON a.id = i.asset_id
        WHERE i.audit_id = ? AND i.expected = 1 AND i.found = 0`, [audit.id]);
      for (const m of missing) {
        if (m.status === 'assigned' && req.body?.skip_assigned !== false) continue;
        await t.run("UPDATE assets SET status = 'lost', employee_id = NULL, updated_at = ? WHERE id = ?", [now(), m.asset_id]);
        if (m.status === 'assigned') await t.run('UPDATE assignments SET returned_at = ?, notes_in = ? WHERE asset_id = ? AND returned_at IS NULL', [today(), 'Brak w inwentaryzacji', m.asset_id]);
        await logActivity(req, 'audit', 'assets', m.asset_id, `Oznaczono jako zaginiony (inwentaryzacja „${audit.name}”)`, t);
      }
      let moved = 0;
      if (audit.branch_id) {
        const surplus = await t.all(`SELECT i.asset_id, a.tag FROM audit_items i JOIN assets a ON a.id = i.asset_id
          WHERE i.audit_id = ? AND i.expected = 0 AND i.found = 1 AND a.status NOT IN ('assigned', 'transit')`, [audit.id]);
        for (const s of surplus) {
          await t.run('UPDATE assets SET branch_id = ?, location_id = ?, updated_at = ? WHERE id = ?', [audit.branch_id, audit.location_id, now(), s.asset_id]);
          await logActivity(req, 'audit', 'assets', s.asset_id, `Zmieniono lokalizację wg inwentaryzacji „${audit.name}”`, t);
          moved++;
        }
      }
      summary = ` — rozliczono różnice: ${missing.length} braków, ${moved} przeniesionych`;
    }
    await t.run(...updateSql('audits', { status: 'closed', closed_at: now(), closed_by: req.user.name, applied: apply ? 1 : 0 }, audit.id));
    await logActivity(req, 'update', 'audits', audit.id, `Zamknięto inwentaryzację „${audit.name}”${summary}`, t);
  });
  res.json(await getAudit(req.params.id));
});

r.post('/:id/reopen', requirePerm('audits.manage'), async (req, res) => {
  const audit = await getAudit(req.params.id);
  if (audit.applied) throw new HttpError(409, 'Nie można otworzyć ponownie — różnice zostały już rozliczone w ewidencji');
  await db.run("UPDATE audits SET status = 'open', closed_at = NULL, closed_by = NULL WHERE id = ?", [audit.id]);
  res.json(await getAudit(audit.id));
});

r.delete('/:id', requirePerm('audits.manage'), async (req, res) => {
  const audit = await getAudit(req.params.id);
  await db.run('DELETE FROM audits WHERE id = ?', [audit.id]);
  await logActivity(req, 'delete', 'audits', audit.id, `Usunięto inwentaryzację „${audit.name}”`);
  res.json({ ok: true });
});

module.exports = r;
