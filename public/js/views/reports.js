import { get, esc, qs, money, num, date, download } from '../core.js';
import { renderTable } from '../ui.js';

const ICONS = {
  'by-category': '🏷️', 'by-branch': '🏢', 'by-status': '🚦', 'by-employee': '👥', overdue: '⏰', warranty: '🛡️', leases: '📄',
  depreciation: '📉', 'maintenance-costs': '🔧', 'low-stock': '🧰', licenses: '🔑', 'not-audited': '❓', age: '⌛',
};

export async function list(el) {
  const reports = await get('/reports');
  el.innerHTML = `<div class="page-head"><div><h1>Raporty</h1><div class="muted">Zestawienia do podglądu, druku i eksportu CSV (Excel)</div></div></div>
    <div class="grid grid-3">${reports.map((r) => `<a class="card kpi" href="#/reports/${r.id}"><div style="font-size:26px">${ICONS[r.id] || '📊'}</div>
      <div style="font-weight:600;margin-top:6px">${esc(r.title)}</div></a>`).join('')}</div>`;
}

export async function detail(el, ctx) {
  const id = ctx.params.id;
  const meta = (await get('/reports')).find((r) => r.id === id);
  const params = Object.fromEntries((meta?.params || []).map((p) => [p.key, ctx.query[p.key] ?? p.default]));
  const r = await get(`/reports/${id}` + qs(params));
  const fmt = (c, v) => (c.type === 'money' ? money(v) : c.type === 'date' ? date(v) : typeof v === 'number' ? num(v, 2) : esc(v ?? ''));
  const footer = r.totals ? `<tr>${r.columns.map((c, i) => `<td class="${c.type === 'money' || r.totals.includes(c.key) ? 'num' : ''}">${i === 0 ? 'Razem' : r.totals.includes(c.key) ? fmt(c, r.rows.reduce((s, x) => s + (Number(x[c.key]) || 0), 0)) : ''}</td>`).join('')}</tr>` : '';
  el.innerHTML = `<div class="breadcrumb"><a href="#/reports">Raporty</a></div>
    <div class="page-head"><div><h1>${ICONS[id] || ''} ${esc(r.title)}</h1><div class="muted">${r.rows.length} pozycji · stan na ${new Date().toLocaleString('pl-PL')}</div></div>
      <div class="actions">
        ${(meta?.params || []).map((p) => `<label class="row small">${esc(p.label)} <input type="number" data-p="${p.key}" value="${esc(params[p.key])}" style="width:80px"></label>`).join('')}
        <button class="btn" data-print>🖨 Drukuj</button>
        <button class="btn primary" data-csv>⬇ CSV</button></div></div>
    <div class="card">${renderTable(r.columns.map((c) => ({ key: c.key, label: c.label, cls: c.type === 'money' || typeof r.rows[0]?.[c.key] === 'number' ? 'num' : '', render: (x) => fmt(c, x[c.key]) })), r.rows, { empty: 'Brak danych w tym raporcie', footer })}</div>`;
  el.querySelector('[data-csv]').onclick = () => download(`/reports/${id}` + qs({ ...params, format: 'csv' }));
  el.querySelectorAll('[data-p]').forEach((i) => i.addEventListener('change', () => {
    location.hash = `#/reports/${id}` + qs({ ...params, [i.dataset.p]: i.value });
  }));
}
