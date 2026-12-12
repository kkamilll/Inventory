import { state, get, post, put, del, esc, safeColor, can, qs, money, date, datetime, statusBadge, conditionBadge, dueBadge, expiryBadge, STATUS, MANUAL_STATUSES, OWNERSHIP, CONDITION, MAINT_KIND, ACTIONS, openWindow, download } from '../core.js';
import { renderTable, bindTable, pager, debounce, options, modal, confirmDialog, toast, toastError, pickFile, readText, formModal } from '../ui.js';
import { assetForm, issueDialog, returnDialog, transferDialog, maintenanceDialog, closeMaintenanceDialog, attachmentsPanel } from '../actions.js';

// ---------- Kolumny listy (widoczność zapisywana w przeglądarce) ----------
const COLUMNS = [
  { id: 'tag', label: 'Nr inw.', sort: true, render: (a) => `<span class="tag">${esc(a.tag)}</span>`, always: true },
  { id: 'name', label: 'Nazwa', sort: true, render: (a) => `<a href="#/assets/${a.id}">${esc(a.name)}</a>${a.archived ? ' <span class="badge">archiwum</span>' : ''}`, always: true },
  { id: 'category', label: 'Kategoria', sort: true, render: (a) => a.category_name ? `<span class="dot" style="background:${safeColor(a.category_color)}"></span> ${esc(a.category_name)}` : '—', hideSm: true },
  { id: 'manufacturer', label: 'Producent / model', sort: true, render: (a) => esc([a.manufacturer, a.model].filter(Boolean).join(' ')) || '—', hideSm: true },
  { id: 'serial', label: 'Nr seryjny', sort: true, render: (a) => `<span class="mono small">${esc(a.serial || '—')}</span>`, hideSm: true },
  { id: 'status', label: 'Status', sort: true, render: (a) => statusBadge(a.status) },
  { id: 'condition', label: 'Stan', sort: true, render: (a) => conditionBadge(a.condition_state), off: true },
  { id: 'branch', label: 'Oddział', sort: true, render: (a) => esc(a.branch_name || '—'), hideSm: true },
  { id: 'location', label: 'Lokalizacja', sort: true, render: (a) => esc(a.location_name || '—'), hideSm: true },
  { id: 'employee', label: 'Pracownik', sort: true, render: (a) => a.employee_id ? `<a href="#/employees/${a.employee_id}">${esc(a.employee_name)}</a>` : '—' },
  { id: 'purchase_date', label: 'Data zakupu', sort: true, render: (a) => date(a.purchase_date), off: true },
  { id: 'purchase_price', label: 'Cena', sort: true, cls: 'num', render: (a) => money(a.purchase_price), off: true, finance: true },
  { id: 'warranty_until', label: 'Gwarancja', sort: true, render: (a) => expiryBadge(a.warranty_until, Number(state.settings.warranty_alert_days) || 30), off: true },
  { id: 'ownership', label: 'Własność', render: (a) => esc(OWNERSHIP[a.ownership] || a.ownership), off: true },
  { id: 'lease_end', label: 'Koniec leasingu', sort: true, render: (a) => a.ownership === 'leased' ? expiryBadge(a.lease_end, 60) : '—', off: true },
  { id: 'updated_at', label: 'Zmieniono', sort: true, render: (a) => `<span class="small muted">${datetime(a.updated_at)}</span>`, off: true },
];
function visibleColumns() {
  let saved;
  try { saved = JSON.parse(localStorage.getItem('assetCols')); } catch { saved = null; }
  return COLUMNS.filter((c) => (!c.finance || can('finance.view')) && (c.always || (saved ? saved.includes(c.id) : !c.off)));
}

export async function create(el, ctx) {
  await list(el, { ...ctx, query: {} });
  assetForm(null, { onSaved: (a) => { location.hash = a.ids ? '#/assets' : '#/assets/' + a.id; } });
}

