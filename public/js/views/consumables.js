// Materiały eksploatacyjne i magazyn.
import { state, get, post, put, del, esc, can, qs, num, money, datetime, download, invalidateLookups, loadLookups } from '../core.js';
import { renderTable, debounce, options, formModal, confirmDialog, toast, toastError, modal } from '../ui.js';

const FIELDS = () => [
  { name: 'name', label: 'Nazwa', required: true, full: true },
  { name: 'sku', label: 'Kod / SKU / EAN' }, { name: 'group_name', label: 'Grupa', list: () => state.lookups.groups },
  { name: 'unit', label: 'Jednostka', default: 'szt.', list: ['szt.', 'opak.', 'ryza', 'kg', 'l', 'm', 'kpl.'] },
  { name: 'min_quantity', label: 'Stan minimalny (alert)', type: 'number', min: 0 },
  { name: 'unit_price', label: 'Cena jednostkowa', type: 'number', step: '0.01', min: 0 },
  { name: 'supplier_id', label: 'Dostawca', ref: 'suppliers' },
  { name: 'branch_id', label: 'Oddział', ref: 'branches' }, { name: 'location_id', label: 'Lokalizacja', ref: 'locations', filterBy: 'branch_id' },
  { name: 'notes', label: 'Uwagi', type: 'textarea' },
];

