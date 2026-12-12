'use strict';
// Wydania sprzętu pracownikom i zwroty (+ protokoły zdawczo-odbiorcze do druku).
const express = require('express');
const { db } = require('../db');
const { requirePerm, can } = require('../auth');
const { HttpError, uuid, now, today, addDays, pick, insertSql, updateSql, logActivity, getSettings, esc, inList, likeParam, ids, sendCsv } = require('../util');

const r = express.Router();
const CONDITIONS = ['new', 'good', 'fair', 'damaged', 'broken'];
// Podpis: obraz PNG (data URL) z pola podpisu, maks. ~300 KB
function signature(v) {
  if (!v) return null;
  const sig = String(v);
  if (!/^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(sig) || sig.length > 400000) throw new HttpError(400, 'Nieprawidłowy podpis');
  return sig;
}
// Listy nie przesyłają obrazów podpisów (są duże) — tylko informację, że podpis jest.
const withoutSignatures = ({ signature_out, signature_in, ...x }) => ({ ...x, signed_out: !!signature_out, signed_in: !!signature_in });
const COND_LABELS = { new: 'nowy', good: 'dobry', fair: 'używany', damaged: 'uszkodzony', broken: 'niesprawny' };

const SELECT = `SELECT s.*, a.tag, a.name AS asset_name, a.serial, a.manufacturer, a.model, a.purchase_price,
  e.first_name || ' ' || e.last_name AS employee_name, e.department, e.email AS employee_email, e.job_title,
  b.name AS branch_name
  FROM assignments s
  JOIN assets a ON a.id = s.asset_id
  LEFT JOIN employees e ON e.id = s.employee_id
  LEFT JOIN branches b ON b.id = a.branch_id`;

function where(q) {
  const w = [];
  const p = [];
  const st = q.status || 'active';
  if (st === 'active') w.push('s.returned_at IS NULL');
  else if (st === 'overdue') { w.push('s.returned_at IS NULL AND s.due_at IS NOT NULL AND s.due_at < ?'); p.push(today()); }
  else if (st === 'returned') w.push('s.returned_at IS NOT NULL');
  if (q.employee_id) { w.push('s.employee_id = ?'); p.push(q.employee_id); }
  if (q.asset_id) { w.push('s.asset_id = ?'); p.push(q.asset_id); }
  if (q.branch_id) { w.push('a.branch_id = ?'); p.push(q.branch_id); }
  if (q.q) {
    const cols = ['a.tag', 'a.name', 'a.serial', "e.first_name || ' ' || e.last_name", 'e.department'];
    w.push('(' + cols.map((c) => `LOWER(${c}) LIKE ?`).join(' OR ') + ')');
    cols.forEach(() => p.push(likeParam(q.q)));
  }
  return { sql: w.length ? 'WHERE ' + w.join(' AND ') : '', p };
}

r.get('/', async (req, res) => {
  const { sql, p } = where(req.query);
  const order = req.query.status === 'returned' ? 's.returned_at DESC' : 's.issued_at DESC';
  let rows = await db.all(`${SELECT} ${sql} ORDER BY ${order} LIMIT 2000`, p);
  rows = rows.map(withoutSignatures);
  if (!can(req.user, 'finance.view')) rows = rows.map(({ purchase_price, ...x }) => x);
  if (req.query.format === 'csv') {
    return sendCsv(res, `wydania-${today()}.csv`, [
      { key: 'tag', label: 'Nr inw.' }, { key: 'asset_name', label: 'Zasób' }, { key: 'serial', label: 'Nr seryjny' },
      { key: 'employee_name', label: 'Pracownik' }, { key: 'department', label: 'Dział' }, { key: 'issued_at', label: 'Wydano' },
      { key: 'due_at', label: 'Termin zwrotu' }, { key: 'returned_at', label: 'Zwrócono' }, { key: 'condition_in', label: 'Stan przy zwrocie' },
    ], rows);
  }
  res.json(rows);
});

