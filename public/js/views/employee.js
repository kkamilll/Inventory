// Karta pracownika: dane, aktualnie wydany sprzęt, historia.
import { get, esc, can, date, money, dueBadge, statusBadge, openWindow } from '../core.js';
import { renderTable, bindTable } from '../ui.js';
import { issueDialog, returnDialog, attachmentsPanel } from '../actions.js';

export async function render(el, ctx) {
  const id = ctx.params.id;
  const [e, active, history, licenses] = await Promise.all([
    get('/employees/' + id),
    get('/assignments?status=active&employee_id=' + id),
    get('/assignments?status=returned&employee_id=' + id),
    get('/licenses/assignments?employee_id=' + id),
  ]);
  const reload = () => render(el, ctx);
  const selected = new Set();
  const value = active.reduce((s, a) => s + (a.purchase_price || 0), 0);
  el.innerHTML = `
  <div class="breadcrumb"><a href="#/employees">Pracownicy</a></div>
  <div class="page-head"><div><h1>${esc(e.first_name)} ${esc(e.last_name)} ${!e.active ? '<span class="badge">nieaktywny</span>' : ''}</h1>
    <div class="muted">${esc([e.job_title, e.department, e.branch_name].filter(Boolean).join(' · '))}</div></div>
    <div class="actions">
      ${can('assignments.write') && e.active ? '<button class="btn primary" data-act="issue">🤝 Wydaj sprzęt</button>' : ''}
      ${active.length ? '<button class="btn" data-act="proto">📄 Protokół (cały sprzęt)</button>' : ''}
      ${can('assignments.write') && active.length ? '<button class="btn" data-act="returnAll">↩ Zwrot całego sprzętu</button>' : ''}
    </div></div>
  <div class="grid" style="grid-template-columns:minmax(240px,1fr) minmax(0,2.5fr)">
    <div class="card"><div class="card-body"><dl class="props" style="grid-template-columns:110px 1fr">
      <dt>E-mail</dt><dd>${e.email ? `<a href="mailto:${esc(e.email)}">${esc(e.email)}</a>` : '—'}</dd>
      <dt>Telefon</dt><dd>${esc(e.phone || '—')}</dd><dt>Nr ewid.</dt><dd>${esc(e.employee_no || '—')}</dd>
      <dt>Oddział</dt><dd>${esc(e.branch_name || '—')}</dd><dt>Sprzęt</dt><dd>${active.length} szt.${can('finance.view') && value ? ` · ${money(value)}` : ''}</dd>
      ${e.notes ? `<dt>Uwagi</dt><dd>${esc(e.notes)}</dd>` : ''}</dl></div></div>
    <div class="card"><div class="card-head"><h3>Aktualnie wydany sprzęt</h3></div><div class="cur"></div></div>
  </div>
  <div class="card" style="margin-top:16px"><div class="card-head"><h3>Historia (zwrócony sprzęt)</h3></div>
    ${renderTable([
    { key: 'tag', label: 'Nr inw.', render: (s) => `<a class="tag" href="#/assets/${s.asset_id}">${esc(s.tag)}</a>` },
    { key: 'asset_name', label: 'Zasób' },
    { key: 'issued_at', label: 'Wydano', render: (s) => date(s.issued_at) },
    { key: 'returned_at', label: 'Zwrócono', render: (s) => date(s.returned_at) },
    { key: 'p', label: '', render: (s) => `<a href="/api/assignments/protocol?type=return&ids=${s.id}" target="_blank">protokół zwrotu</a>` },
  ], history, { empty: 'Brak historii' })}</div>
  <div class="card" style="margin-top:16px"><div class="card-head"><h3>Licencje</h3><a class="small" style="margin-left:auto" href="#/licenses">zarządzaj →</a></div>
    ${renderTable([
    { key: 'license_name', label: 'Licencja', render: (l) => `<b>${esc(l.license_name)}</b>` },
    { key: 'asset_tag', label: 'Na sprzęcie', render: (l) => (l.asset_id ? `<a class="tag" href="#/assets/${l.asset_id}">${esc(l.asset_tag)}</a>` : '—') },
    { key: 'assigned_at', label: 'Od', render: (l) => date(l.assigned_at) },
    { key: 'note', label: 'Uwagi' },
  ], licenses, { empty: 'Brak przypisanych licencji' })}</div>
  <div class="card" style="margin-top:16px"><div class="card-head"><h3>Dokumenty pracownika</h3></div><div class="card-body att"></div></div>`;

  const cur = el.querySelector('.cur');
  const drawCur = () => {
    cur.innerHTML = renderTable([
      { key: 'tag', label: 'Nr inw.', render: (s) => `<a class="tag" href="#/assets/${s.asset_id}">${esc(s.tag)}</a>` },
      { key: 'asset_name', label: 'Zasób', render: (s) => `${esc(s.asset_name)}${s.serial ? `<div class="small muted mono">${esc(s.serial)}</div>` : ''}` },
      { key: 'issued_at', label: 'Wydano', render: (s) => date(s.issued_at) },
      { key: 'due_at', label: 'Termin zwrotu', render: (s) => dueBadge(s.due_at) },
      ...(can('assignments.write') ? [{ key: 'x', label: '', render: (s) => `<button class="btn sm" data-ret="${s.id}">↩ Zwrot</button>` }] : []),
    ], active, { selectable: can('assignments.write'), selected, empty: 'Pracownik nie ma wydanego sprzętu' });
    if (selected.size) cur.insertAdjacentHTML('afterbegin', `<div class="bulkbar"><b>Zaznaczono: ${selected.size}</b><button class="btn sm" data-retsel>↩ Przyjmij zwrot zaznaczonych</button></div>`);
  };
  bindTable(cur, { selected, onSelect: drawCur });
  cur.addEventListener('click', (ev) => {
    const r = ev.target.closest('[data-ret]')?.dataset.ret;
    if (r) returnDialog([active.find((a) => a.id === r)], { onDone: reload });
    if (ev.target.dataset.retsel !== undefined) returnDialog(active.filter((a) => selected.has(a.id)), { onDone: reload });
  });
  drawCur();
  el.querySelector('.page-head').addEventListener('click', (ev) => {
    const a = ev.target.closest('[data-act]')?.dataset.act;
    if (a === 'issue') issueDialog({ employeeId: id, onDone: reload });
    if (a === 'proto') openWindow('/assignments/protocol?ids=' + active.map((x) => x.id).join(','));
    if (a === 'returnAll') returnDialog(active, { onDone: reload });
  });
  attachmentsPanel(el.querySelector('.att'), 'employees', id, { canWrite: can('dictionaries.write') && (can('attachments.write') || can('assets.write')) });
}