export async function list(el, ctx) {
  const L = state.lookups;
  const f = {
    q: '', status: '', category_id: '', branch_id: '', location_id: '', ownership: '', archived: '', employee_id: '', warranty: '', lease_ending: '',
    sort: 'updated_at', dir: 'desc', page: 1, page_size: Number(localStorage.getItem('pageSize')) || 50, ...ctx.query,
  };
  f.page = Number(f.page) || 1;
  f.page_size = Number(f.page_size) || 50;
  const selected = new Set();
  let data = { rows: [], total: 0 };

  el.innerHTML = `
  <div class="page-head"><div><h1>Zasoby</h1><div class="muted" id="sum"></div></div>
    <div class="actions">
      ${can('assets.write') ? '<button class="btn primary" data-act="new">＋ Dodaj zasób</button>' : ''}
      ${can('import') ? '<button class="btn" data-act="import">⬆ Import CSV</button>' : ''}
      <button class="btn" data-act="export">⬇ Eksport CSV</button>
      <button class="btn" data-act="cols" title="Wybierz kolumny">☰ Kolumny</button>
    </div></div>
  <div class="card">
    <div class="toolbar">
      <input type="search" name="q" placeholder="Szukaj: nr, nazwa, nr seryjny, model, pracownik…" value="${esc(f.q)}">
      <select name="status"><option value="">Wszystkie statusy</option>${options(Object.entries(STATUS).map(([k, v]) => [k, v[0]]), f.status)}
        <option value="available,reserved" ${f.status === 'available,reserved' ? 'selected' : ''}>Do wydania</option></select>
      <select name="category_id">${options(L.categories, f.category_id, 'Wszystkie kategorie')}</select>
      <select name="branch_id">${options(L.branches, f.branch_id, 'Wszystkie oddziały')}</select>
      <select name="location_id">${options(L.locations.filter((l) => !f.branch_id || l.branch_id === f.branch_id), f.location_id, 'Wszystkie lokalizacje')}</select>
      <select name="ownership">${options(Object.entries(OWNERSHIP), f.ownership, 'Każda własność')}</select>
      <select name="archived">${options([['', 'Aktywne'], ['1', 'Archiwum'], ['all', 'Aktywne + archiwum']], f.archived)}</select>
      <button class="btn ghost" data-act="clear" title="Wyczyść filtry">✕ Wyczyść</button>
    </div>
    <div class="extra-filters"></div>
    <div class="bulkbar hidden"></div>
    <div class="tbl"></div>
    <div class="pg"></div>
  </div>`;

  const tbl = el.querySelector('.tbl');
  const bulk = el.querySelector('.bulkbar');
  const extra = el.querySelector('.extra-filters');

  function syncUrl() {
    const q = { ...f };
    if (q.page === 1) delete q.page;
    if (q.sort === 'updated_at' && q.dir === 'desc') { delete q.sort; delete q.dir; }
    delete q.page_size;
    history.replaceState(null, '', '#/assets' + qs(q));
  }

  async function load() {
    syncUrl();
    const chips = [];
    if (f.employee_id) chips.push(['employee_id', `Pracownik: ${L.employees.find((e) => e.id === f.employee_id)?.name || '?'}`]);
    if (f.warranty) chips.push(['warranty', f.warranty === 'expired' ? 'Gwarancja wygasła' : `Gwarancja kończy się w ciągu ${f.warranty} dni`]);
    if (f.lease_ending) chips.push(['lease_ending', `Leasing kończy się w ciągu ${f.lease_ending} dni`]);
    extra.innerHTML = chips.length ? `<div class="chips" style="padding:8px 14px;border-bottom:1px solid var(--border)">${chips.map(([k, l]) => `<span class="chip active" data-rmf="${k}">${esc(l)} ✕</span>`).join('')}</div>` : '';
    tbl.innerHTML = '<div class="empty">Ładowanie…</div>';
    data = await get('/assets' + qs(f));
    if (!ctx.isCurrent()) return;
    el.querySelector('#sum').textContent = `${data.total} pozycji${data.value ? ' · wartość ' + money(data.value) : ''}`;
    tbl.innerHTML = renderTable(visibleColumns().map((c) => ({ ...c, key: c.id })), data.rows, {
      selectable: true, selected, sort: { key: f.sort, dir: f.dir }, rowLink: (a) => '#/assets/' + a.id,
      empty: 'Nie znaleziono zasobów dla wybranych filtrów', emptyIcon: '🔎',
    });
    el.querySelector('.pg').innerHTML = pager({ page: f.page, pageSize: f.page_size, total: data.total });
    drawBulk();
  }

  function drawBulk() {
    bulk.classList.toggle('hidden', !selected.size);
    if (!selected.size) return;
    const w = can('assets.write');
    bulk.innerHTML = `<b>Zaznaczono: ${selected.size}</b>
      ${can('assignments.write') ? '<button class="btn sm" data-bulk="issue">🤝 Wydaj</button>' : ''}
      ${can('transfers.write') ? '<button class="btn sm" data-bulk="transfer">🚚 Transfer</button>' : ''}
      <button class="btn sm" data-bulk="labels">🏷️ Etykiety QR</button>
      <button class="btn sm" data-bulk="csv">⬇ CSV</button>
      ${w ? `<select class="btn sm" data-bulk-status><option value="">Zmień status…</option>${MANUAL_STATUSES.map((s) => `<option value="${s}">${STATUS[s][0]}</option>`).join('')}</select>
        <button class="btn sm" data-bulk="move">📍 Przenieś</button>
        <button class="btn sm" data-bulk="category">🏷️ Kategoria</button>
        <button class="btn sm" data-bulk="${f.archived === '1' ? 'unarchive' : 'archive'}">🗄 ${f.archived === '1' ? 'Przywróć z archiwum' : 'Archiwizuj'}</button>` : ''}
      ${can('assets.delete') ? '<button class="btn sm danger" data-bulk="delete">🗑 Usuń</button>' : ''}
      <button class="btn sm ghost" data-bulk="clear">Odznacz</button>`;
  }

  async function bulkAction(action, value) {
    const r = await post('/assets/bulk', { ids: [...selected], action, value });
    toast(`Zmieniono ${r.changed} pozycji`, 'ok');
    selected.clear();
    load();
  }

  bindTable(tbl, {
    selected, onSelect: drawBulk,
    onSort: (key) => { f.dir = f.sort === key && f.dir === 'asc' ? 'desc' : 'asc'; f.sort = key; f.page = 1; load(); },
  });

  const onFilter = (e) => {
    const name = e.target.name;
    if (!name || !(name in f)) return;
    f[name] = e.target.value;
    f.page = 1;
    if (name === 'branch_id') {
      f.location_id = '';
      el.querySelector('[name=location_id]').innerHTML = options(L.locations.filter((l) => !f.branch_id || l.branch_id === f.branch_id), '', 'Wszystkie lokalizacje');
    }
    selected.clear();
    load();
  };
  el.querySelector('.toolbar').addEventListener('change', (e) => { if (e.target.name !== 'q') onFilter(e); });
  el.querySelector('[name=q]').addEventListener('input', debounce(onFilter, 300));
  extra.addEventListener('click', (e) => { const k = e.target.dataset.rmf; if (k) { f[k] = ''; load(); } });

  el.querySelector('.pg').addEventListener('click', (e) => { const p = e.target.dataset.page; if (p) { f.page = Number(p); load(); } });
  el.querySelector('.pg').addEventListener('change', (e) => {
    if (e.target.dataset.pagesize !== undefined) { f.page_size = Number(e.target.value); localStorage.setItem('pageSize', f.page_size); f.page = 1; load(); }
  });

  bulk.addEventListener('change', async (e) => {
    if (e.target.dataset.bulkStatus === undefined || !e.target.value) return;
    try { await bulkAction('status', e.target.value); } catch (err) { toastError(err); }
  });
  bulk.addEventListener('click', async (e) => {
    const a = e.target.dataset.bulk;
    if (!a) return;
    const ids = [...selected];
    const rows = data.rows.filter((r) => selected.has(r.id));
    try {
      if (a === 'clear') { selected.clear(); load(); }
      else if (a === 'labels') openWindow('/assets/labels?ids=' + ids.join(','));
      else if (a === 'csv') download('/assets/export.csv?archived=all&ids=' + ids.join(','));
      else if (a === 'issue') issueDialog({ assets: rows.filter((r) => ['available', 'reserved'].includes(r.status)), onDone: () => { selected.clear(); load(); } });
      else if (a === 'transfer') transferDialog({ assets: rows.filter((r) => !['assigned', 'transit'].includes(r.status)), onDone: () => { selected.clear(); load(); } });
      else if (a === 'archive' || a === 'unarchive') await bulkAction(a);
      else if (a === 'delete') {
        if (await confirmDialog(`Trwale usunąć ${ids.length} pozycji wraz z historią? Zamiast tego możesz je zarchiwizować.`, { danger: true, ok: 'Usuń trwale' })) await bulkAction('delete');
      } else if (a === 'move') {
        formModal({
          title: `Przenieś ${ids.length} pozycji`, submitLabel: 'Przenieś',
          fields: [{ name: 'branch_id', label: 'Oddział', ref: 'branches', required: true }, { name: 'location_id', label: 'Lokalizacja', ref: 'locations', filterBy: 'branch_id' }],
          onSubmit: (d) => bulkAction('move', d),
        });
      } else if (a === 'category') {
        formModal({ title: 'Zmień kategorię', fields: [{ name: 'category_id', label: 'Kategoria', ref: 'categories', full: true }], onSubmit: (d) => bulkAction('category', d.category_id) });
      }
    } catch (err) { toastError(err); }
  });

  el.querySelector('.page-head').addEventListener('click', async (e) => {
    const a = e.target.closest('[data-act]')?.dataset.act;
    if (a === 'new') assetForm(null, { onSaved: (x) => (x.ids ? load() : (location.hash = '#/assets/' + x.id)) });
    if (a === 'export') { const q = { ...f }; delete q.page; delete q.page_size; download('/assets/export.csv' + qs(q)); }
    if (a === 'import') importDialog(load);
    if (a === 'cols') columnsDialog(load);
    if (a === 'clear') { location.hash = '#/assets'; }
  });
  el.querySelector('[data-act=clear]').onclick = () => { navigateClear(); };
  function navigateClear() { Object.assign(f, { q: '', status: '', category_id: '', branch_id: '', location_id: '', ownership: '', archived: '', employee_id: '', warranty: '', lease_ending: '', page: 1 }); list(el, { ...ctx, query: {} }); }

  await load();
}