// Wydanie jednego lub wielu zasobów pracownikowi
r.post('/', requirePerm('assignments.write'), async (req, res) => {
  const assetIds = ids(req.body?.asset_ids || req.body?.asset_id);
  if (!assetIds.length) throw new HttpError(400, 'Wybierz sprzęt do wydania');
  const data = pick(req.body, {
    employee_id: { type: 'string', required: true, label: 'Pracownik' },
    issued_at: 'date', due_at: 'date', condition_out: { type: 'enum', values: CONDITIONS }, notes_out: 'string',
  });
  const emp = await db.get('SELECT * FROM employees WHERE id = ?', [data.employee_id]);
  if (!emp) throw new HttpError(400, 'Nie znaleziono pracownika');
  if (!emp.active) throw new HttpError(400, 'Pracownik jest nieaktywny');
  const settings = await getSettings();
  data.issued_at = data.issued_at || today();
  data.signature_out = signature(req.body?.signature_out);
  if (!data.due_at && req.body?.no_due !== true && Number(settings.default_loan_days) > 0) data.due_at = addDays(data.issued_at, Number(settings.default_loan_days));

  const created = await db.tx(async (t) => {
    const out = [];
    for (const assetId of assetIds) {
      const a = await t.get('SELECT * FROM assets WHERE id = ?', [assetId]);
      if (!a) throw new HttpError(404, 'Nie znaleziono zasobu');
      if (a.archived) throw new HttpError(409, `${a.tag} jest w archiwum`);
      if (!['available', 'reserved'].includes(a.status)) throw new HttpError(409, `${a.tag} nie jest dostępny (status: ${a.status})`);
      const row = { ...data, id: uuid(), asset_id: a.id, condition_out: data.condition_out || a.condition_state, issued_by: req.user.name, created_at: now() };
      await t.run(...insertSql('assignments', row));
      await t.run('UPDATE assets SET status = ?, employee_id = ?, updated_at = ? WHERE id = ?', ['assigned', emp.id, now(), a.id]);
      await logActivity(req, 'assign', 'assets', a.id, `Wydano ${a.tag} → ${emp.first_name} ${emp.last_name}`, t);
      out.push(row.id);
    }
    return out;
  });
  res.status(201).json({ ids: created });
});

// Zwrot (jeden lub wiele)
r.post('/return', requirePerm('assignments.write'), async (req, res) => {
  const list = ids(req.body?.ids);
  if (!list.length) throw new HttpError(400, 'Nie wybrano wydań');
  const data = pick(req.body, {
    returned_at: 'date', condition_in: { type: 'enum', values: CONDITIONS }, notes_in: 'string',
    asset_status: { type: 'enum', values: ['available', 'repair', 'reserved', 'lost', 'retired'] }, location_id: 'string',
  });
  await db.tx(async (t) => {
    for (const id of list) {
      const s = await t.get('SELECT s.*, a.tag FROM assignments s JOIN assets a ON a.id = s.asset_id WHERE s.id = ?', [id]);
      if (!s) throw new HttpError(404, 'Nie znaleziono wydania');
      if (s.returned_at) throw new HttpError(409, `${s.tag} został już zwrócony`);
      await t.run(...updateSql('assignments', {
        returned_at: data.returned_at || today(), condition_in: data.condition_in || null, notes_in: data.notes_in || null, returned_by: req.user.name,
        signature_in: signature(req.body?.signature_in),
      }, id));
      const upd = { status: data.asset_status || 'available', employee_id: null, updated_at: now() };
      if (data.condition_in) upd.condition_state = data.condition_in;
      if (data.location_id) upd.location_id = data.location_id;
      await t.run(...updateSql('assets', upd, s.asset_id));
      await logActivity(req, 'return', 'assets', s.asset_id, `Zwrot ${s.tag}${data.condition_in ? ` (stan: ${COND_LABELS[data.condition_in]})` : ''}`, t);
    }
  });
  res.json({ ok: true });
});

// Zmiana terminu zwrotu / uwag
r.put('/:id', requirePerm('assignments.write'), async (req, res) => {
  const s = await db.get('SELECT * FROM assignments WHERE id = ?', [req.params.id]);
  if (!s) throw new HttpError(404, 'Nie znaleziono wydania');
  const data = pick(req.body, { due_at: 'date', notes_out: 'string', notes_in: 'string' }, { partial: true });
  if (Object.keys(data).length) await db.run(...updateSql('assignments', data, s.id));
  await logActivity(req, 'update', 'assets', s.asset_id, `Zmieniono wydanie${data.due_at ? ` (termin zwrotu: ${data.due_at})` : ''}`);
  res.json(withoutSignatures(await db.get(`${SELECT} WHERE s.id = ?`, [s.id])));
});