export async function render(el, ctx) {
  const f = { q: '', branch_id: '', group_name: '', low: '', ...ctx.query };
  const w = can('consumables.write');
  const fin = can('finance.view');
  let rows = [];
  el.innerHTML = `
  <div class="page-head"><div><h1>Materiały eksploatacyjne</h1><div class="muted">Tonery, akcesoria, kable i inne materiały liczone ilościowo</div></div>
    <div class="actions">${w ? '<button class="btn primary" data-act="new">＋ Dodaj materiał</button>' : ''}<button class="btn" data-act="csv">⬇ CSV</button></div></div>
  <div class="card">
    <div class="toolbar">
      <input type="search" name="q" placeholder="Szukaj: nazwa, kod, grupa" value="${esc(f.q)}">
      <select name="group_name">${options(state.lookups.groups.map((g) => [g, g]), f.group_name, 'Wszystkie grupy')}</select>
      <select name="branch_id">${options(state.lookups.branches, f.branch_id, 'Wszystkie oddziały')}</select>
      <label class="row small"><input type="checkbox" name="low" ${f.low ? 'checked' : ''}> tylko poniżej minimum</label>
      <span class="grow"></span><span class="sum muted"></span>
    </div><div class="tbl"></div></div>`;
  const tbl = el.querySelector('.tbl');

  async function load() {
    const all = await get('/consumables' + qs({ q: f.q, branch_id: f.branch_id, group_name: f.group_name }));
    if (!ctx.isCurrent()) return;
    rows = f.low ? all.filter((r) => r.low) : all;
    if (fin) el.querySelector('.sum').textContent = `Wartość stanu: ${money(rows.reduce((s, r) => s + (r.quantity || 0) * (r.unit_price || 0), 0))}`;
    tbl.innerHTML = renderTable([
      { key: 'name', label: 'Materiał', render: (r) => `<b>${esc(r.name)}</b><div class="small muted">${esc([r.sku, r.group_name].filter(Boolean).join(' · '))}</div>` },
      { key: 'quantity', label: 'Stan', cls: 'num', render: (r) => `<span class="badge ${r.quantity <= 0 ? 'danger' : r.low ? 'warn' : 'ok'}" style="font-size:13px">${num(r.quantity, 2)} ${esc(r.unit || '')}</span>` },
      { key: 'min_quantity', label: 'Minimum', cls: 'num', render: (r) => num(r.min_quantity, 2), hideSm: true },
      ...(fin ? [{ key: 'unit_price', label: 'Cena jedn.', cls: 'num', render: (r) => money(r.unit_price), hideSm: true }] : []),
      { key: 'branch_name', label: 'Miejsce', render: (r) => esc([r.branch_name, r.location_name].filter(Boolean).join(' / ') || '—'), hideSm: true },
      { key: 'x', label: '', render: (r) => `<div class="row" style="justify-content:flex-end;flex-wrap:nowrap">
        ${w ? `<button class="btn sm" data-in="${r.id}" title="Przyjęcie">＋</button><button class="btn sm" data-out="${r.id}" title="Wydanie">−</button>` : ''}
        <button class="btn sm ghost" data-hist="${r.id}" title="Historia ruchów">🕓</button>
        ${w ? `<button class="btn sm ghost" data-edit="${r.id}" title="Edytuj">✏️</button><button class="btn sm ghost danger" data-del="${r.id}" title="Usuń">🗑</button>` : ''}</div>` },
    ], rows, { empty: f.low ? 'Wszystkie stany powyżej minimum 🎉' : 'Brak materiałów', emptyIcon: '🧰' });
  }

  function move(item, kind) {
    const label = { in: 'Przyjęcie na stan', out: 'Wydanie ze stanu', adjust: 'Korekta stanu (spis)' }[kind];
    formModal({
      title: `${label}: ${item.name}`, submitLabel: 'Zapisz',
      fields: [
        { type: 'html', html: `<div class="muted">Aktualny stan: <b>${num(item.quantity, 2)} ${esc(item.unit || '')}</b></div>` },
        { name: 'kind', label: 'Operacja', type: 'select', options: [['in', 'Przyjęcie (+)'], ['out', 'Wydanie (−)'], ['adjust', 'Korekta — ustaw stan na']], default: kind, required: true, emptyLabel: ' ' },
        { name: 'quantity', label: 'Ilość', type: 'number', min: 0, required: true, default: kind === 'adjust' ? item.quantity : 1 },
        { name: 'employee_id', label: 'Dla pracownika', ref: 'employees', hint: 'Opcjonalnie, przy wydaniu' },
        { name: 'note', label: 'Uwagi (np. nr faktury, cel)', type: 'textarea', rows: 2 },
      ],
      onSubmit: async (d) => { await post(`/consumables/${item.id}/move`, d); toast('Zapisano ruch magazynowy', 'ok'); load(); },
    });
  }

  function edit(row) {
    formModal({
      title: row ? `Edycja: ${row.name}` : 'Nowy materiał', values: row || {},
      fields: [...FIELDS(), ...(!row ? [{ name: 'initial', label: 'Stan początkowy', type: 'number', min: 0 }] : [])],
      onSubmit: async (d) => {
        const initial = Number(d.initial || 0);
        delete d.initial;
        const saved = row ? await put('/consumables/' + row.id, d) : await post('/consumables', d);
        if (!row && initial > 0) await post(`/consumables/${saved.id}/move`, { kind: 'in', quantity: initial, note: 'Stan początkowy' });
        toast('Zapisano', 'ok');
        invalidateLookups(); await loadLookups();
        load();
      },
    });
  }

  async function history(item) {
    const list = await get(`/consumables/${item.id}/movements`);
    modal({
      title: `Historia ruchów: ${item.name}`, size: 'wide',
      body: renderTable([
        { key: 'created_at', label: 'Data', render: (m) => datetime(m.created_at) },
        { key: 'kind', label: 'Operacja', render: (m) => ({ in: '<span class="badge ok">przyjęcie</span>', out: '<span class="badge warn">wydanie</span>', adjust: '<span class="badge">korekta</span>' }[m.kind]) },
        { key: 'delta', label: 'Zmiana', cls: 'num', render: (m) => `${m.delta > 0 ? '+' : ''}${num(m.delta, 2)}` },
        { key: 'quantity_after', label: 'Stan po', cls: 'num', render: (m) => num(m.quantity_after, 2) },
        { key: 'employee_name', label: 'Pracownik', render: (m) => esc(m.employee_name || '') },
        { key: 'note', label: 'Uwagi', render: (m) => `${esc(m.note || '')}<div class="small muted">${esc(m.created_by || '')}</div>` },
      ], list, { empty: 'Brak ruchów' }),
    });
  }

  tbl.addEventListener('click', async (e) => {
    const get_ = (k) => rows.find((r) => r.id === e.target.closest(`[data-${k}]`)?.dataset[k]);
    try {
      if (get_('in')) move(get_('in'), 'in');
      else if (get_('out')) move(get_('out'), 'out');
      else if (get_('hist')) await history(get_('hist'));
      else if (get_('edit')) edit(get_('edit'));
      else if (get_('del')) {
        const r = get_('del');
        if (await confirmDialog(`Usunąć „${esc(r.name)}” wraz z historią ruchów?`, { danger: true, ok: 'Usuń' })) { await del('/consumables/' + r.id); toast('Usunięto', 'ok'); load(); }
      }
    } catch (err) { toastError(err); }
  });
  el.querySelector('.toolbar').addEventListener('change', (e) => {
    const n = e.target.name;
    if (n === 'low') f.low = e.target.checked ? '1' : '';
    else if (n && n !== 'q') f[n] = e.target.value;
    load();
  });
  el.querySelector('[name=q]').addEventListener('input', debounce((e) => { f.q = e.target.value; load(); }, 250));
  el.querySelector('.page-head').addEventListener('click', (e) => {
    const a = e.target.closest('[data-act]')?.dataset.act;
    if (a === 'new') edit(null);
    if (a === 'csv') download('/consumables' + qs({ ...f, format: 'csv' }));
  });
  await load();
}