function columnsDialog(onDone) {
  const vis = new Set(visibleColumns().map((c) => c.id));
  const m = modal({
    title: 'Widoczne kolumny',
    body: `<div class="stack">${COLUMNS.filter((c) => !c.always && (!c.finance || can('finance.view'))).map((c) => `<label class="row"><input type="checkbox" value="${c.id}" ${vis.has(c.id) ? 'checked' : ''}> ${esc(c.label)}</label>`).join('')}</div>`,
    actions: [
      { label: 'Domyślne', onClick: () => { localStorage.removeItem('assetCols'); onDone(); } },
      { label: 'Zastosuj', kind: 'primary', onClick: ({ body }) => { localStorage.setItem('assetCols', JSON.stringify([...body.querySelectorAll('input:checked')].map((i) => i.value))); onDone(); } },
    ],
  });
  return m;
}

function importDialog(onDone) {
  const m = modal({
    title: 'Import zasobów z CSV', size: 'wide',
    body: `<div class="stack">
      <p style="margin:0">Plik CSV (separator <b>;</b> lub <b>,</b>, kodowanie UTF-8) z nagłówkiem. Rozpoznawane kolumny — takie same jak w eksporcie:</p>
      <p class="small mono" style="margin:0">Nr inwentarzowy; Nazwa*; Kategoria; Producent; Model; Nr seryjny; Status; Oddział; Lokalizacja; Dostawca; Data zakupu; Cena zakupu; Nr faktury; Gwarancja do; Własność; Leasingodawca; Leasing od; Leasing do; Rata miesięczna; Uwagi</p>
      <ul class="small muted" style="margin:0"><li>Jeśli <b>Nr inwentarzowy</b> już istnieje — rekord zostanie zaktualizowany; puste = nadany automatycznie.</li>
      <li>Kategorie, oddziały, lokalizacje i dostawcy są dopasowywane po nazwie (brakujące mogą zostać utworzone).</li><li>Daty w formacie RRRR-MM-DD.</li></ul>
      <div class="row"><button class="btn" data-file>📂 Wybierz plik CSV</button><a class="btn ghost" href="/api/assets/export.csv?ids=none">⬇ Pobierz wzór</a><span class="fname muted"></span></div>
      <label class="row"><input type="checkbox" name="create_missing" checked> Twórz brakujące kategorie, oddziały, lokalizacje i dostawców</label>
      <div class="result"></div></div>`,
    actions: [
      { label: 'Zamknij' },
      { label: 'Sprawdź (bez zapisu)', onClick: () => run(true).then(() => false) },
      { label: 'Importuj', kind: 'primary', onClick: () => run(false).then((ok) => { if (ok) onDone(); return false; }) },
    ],
  });
  let csv = '';
  m.body.querySelector('[data-file]').onclick = async () => {
    const [file] = await pickFile({ accept: '.csv,text/csv,text/plain' });
    if (!file) return;
    csv = await readText(file);
    m.body.querySelector('.fname').textContent = `${file.name} (${csv.split(/\r?\n/).length - 1} wierszy)`;
  };
  async function run(dry) {
    if (!csv) { toast('Najpierw wybierz plik', 'error'); return false; }
    const r = await post('/assets/import', { csv, dry_run: dry, create_missing: m.body.querySelector('[name=create_missing]').checked });
    m.body.querySelector('.result').innerHTML = `<div class="alert ${r.errors.length ? 'warn' : 'info'}">${dry ? 'Test: ' : 'Zaimportowano: '}
      ${r.created} nowych, ${r.updated} do aktualizacji, ${r.errors.length} błędów
      ${r.errors.length ? `<ul class="small">${r.errors.slice(0, 30).map((e) => `<li>Wiersz ${e.row}: ${esc(e.error)}</li>`).join('')}</ul>` : ''}</div>`;
    if (!dry) toast('Import zakończony', 'ok');
    return !dry;
  }
}

