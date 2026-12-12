import { get, esc, can, qs, date, dueBadge, CONDITION, download, openWindow, put } from '../core.js';
import { renderTable, bindTable, debounce, options, formModal, toast } from '../ui.js';
import { issueDialog, returnDialog } from '../actions.js';
import { state } from '../core.js';

export async function render(el, ctx) {
  const f = { status: 'active', q: '', employee_id: '', branch_id: '', ...ctx.query };
  delete f.new;
  const selected = new Set();
  let rows = [];
  el.innerHTML = `
  <div class="page-head"><div><h1>Wydania i zwroty</h1><div class="muted">Sprzęt przekazany pracownikom</div></div>
    <div class="actions">
      ${can('assignments.write') ? '<button class="btn primary" data-act="issue">🤝 Wydaj sprzęt</button>' : ''}
      <button class="btn" data-act="csv">⬇ CSV</button></div></div>
  <div class="card">
    <div class="toolbar">
      <div class="chips">${[['active', 'Aktywne'], ['overdue', 'Po terminie'], ['returned', 'Zwrócone'], ['all', 'Wszystkie']].map(([k, l]) => `<button class="chip ${f.status === k ? 'active' : ''}" data-st="${k}">${l}</button>`).join('')}</div>
      <input type="search" name="q" placeholder="Szukaj: nr, zasób, pracownik, dział…" value="${esc(f.q)}">
      <select name="employee_id">${options(state.lookups.employees, f.employee_id, 'Wszyscy pracownicy')}</select>
      <select name="branch_id">${options(state.lookups.branches, f.branch_id, 'Wszystkie oddziały')}</select>
    </div>
    <div class="bulkbar hidden"></div>
    <div class="tbl"></div></div>`;
  const tbl = el.querySelector('.tbl');
  const bulk = el.querySelector('.bulkbar');

  async function load() {
    history.replaceState(null, '', '#/assignments' + qs({ ...f, status: f.status === 'active' ? '' : f.status }));
    rows = await get('/assignments' + qs(f));
    if (!ctx.isCurrent()) return;
    tbl.innerHTML = renderTable([
      { key: 'tag', label: 'Nr inw.', render: (s) => `<a class="tag" href="#/assets/${s.asset_id}">${esc(s.tag)}</a>` },
      { key: 'asset_name', label: 'Zasób', render: (s) => `${esc(s.asset_name)}${s.serial ? `<div class="small muted mono">${esc(s.serial)}</div>` : ''}` },
      { key: 'employee_name', label: 'Pracownik', render: (s) => s.employee_id ? `<a href="#/employees/${s.employee_id}">${esc(s.employee_name)}</a><div class="small muted">${esc(s.department || '')}</div>` : '—' },
      { key: 'issued_at', label: 'Wydano', render: (s) => date(s.issued_at) },
      { key: 'due_at', label: 'Termin zwrotu', render: (s) => dueBadge(s.due_at, s.returned_at) },
      { key: 'cond', label: 'Stan', render: (s) => esc(CONDITION[s.returned_at ? s.condition_in : s.condition_out] || '—'), hideSm: true },
      { key: 'x', label: '', render: (s) => `<div class="row" style="justify-content:flex-end">
        <a class="btn sm ghost" href="/api/assignments/protocol?${s.returned_at ? 'type=return&' : ''}ids=${s.id}" target="_blank" title="Protokół">📄</a>
        ${!s.returned_at && can('assignments.write') ? `<button class="btn sm" data-extend="${s.id}" title="Zmień termin">📅</button><button class="btn sm" data-ret="${s.id}">↩ Zwrot</button>` : ''}</div>` },
    ], rows, { selectable: f.status !== 'returned', selected, empty: f.status === 'overdue' ? 'Brak przeterminowanych zwrotów 🎉' : 'Brak wydań' });
    drawBulk();
  }
  function drawBulk() {
    const active = rows.filter((r) => selected.has(r.id));
    bulk.classList.toggle('hidden', !active.length);
    bulk.innerHTML = `<b>Zaznaczono: ${active.length}</b>
      ${can('assignments.write') ? '<button class="btn sm" data-b="return">↩ Przyjmij zwrot</button>' : ''}
      <button class="btn sm" data-b="proto">📄 Wspólny protokół wydania</button>
      <button class="btn sm ghost" data-b="clear">Odznacz</button>`;
  }
  bindTable(tbl, { selected, onSelect: drawBulk });
  tbl.addEventListener('click', (e) => {
    const r = e.target.closest('[data-ret]')?.dataset.ret;
    if (r) returnDialog([rows.find((x) => x.id === r)], { onDone: load });
    const ext = e.target.closest('[data-extend]')?.dataset.extend;
    if (ext) {
      const s = rows.find((x) => x.id === ext);
      formModal({
        title: `Termin zwrotu — ${s.tag}`, values: s,
        fields: [{ name: 'due_at', label: 'Nowy termin zwrotu', type: 'date', full: true, hint: 'Puste = bezterminowo' }, { name: 'notes_out', label: 'Uwagi', type: 'textarea' }],
        onSubmit: async (d) => { await put('/assignments/' + s.id, d); toast('Zapisano', 'ok'); load(); },
      });
    }
  });
  bulk.addEventListener('click', (e) => {
    const b = e.target.dataset.b;
    const sel = rows.filter((r) => selected.has(r.id));
    if (b === 'return') returnDialog(sel.filter((s) => !s.returned_at), { onDone: () => { selected.clear(); load(); } });
    if (b === 'proto') {
      if (new Set(sel.map((s) => s.employee_id)).size > 1) return toast('Wspólny protokół można utworzyć dla jednego pracownika', 'error');
      openWindow('/assignments/protocol?ids=' + sel.map((s) => s.id).join(','));
    }
    if (b === 'clear') { selected.clear(); load(); }
  });
  el.querySelector('.chips').addEventListener('click', (e) => {
    const st = e.target.dataset.st;
    if (!st) return;
    f.status = st;
    selected.clear();
    el.querySelectorAll('[data-st]').forEach((c) => c.classList.toggle('active', c.dataset.st === st));
    load();
  });
  el.querySelector('.toolbar').addEventListener('change', (e) => { if (e.target.name && e.target.name !== 'q') { f[e.target.name] = e.target.value; load(); } });
  el.querySelector('[name=q]').addEventListener('input', debounce((e) => { f.q = e.target.value; load(); }, 300));
  el.querySelector('.page-head').addEventListener('click', (e) => {
    const a = e.target.closest('[data-act]')?.dataset.act;
    if (a === 'issue') issueDialog({ employeeId: f.employee_id, onDone: load });
    if (a === 'csv') download('/assignments' + qs({ ...f, format: 'csv' }));
  });
  await load();
  if (ctx.query.new && can('assignments.write')) issueDialog({ onDone: load });
}