// Protokół zdawczo-odbiorczy (HTML do druku / PDF)
r.get('/protocol', async (req, res) => {
  const list = ids(req.query.ids);
  if (!list.length) throw new HttpError(400, 'Nie wybrano wydań');
  const p = [];
  const rows = await db.all(`${SELECT} WHERE ${inList('s.id', list, p)} ORDER BY a.tag`, p);
  if (!rows.length) throw new HttpError(404, 'Nie znaleziono wydań');
  const isReturn = req.query.type === 'return';
  const s = await getSettings();
  const emp = rows[0];
  const date = isReturn ? rows[0].returned_at || today() : rows[0].issued_at;
  const no = `${isReturn ? 'PZ' : 'PW'}/${date.replace(/-/g, '')}/${rows[0].id.slice(0, 6).toUpperCase()}`;
  res.type('html').send(`<!DOCTYPE html><html lang="pl"><head><meta charset="utf-8"><title>Protokół ${esc(no)}</title>
<style>
  body { font-family: Arial, sans-serif; font-size: 11pt; max-width: 190mm; margin: 10mm auto; color: #111; }
  h1 { font-size: 15pt; text-align: center; margin: 18px 0 4px; } .sub { text-align: center; color: #555; margin-bottom: 18px; }
  table { width: 100%; border-collapse: collapse; margin: 12px 0; } th, td { border: 1px solid #999; padding: 5px 7px; text-align: left; font-size: 10pt; }
  th { background: #f1f1f1; } .head { display: flex; justify-content: space-between; } .muted { color: #555; font-size: 9pt; }
  .sign { display: flex; justify-content: space-between; margin-top: 60px; } .sign div { width: 40%; border-top: 1px solid #333; text-align: center; padding-top: 4px; font-size: 9pt; }
  .bar { background: #f1f5f9; padding: 8px; margin-bottom: 10px; } @media print { .bar { display: none; } }
</style></head><body>
<div class="bar"><script src="/js/print.js"></script><button data-print>🖨 Drukuj / zapisz PDF</button></div>
<div class="head"><div><b>${esc(s.company_name)}</b><br><span class="muted">${esc(s.company_address)}${s.company_tax_id ? '<br>NIP: ' + esc(s.company_tax_id) : ''}</span></div>
<div class="muted">Data: ${esc(date)}<br>Nr: ${esc(no)}</div></div>
<h1>PROTOKÓŁ ${isReturn ? 'ZWROTU' : 'WYDANIA'} SPRZĘTU</h1>
<div class="sub">${isReturn ? 'Pracownik zwraca' : 'Pracodawca przekazuje do używania'} następujące składniki majątku</div>
<p><b>Pracownik:</b> ${esc(emp.employee_name || '—')}${emp.job_title ? ', ' + esc(emp.job_title) : ''}${emp.department ? ' (' + esc(emp.department) + ')' : ''}${emp.employee_email ? '<br><span class="muted">' + esc(emp.employee_email) + '</span>' : ''}</p>
<table><thead><tr><th>Lp.</th><th>Nr inwentarzowy</th><th>Nazwa</th><th>Producent / model</th><th>Nr seryjny</th><th>Stan</th>${isReturn ? '' : '<th>Termin zwrotu</th>'}</tr></thead><tbody>
${rows.map((x, i) => `<tr><td>${i + 1}</td><td><b>${esc(x.tag)}</b></td><td>${esc(x.asset_name)}</td><td>${esc([x.manufacturer, x.model].filter(Boolean).join(' '))}</td>
<td>${esc(x.serial || '')}</td><td>${esc(COND_LABELS[isReturn ? x.condition_in : x.condition_out] || '')}</td>${isReturn ? '' : `<td>${esc(x.due_at || 'bezterminowo')}</td>`}</tr>`).join('')}
</tbody></table>
${rows.some((x) => (isReturn ? x.notes_in : x.notes_out)) ? `<p><b>Uwagi:</b> ${rows.map((x) => esc(isReturn ? x.notes_in : x.notes_out)).filter(Boolean).join('; ')}</p>` : ''}
<p class="muted">${isReturn
    ? 'Strony potwierdzają zwrot wyżej wymienionego sprzętu w stanie opisanym powyżej.'
    : 'Pracownik potwierdza odbiór sprzętu w stanie opisanym powyżej i zobowiązuje się do używania go zgodnie z przeznaczeniem, dbałości o jego stan oraz zwrotu na każde wezwanie pracodawcy lub w razie ustania stosunku pracy.'}</p>
${(() => { const sig = rows.map((x) => (isReturn ? x.signature_in : x.signature_out)).find(Boolean);
  return sig ? `<div style="display:flex;justify-content:flex-end;margin-top:30px"><img src="${esc(sig)}" alt="Podpis pracownika" style="width:40%;max-height:90px;object-fit:contain"></div>` : ''; })()}
<div class="sign" ${rows.some((x) => (isReturn ? x.signature_in : x.signature_out)) ? 'style="margin-top:4px"' : ''}><div>${isReturn ? 'Przyjmujący' : 'Wydający'} (${esc(req.user.name)})</div><div>${isReturn ? 'Zwracający' : 'Odbierający'} (pracownik)</div></div>
</body></html>`);
});

module.exports = r;