// ---------- Szczegóły zasobu ----------
export async function detail(el, ctx) {
  const d = await get('/assets/' + ctx.params.id);
  const a = d.asset;
  const fin = can('finance.view');
  let custom = {};
  try { custom = JSON.parse(a.custom || '{}') || {}; } catch { /* */ }
  let catFields = [];
  try { catFields = JSON.parse(a.category_fields || '[]') || []; } catch { /* */ }
  const labelOf = (k) => catFields.find((f) => f.key === k)?.label || k;
  const active = d.assignments.find((s) => !s.returned_at);
  const openTicket = d.maintenance.find((m) => m.status === 'open');
  const transit = d.transfers.find((t) => t.status === 'in_transit');
  const tab = ctx.query.tab || 'assignments';
  const reload = () => detail(el, ctx);

  const prop = (label, value) => (value === null || value === undefined || value === '' || value === '—' ? '' : `<dt>${esc(label)}</dt><dd>${value}</dd>`);
  el.innerHTML = `
  <div class="breadcrumb"><a href="#/assets">Zasoby</a> / ${esc(a.category_name || 'bez kategorii')}</div>
  <div class="page-head">
    <div><h1><span class="tag">${esc(a.tag)}</span> · ${esc(a.name)}</h1>
      <div class="row" style="margin-top:6px">${statusBadge(a.status)} ${conditionBadge(a.condition_state)} ${a.archived ? '<span class="badge">w archiwum</span>' : ''}</div></div>
    <div class="actions">
      ${can('assignments.write') && ['available', 'reserved'].includes(a.status) && !a.archived ? '<button class="btn primary" data-act="issue">🤝 Wydaj</button>' : ''}
      ${can('assignments.write') && active ? '<button class="btn primary" data-act="return">↩ Przyjmij zwrot</button>' : ''}
      ${can('transfers.write') && transit ? '<button class="btn" data-act="receive">📥 Odbierz transfer</button>' : ''}
      ${can('assets.write') || can('finance.write') ? '<button class="btn" data-act="edit">✏️ Edytuj</button>' : ''}
      <button class="btn" data-act="more">⋯ Więcej</button>
    </div></div>

  <div class="grid" style="grid-template-columns:minmax(0,2fr) minmax(260px,1fr)">
    <div class="card"><div class="card-body"><dl class="props">
      ${prop('Kategoria', a.category_name ? `${esc(a.category_icon || '')} ${esc(a.category_name)}` : '')}
      ${prop('Producent', esc(a.manufacturer))}${prop('Model', esc(a.model))}${prop('Nr seryjny', a.serial ? `<span class="mono">${esc(a.serial)}</span>` : '')}
      ${Object.entries(custom).map(([k, v]) => prop(labelOf(k), esc(v))).join('')}
      ${prop('Oddział', esc(a.branch_name))}${prop('Lokalizacja', esc(a.location_name))}
      ${prop('Pracownik', a.employee_id ? `<a href="#/employees/${a.employee_id}">${esc(a.employee_name)}</a>${a.employee_department ? ` <span class="muted">(${esc(a.employee_department)})</span>` : ''}` : '')}
      ${active ? prop('Termin zwrotu', dueBadge(active.due_at)) : ''}
      ${prop('Dostawca', esc(a.supplier_name))}${prop('Data zakupu', a.purchase_date ? date(a.purchase_date) : '')}
      ${fin ? prop('Cena zakupu', a.purchase_price != null ? money(a.purchase_price) : '') + prop('Nr faktury', esc(a.invoice_no)) : ''}
      ${prop('Gwarancja do', a.warranty_until ? expiryBadge(a.warranty_until, Number(state.settings.warranty_alert_days) || 30) : '')}
      ${prop('Własność', esc(OWNERSHIP[a.ownership] || a.ownership))}
      ${a.ownership === 'leased' || a.ownership === 'rented' ? prop('Leasingodawca', esc(a.lessor_name)) + prop('Umowa', fin ? esc(a.lease_contract) : '') + prop('Okres umowy', `${date(a.lease_start)} – ${a.lease_end ? expiryBadge(a.lease_end, Number(state.settings.lease_alert_days) || 60) : '—'}`) + (fin ? prop('Rata miesięczna', money(a.lease_monthly)) : '') : ''}
      ${prop('Ostatnia inwentaryzacja', a.last_audit_at ? datetime(a.last_audit_at) : '<span class="muted">nigdy</span>')}
      ${prop('Uwagi', a.notes ? esc(a.notes).replace(/\n/g, '<br>') : '')}
      ${prop('Utworzono', datetime(a.created_at))}${prop('Zmieniono', datetime(a.updated_at))}
    </dl></div></div>
    <div class="stack">
      <div class="card"><div class="card-body center">
        <img class="qr-img" src="/api/assets/${a.id}/qr.svg" alt="Kod QR ${esc(a.tag)}">
        <div class="tag" style="margin-top:6px">${esc(a.tag)}</div>
        <div class="row" style="justify-content:center;margin-top:10px"><button class="btn sm" data-act="label">🏷️ Drukuj etykietę</button></div>
      </div></div>
      ${openTicket ? `<div class="alert warn">🔧 Otwarte zgłoszenie serwisowe: <b>${esc(openTicket.title)}</b> (od ${date(openTicket.opened_at)})</div>` : ''}
      ${transit ? `<div class="alert info">🚚 W transporcie do: <b>${esc(transit.to_branch_name)}</b> (wysłano ${date(transit.sent_at)})</div>` : ''}
    </div>
  </div>

  <div class="card" style="margin-top:16px"><div class="card-body">
    <div class="tabs">
      ${[['assignments', 'Historia wydań', d.assignments.length], ['maintenance', 'Serwis', d.maintenance.length], ['transfers', 'Transfery', d.transfers.length],
    ['audits', 'Inwentaryzacje', d.audits.length], ['files', 'Załączniki', d.attachments.length], ['activity', 'Dziennik zmian', d.activity.length]]
    .map(([k, l, n]) => `<a data-tab="${k}" class="${tab === k ? 'active' : ''}">${l}<span class="n">${n}</span></a>`).join('')}
    </div>
    <div class="tab-body"></div>
  </div></div>`;

  const body = el.querySelector('.tab-body');
  const tabs = {
    assignments: () => renderTable([
      { key: 'employee_name', label: 'Pracownik', render: (s) => s.employee_id ? `<a href="#/employees/${s.employee_id}">${esc(s.employee_name)}</a>` : '—' },
      { key: 'issued_at', label: 'Wydano', render: (s) => date(s.issued_at) },
      { key: 'due_at', label: 'Termin / zwrot', render: (s) => dueBadge(s.due_at, s.returned_at) },
      { key: 'cond', label: 'Stan wyd. → zwr.', render: (s) => `${esc(CONDITION[s.condition_out] || '—')} → ${esc(CONDITION[s.condition_in] || '—')}` },
      { key: 'by', label: 'Obsłużył', render: (s) => `<span class="small">${esc(s.issued_by || '')}${s.returned_by ? ' / ' + esc(s.returned_by) : ''}</span>`, hideSm: true },
      { key: 'p', label: 'Protokoły', render: (s) => `<a href="/api/assignments/protocol?ids=${s.id}" target="_blank">wydania</a>${s.returned_at ? ` · <a href="/api/assignments/protocol?type=return&ids=${s.id}" target="_blank">zwrotu</a>` : ''}` },
    ], d.assignments, { empty: 'Zasób nie był jeszcze wydawany' }),
    maintenance: () => `${can('maintenance.write') ? '<div class="row" style="margin-bottom:10px"><button class="btn sm" data-act="ticket">＋ Nowe zgłoszenie</button></div>' : ''}` + renderTable([
      { key: 'title', label: 'Zgłoszenie', render: (m) => `<b>${esc(m.title)}</b><div class="small muted">${esc(MAINT_KIND[m.kind] || m.kind)}${m.supplier_name ? ' · ' + esc(m.supplier_name) : ''}</div>` },
      { key: 'opened_at', label: 'Okres', render: (m) => `${date(m.opened_at)} – ${m.closed_at ? date(m.closed_at) : '…'}` },
      { key: 'status', label: 'Status', render: (m) => (m.status === 'open' ? '<span class="badge warn">otwarte</span>' : '<span class="badge ok">zamknięte</span>') },
      ...(fin ? [{ key: 'cost', label: 'Koszt', cls: 'num', render: (m) => money(m.cost) }] : []),
      { key: 'resolution', label: 'Rozwiązanie', render: (m) => esc(m.resolution || ''), hideSm: true },
      { key: 'x', label: '', render: (m) => (m.status === 'open' && can('maintenance.write') ? `<button class="btn sm" data-close-ticket="${m.id}">Zamknij</button>` : '') },
    ], d.maintenance, { empty: 'Brak historii serwisowej' }),
    transfers: () => renderTable([
      { key: 'batch_no', label: 'Nr', render: (t) => `<span class="mono small">${esc(t.batch_no)}</span>` },
      { key: 'route', label: 'Trasa', render: (t) => `${esc(t.from_branch_name || '—')} → <b>${esc(t.to_branch_name || '—')}</b>` },
      { key: 'sent_at', label: 'Wysłano', render: (t) => date(t.sent_at) },
      { key: 'received_at', label: 'Zakończono', render: (t) => date(t.received_at) },
      { key: 'status', label: 'Status', render: (t) => ({ in_transit: '<span class="badge info">w drodze</span>', completed: '<span class="badge ok">dostarczono</span>', cancelled: '<span class="badge">anulowano</span>' }[t.status]) },
      { key: 'carrier', label: 'Przewoźnik', render: (t) => esc([t.carrier, t.tracking_no].filter(Boolean).join(' · ')), hideSm: true },
    ], d.transfers, { empty: 'Brak transferów' }),
    audits: () => renderTable([
      { key: 'audit_name', label: 'Inwentaryzacja', render: (x) => `<a href="#/audits/${x.audit_id}">${esc(x.audit_name)}</a>` },
      { key: 'r', label: 'Wynik', render: (x) => (x.found ? '<span class="badge ok">znaleziono</span>' : x.audit_status === 'open' ? '<span class="badge">oczekuje</span>' : '<span class="badge danger">brak</span>') + (!x.expected ? ' <span class="badge warn">spoza zakresu</span>' : '') },
      { key: 'scanned_at', label: 'Zeskanowano', render: (x) => datetime(x.scanned_at) },
    ], d.audits, { empty: 'Zasób nie był jeszcze inwentaryzowany' }),
    files: () => '<div class="att"></div>',
    activity: () => `<ul class="timeline">${d.activity.map((x) => `<li><div>${esc(x.summary || ACTIONS[x.action])}</div><div class="when">${esc(x.user_name)} · ${datetime(x.at)}</div></li>`).join('') || '<div class="muted">Brak wpisów</div>'}</ul>`,
  };
  const showTab = (k) => {
    body.innerHTML = (tabs[k] || tabs.assignments)();
    el.querySelectorAll('[data-tab]').forEach((t) => t.classList.toggle('active', t.dataset.tab === k));
    history.replaceState(null, '', `#/assets/${a.id}${k !== 'assignments' ? '?tab=' + k : ''}`);
    if (k === 'files') attachmentsPanel(body.querySelector('.att'), 'assets', a.id);
  };
  el.querySelector('.tabs').addEventListener('click', (e) => { const t = e.target.closest('[data-tab]'); if (t) showTab(t.dataset.tab); });
  body.addEventListener('click', (e) => {
    const id = e.target.dataset.closeTicket;
    if (id) closeMaintenanceDialog({ ...d.maintenance.find((m) => m.id === id), tag: a.tag }, { onDone: reload });
    if (e.target.dataset.act === 'ticket') maintenanceDialog({ asset: a, onDone: reload });
  });
  showTab(tab);

  el.querySelector('.page-head').addEventListener('click', (e) => {
    const act = e.target.closest('[data-act]')?.dataset.act;
    if (act === 'edit') assetForm(a, { onSaved: reload });
    if (act === 'issue') issueDialog({ assets: [a], onDone: reload });
    if (act === 'return') returnDialog([{ ...active, tag: a.tag, asset_name: a.name }], { onDone: reload });
    if (act === 'receive') post('/transfers/receive', { ids: [transit.id] }).then(() => { toast('Odebrano', 'ok'); reload(); }).catch(toastError);
    if (act === 'more') moreMenu(a, reload, active);
  });
  el.querySelector('[data-act=label]').onclick = () => openWindow('/assets/labels?ids=' + a.id);
}

function moreMenu(a, reload, active) {
  const items = [
    can('maintenance.write') && ['🔧 Zgłoś do serwisu', () => maintenanceDialog({ asset: a, onDone: reload })],
    can('transfers.write') && !['assigned', 'transit'].includes(a.status) && ['🚚 Transfer do innego oddziału', () => transferDialog({ assets: [a], onDone: reload })],
    ['🏷️ Drukuj etykietę QR', () => openWindow('/assets/labels?ids=' + a.id)],
    active && ['📄 Protokół wydania', () => openWindow('/assignments/protocol?ids=' + active.id)],
    can('assets.write') && ['📑 Duplikuj (kopia z nowym numerem)', async () => { const c = await post(`/assets/${a.id}/duplicate`); toast(`Utworzono ${c.tag}`, 'ok'); location.hash = '#/assets/' + c.id; }],
    can('assets.write') && !['assigned', 'transit'].includes(a.status) && [a.archived ? '📤 Przywróć z archiwum' : '🗄 Przenieś do archiwum', async () => { await put('/assets/' + a.id, { archived: !a.archived }); toast('Zapisano', 'ok'); reload(); }],
    can('assets.delete') && ['🗑 Usuń trwale', async () => {
      if (!(await confirmDialog(`Trwale usunąć <b>${esc(a.tag)}</b> wraz z całą historią? Tej operacji nie można cofnąć.`, { danger: true, ok: 'Usuń' }))) return;
      await del('/assets/' + a.id); toast('Usunięto', 'ok'); location.hash = '#/assets';
    }],
  ].filter(Boolean);
  const m = modal({ title: 'Akcje', body: `<div class="stack">${items.map(([l], i) => `<button class="btn" style="width:100%" data-i="${i}">${l}</button>`).join('')}</div>` });
  m.body.addEventListener('click', async (e) => {
    const i = e.target.dataset.i;
    if (i === undefined) return;
    m.close();
    try { await items[i][1](); } catch (err) { toastError(err); }
  });
}
