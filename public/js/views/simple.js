// Proste listy CRUD: pracownicy, oddziały, lokalizacje, kategorie, dostawcy, licencje, użytkownicy.
import { state, get, post, put, del, esc, safeColor, can, qs, date, datetime, money, num, expiryBadge, SUPPLIER_KIND, BILLING, invalidateLookups, loadLookups, download } from '../core.js';
import { renderTable, bindTable, debounce, options, formModal, confirmDialog, toast, toastError, modal, renderFields, readForm } from '../ui.js';

const yes = (v) => (v ? '✔' : '');

const CONFIGS = {
  employees: {
    title: 'Pracownicy', subtitle: 'Osoby, którym wydawany jest sprzęt', endpoint: '/employees', perm: 'dictionaries.write', csv: true,
    newLabel: 'Dodaj pracownika', rowLink: (r) => '#/employees/' + r.id,
    filters: () => [
      ['branch_id', options(state.lookups.branches, '', 'Wszystkie oddziały')],
      ['department', options(state.lookups.departments.map((d) => [d, d]), '', 'Wszystkie działy')],
      ['active', options([['1', 'Aktywni'], ['0', 'Nieaktywni']], '1', 'Wszyscy')],
    ],
    defaults: { active: '1' },
    columns: [
      { key: 'full_name', label: 'Imię i nazwisko', render: (r) => `<b>${esc(r.last_name)} ${esc(r.first_name)}</b>${!r.active ? ' <span class="badge">nieaktywny</span>' : ''}<div class="small muted">${esc(r.job_title || '')}</div>` },
      { key: 'department', label: 'Dział' },
      { key: 'branch_name', label: 'Oddział', hideSm: true },
      { key: 'email', label: 'E-mail', render: (r) => (r.email ? `<a href="mailto:${esc(r.email)}">${esc(r.email)}</a>` : ''), hideSm: true },
      { key: 'phone', label: 'Telefon', hideSm: true },
      { key: 'asset_count', label: 'Sprzęt', cls: 'num', render: (r) => (r.asset_count ? `<span class="badge primary">${r.asset_count}</span>` : '—') },
    ],
    fields: () => [
      { name: 'first_name', label: 'Imię', required: true }, { name: 'last_name', label: 'Nazwisko', required: true },
      { name: 'email', label: 'E-mail', type: 'email' }, { name: 'phone', label: 'Telefon', type: 'tel' },
      { name: 'department', label: 'Dział', list: () => state.lookups.departments }, { name: 'job_title', label: 'Stanowisko' },
      { name: 'employee_no', label: 'Nr ewidencyjny' }, { name: 'branch_id', label: 'Oddział', ref: 'branches' },
      { name: 'active', label: 'Aktywny', type: 'checkbox', default: true }, { name: 'notes', label: 'Uwagi', type: 'textarea' },
    ],
    label: (r) => `${r.first_name} ${r.last_name}`,
  },
  branches: {
    title: 'Oddziały', subtitle: 'Siedziby i oddziały firmy', endpoint: '/branches', perm: 'dictionaries.write', newLabel: 'Dodaj oddział',
    columns: [
      { key: 'name', label: 'Nazwa', render: (r) => `<b>${esc(r.name)}</b> ${r.is_hq ? '<span class="badge primary">centrala</span>' : ''}` },
      { key: 'code', label: 'Kod' }, { key: 'city', label: 'Miasto' }, { key: 'address', label: 'Adres', hideSm: true },
      { key: 'location_count', label: 'Lokalizacje', cls: 'num', render: (r) => `<a href="#/locations?branch_id=${r.id}">${r.location_count}</a>` },
      { key: 'asset_count', label: 'Zasoby', cls: 'num', render: (r) => `<a href="#/assets?branch_id=${r.id}">${r.asset_count}</a>` },
    ],
    fields: () => [
      { name: 'name', label: 'Nazwa', required: true }, { name: 'code', label: 'Kod (skrót)' },
      { name: 'city', label: 'Miasto' }, { name: 'address', label: 'Adres' }, { name: 'phone', label: 'Telefon' },
      { name: 'is_hq', label: 'Centrala', type: 'checkbox' }, { name: 'notes', label: 'Uwagi', type: 'textarea' },
    ],
  },
  locations: {
    title: 'Lokalizacje', subtitle: 'Pomieszczenia, magazyny, piętra w oddziałach', endpoint: '/locations', perm: 'dictionaries.write', newLabel: 'Dodaj lokalizację',
    filters: () => [['branch_id', options(state.lookups.branches, '', 'Wszystkie oddziały')]],
    columns: [
      { key: 'name', label: 'Nazwa', render: (r) => `<b>${esc(r.name)}</b>` }, { key: 'branch_name', label: 'Oddział' }, { key: 'floor', label: 'Piętro' },
      { key: 'asset_count', label: 'Zasoby', cls: 'num', render: (r) => `<a href="#/assets?location_id=${r.id}&branch_id=${r.branch_id}">${r.asset_count}</a>` },
      { key: 'notes', label: 'Uwagi', hideSm: true },
    ],
    fields: () => [
      { name: 'name', label: 'Nazwa', required: true }, { name: 'branch_id', label: 'Oddział', ref: 'branches', required: true },
      { name: 'floor', label: 'Piętro / strefa' }, { name: 'notes', label: 'Uwagi', type: 'textarea' },
    ],
  },
  categories: {
    title: 'Kategorie', subtitle: 'Rodzaje zasobów, prefiksy numerów i pola dodatkowe', endpoint: '/categories', perm: 'dictionaries.write', newLabel: 'Dodaj kategorię',
    columns: [
      { key: 'name', label: 'Nazwa', render: (r) => `<span class="dot" style="background:${safeColor(r.color)}"></span> ${esc(r.icon || '')} <b>${esc(r.name)}</b>` },
      { key: 'prefix', label: 'Prefiks nr', render: (r) => `<span class="mono">${esc(r.prefix || '—')}</span>` },
      { key: 'fields', label: 'Pola dodatkowe', render: (r) => { try { return esc(JSON.parse(r.fields || '[]').map((f) => f.label).join(', ')) || '—'; } catch { return '—'; } }, hideSm: true },
      { key: 'depreciation_months', label: 'Amortyzacja', render: (r) => (r.depreciation_months ? `${r.depreciation_months} mies.` : '—'), hideSm: true },
      { key: 'asset_count', label: 'Zasoby', cls: 'num', render: (r) => `<a href="#/assets?category_id=${r.id}">${r.asset_count}</a>` },
    ],
    fields: () => [
      { name: 'name', label: 'Nazwa', required: true }, { name: 'prefix', label: 'Prefiks numeru inwentarzowego', placeholder: 'np. LAP', hint: 'Numery: PREFIKS-00001' },
      { name: 'icon', label: 'Ikona (emoji)', placeholder: '💻' }, { name: 'color', label: 'Kolor', type: 'color', default: '#3b82f6' },
      { name: 'depreciation_months', label: 'Okres amortyzacji (miesiące)', type: 'number', min: 0, step: 1, hint: 'Do raportu amortyzacji' },
      { type: 'html', html: '<div class="fields-editor"></div>' },
      { name: 'notes', label: 'Uwagi', type: 'textarea' },
    ],
    afterRender: (form, row) => fieldsEditor(form.querySelector('.fields-editor'), row?.fields),
    transform: (d, form) => ({ ...d, fields: form._fields() }),
  },
  suppliers: {
    title: 'Dostawcy i kontrahenci', subtitle: 'Sprzedawcy, leasingodawcy, serwisy, producenci', endpoint: '/suppliers', perm: 'suppliers.write', newLabel: 'Dodaj kontrahenta',
    filters: () => [['kind', options(Object.entries(SUPPLIER_KIND), '', 'Każdy rodzaj')]],
    columns: [
      { key: 'name', label: 'Nazwa', render: (r) => `<b>${esc(r.name)}</b><div class="small muted">${esc(r.contact_person || '')}</div>` },
      { key: 'kind', label: 'Rodzaj', render: (r) => esc(SUPPLIER_KIND[r.kind] || r.kind || '—') },
      { key: 'tax_id', label: 'NIP', hideSm: true },
      { key: 'email', label: 'Kontakt', render: (r) => [r.email && `<a href="mailto:${esc(r.email)}">${esc(r.email)}</a>`, esc(r.phone || '')].filter(Boolean).join('<br>'), hideSm: true },
      { key: 'asset_count', label: 'Zasoby', cls: 'num' },
    ],
    fields: () => [
      { name: 'name', label: 'Nazwa', required: true }, { name: 'kind', label: 'Rodzaj', type: 'select', options: Object.entries(SUPPLIER_KIND) },
      { name: 'tax_id', label: 'NIP' }, { name: 'contact_person', label: 'Osoba kontaktowa' }, { name: 'email', label: 'E-mail', type: 'email' },
      { name: 'phone', label: 'Telefon' }, { name: 'address', label: 'Adres' }, { name: 'website', label: 'Strona www' },
      { name: 'notes', label: 'Uwagi', type: 'textarea' },
    ],
  },
  licenses: {
    title: 'Licencje', subtitle: 'Oprogramowanie, subskrypcje, stanowiska, przypisania i ważność', endpoint: '/licenses', perm: 'licenses.write', newLabel: 'Dodaj licencję', csv: true,
    extraAction: { icon: '👥', title: 'Przypisania (pracownicy / sprzęt)', run: (row, reload) => licenseAssignments(row, reload) },
    columns: [
      { key: 'name', label: 'Nazwa', render: (r) => `<b>${esc(r.name)}</b><div class="small muted">${esc(r.supplier_name || '')}</div>` },
      { key: 'seats', label: 'Wykorzystanie', render: (r) => {
        const used = r.assigned_count || r.seats_used || 0;
        if (!r.seats) return r.assigned_count ? `${r.assigned_count} przypisań` : '—';
        const pct = Math.min(100, Math.round((used / r.seats) * 100));
        return `<div class="row" style="flex-wrap:nowrap"><div class="progress" style="width:90px"><div style="width:${pct}%;background:${pct >= 100 ? 'var(--danger)' : pct > 85 ? 'var(--warn)' : 'var(--ok)'}"></div></div><span class="small">${used}/${r.seats}</span></div>`;
      } },
      { key: 'valid_until', label: 'Ważna do', render: (r) => (r.valid_until ? expiryBadge(r.valid_until, 60) : '<span class="muted">bezterminowo</span>') },
      { key: 'cost', label: 'Koszt', cls: 'num', render: (r) => (r.cost != null ? `${money(r.cost)}<div class="small muted">${esc(BILLING[r.billing] || '')}</div>` : '—'), finance: true },
      { key: 'license_key', label: 'Klucz', render: (r) => (r.license_key ? `<span class="mono small" title="${esc(r.license_key)}">${esc(r.license_key.slice(0, 8))}…</span>` : ''), hideSm: true },
    ],
    fields: () => [
      { name: 'name', label: 'Nazwa', required: true, full: true }, { name: 'supplier_id', label: 'Dostawca / producent', ref: 'suppliers' },
      { name: 'license_key', label: 'Klucz / nr licencji' }, { name: 'seats', label: 'Liczba stanowisk', type: 'number', min: 0, step: 1 },
      { name: 'seats_used', label: 'Wykorzystane stanowiska', type: 'number', min: 0, step: 1, hint: 'Gdy używasz przypisań (👥), liczy się automatycznie' }, { name: 'valid_from', label: 'Ważna od', type: 'date' },
      { name: 'valid_until', label: 'Ważna do', type: 'date', hint: 'Puste = bezterminowo' }, { name: 'cost', label: 'Koszt', type: 'number', step: '0.01' },
      { name: 'billing', label: 'Rozliczenie', type: 'select', options: Object.entries(BILLING) }, { name: 'notes', label: 'Uwagi', type: 'textarea' },
    ],
  },
  users: {
    title: 'Użytkownicy', subtitle: 'Konta logowania i role', endpoint: '/users', perm: 'users.manage', newLabel: 'Dodaj użytkownika', noSearch: true,
    columns: [
      { key: 'name', label: 'Użytkownik', render: (r) => `<b>${esc(r.name)}</b>${r.id === state.user.id ? ' <span class="badge primary">to Ty</span>' : ''}<div class="small muted">${esc(r.email)}</div>` },
      { key: 'role_label', label: 'Rola' },
      { key: 'active', label: 'Status', render: (r) => (r.active ? '<span class="badge ok">aktywny</span>' : '<span class="badge danger">zablokowany</span>') },
      { key: 'last_login_at', label: 'Ostatnie logowanie', render: (r) => datetime(r.last_login_at) },
    ],
    fields: (row) => [
      { name: 'name', label: 'Imię i nazwisko', required: true }, { name: 'email', label: 'E-mail (login)', type: 'email', required: true },
      { name: 'role', label: 'Rola', type: 'select', options: state.lookups.roles.map((r) => [r.id, r.name]), required: true, default: 'viewer' },
      { name: 'branch_id', label: 'Oddział', ref: 'branches' },
      { name: 'password', label: row ? 'Nowe hasło (puste = bez zmian)' : 'Hasło (min. 8 znaków)', type: 'password', required: !row, autocomplete: 'new-password' },
      { name: 'active', label: 'Konto aktywne', type: 'checkbox', default: true },
      { type: 'html', html: `<div class="small muted"><b>Role:</b> Administrator — wszystko · Kierownik / IT — pełna obsługa sprzętu bez administracji ·
        Księgowość — podgląd, finanse, dostawcy, licencje · Inwentaryzator — podgląd i skanowanie w spisach · Podgląd — tylko odczyt</div>` },
    ],
    transform: (d) => { if (!d.password) delete d.password; return d; },
    label: (r) => r.email,
  },
};

async function licenseAssignments(lic, reload) {
  const w = can('licenses.write');
  const m = modal({ title: `Przypisania: ${lic.name}`, size: 'wide', body: '<div class="la"></div>' });
  const box = m.body.querySelector('.la');
  const draw = async () => {
    const list = await get(`/licenses/${lic.id}/assignments`);
    box.innerHTML = `<p class="muted" style="margin-top:0">Wykorzystane: <b>${list.length}</b>${lic.seats ? ` z ${lic.seats} stanowisk` : ''}</p>
      ${w ? `<form class="form" style="margin-bottom:14px">${renderFields([
    { name: 'employee_id', label: 'Pracownik', ref: 'employees' },
    { name: 'asset_id', label: 'Sprzęt', type: 'select', options: [] },
    { name: 'note', label: 'Uwagi', full: true },
  ])}<div class="field full"><button class="btn primary" style="align-self:flex-start">＋ Przypisz</button></div></form>` : ''}
      ${renderTable([
    { key: 'employee_name', label: 'Pracownik', render: (x) => (x.employee_id ? `<a href="#/employees/${x.employee_id}">${esc(x.employee_name)}</a>` : '—') },
    { key: 'asset_tag', label: 'Sprzęt', render: (x) => (x.asset_id ? `<a class="tag" href="#/assets/${x.asset_id}">${esc(x.asset_tag)}</a> ${esc(x.asset_name)}` : '—') },
    { key: 'assigned_at', label: 'Od', render: (x) => date(x.assigned_at) },
    { key: 'note', label: 'Uwagi' },
    ...(w ? [{ key: '_x', label: '', render: (x) => `<button class="btn sm ghost danger" data-unassign="${x.id}">Odbierz</button>` }] : []),
  ], list, { empty: 'Licencja nie jest jeszcze nikomu przypisana' })}`;
    const form = box.querySelector('form');
    if (form) {
      // sprzęt: wyszukiwanie po numerze lub nazwie
      const sel = form.querySelector('[name=asset_id]');
      const assets = await get('/assets?page_size=1000&sort=tag');
      sel.innerHTML = '<option value="">—</option>' + assets.rows.map((a) => `<option value="${a.id}">${esc(a.tag)} — ${esc(a.name)}</option>`).join('');
      form.onsubmit = async (e) => {
        e.preventDefault();
        try {
          await post(`/licenses/${lic.id}/assignments`, readForm(form, [{ name: 'employee_id' }, { name: 'asset_id' }, { name: 'note' }]));
          toast('Przypisano', 'ok'); draw(); reload();
        } catch (err) { toastError(err); }
      };
    }
  };
  box.addEventListener('click', async (e) => {
    const id = e.target.dataset.unassign;
    if (!id) return;
    try { await del(`/licenses/${lic.id}/assignments/${id}`); draw(); reload(); } catch (err) { toastError(err); }
  });
  await draw();
}

function fieldsEditor(el, json) {
  let list;
  try { list = JSON.parse(json || '[]') || []; } catch { list = []; }
  const draw = () => {
    el.innerHTML = `<label class="small" style="font-weight:600;color:var(--muted)">Pola dodatkowe (parametry zasobów tej kategorii)</label>
      ${list.map((f, i) => `<div class="frow"><input placeholder="Etykieta, np. Procesor" data-i="${i}" data-k="label" value="${esc(f.label)}">
        <input placeholder="klucz, np. cpu" data-i="${i}" data-k="key" value="${esc(f.key)}">
        <select data-i="${i}" data-k="type">${options([['text', 'Tekst'], ['number', 'Liczba'], ['date', 'Data']], f.type || 'text')}</select>
        <button type="button" class="btn sm ghost" data-rm="${i}">✕</button></div>`).join('')}
      <button type="button" class="btn sm" data-add>＋ Dodaj pole</button>`;
  };
  el.addEventListener('input', (e) => {
    const { i, k } = e.target.dataset;
    if (i === undefined) return;
    list[i][k] = e.target.value;
    if (k === 'label' && !list[i]._keyEdited) {
      list[i].key = e.target.value.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/ł/g, 'l').replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');
      el.querySelector(`[data-i="${i}"][data-k="key"]`).value = list[i].key;
    }
    if (k === 'key') list[i]._keyEdited = true;
  });
  el.addEventListener('change', (e) => { const { i, k } = e.target.dataset; if (k === 'type') list[i].type = e.target.value; });
  el.addEventListener('click', (e) => {
    if (e.target.dataset.add !== undefined) { list.push({ label: '', key: '', type: 'text', _keyEdited: false }); draw(); }
    if (e.target.dataset.rm !== undefined) { list.splice(Number(e.target.dataset.rm), 1); draw(); }
  });
  el.closest('form')._fields = () => list.filter((f) => f.key && f.label).map(({ key, label, type }) => ({ key, label, type: type || 'text' }));
  draw();
}

function make(name) {
  return async function render(el, ctx) {
    const cfg = CONFIGS[name];
    const writable = can(cfg.perm);
    const f = { q: '', ...(cfg.defaults || {}), ...ctx.query };
    let rows = [];
    const filters = cfg.filters ? cfg.filters() : [];
    el.innerHTML = `
    <div class="page-head"><div><h1>${esc(cfg.title)}</h1><div class="muted">${esc(cfg.subtitle || '')}</div></div>
      <div class="actions">${writable ? `<button class="btn primary" data-act="new">＋ ${esc(cfg.newLabel)}</button>` : ''}${cfg.csv ? '<button class="btn" data-act="csv">⬇ CSV</button>' : ''}</div></div>
    <div class="card">
      ${cfg.noSearch && !filters.length ? '' : `<div class="toolbar">${cfg.noSearch ? '' : `<input type="search" name="q" placeholder="Szukaj…" value="${esc(f.q)}">`}
        ${filters.map(([k, html]) => `<select name="${k}">${html}</select>`).join('')}<span class="grow"></span><span class="cnt muted"></span></div>`}
      <div class="tbl"></div></div>`;
    for (const [k] of filters) { const s = el.querySelector(`[name=${k}]`); if (f[k] !== undefined) s.value = f[k]; }
    const tbl = el.querySelector('.tbl');
    const cols = cfg.columns.filter((c) => !c.finance || can('finance.view'));
    async function load() {
      rows = await get(cfg.endpoint + qs(f));
      if (!ctx.isCurrent()) return;
      const cnt = el.querySelector('.cnt');
      if (cnt) cnt.textContent = `${rows.length} pozycji`;
      tbl.innerHTML = renderTable([...cols, ...(writable || cfg.extraAction ? [{ key: '_a', label: '', cls: 'right', render: (r) => `<div class="row" style="justify-content:flex-end;flex-wrap:nowrap">
        ${cfg.extraAction ? `<button class="btn sm" data-extra="${r.id}" title="${esc(cfg.extraAction.title)}">${cfg.extraAction.icon}</button>` : ''}
        ${writable ? `<button class="btn sm ghost" data-edit="${r.id}" title="Edytuj">✏️</button><button class="btn sm ghost danger" data-del="${r.id}" title="Usuń">🗑</button>` : ''}</div>` }] : [])],
      rows, { rowLink: cfg.rowLink, empty: 'Brak pozycji' });
    }
    function edit(row) {
      formModal({
        title: row ? `Edycja: ${(cfg.label || ((r) => r.name))(row)}` : cfg.newLabel, values: row || {}, fields: cfg.fields(row),
        afterRender: cfg.afterRender ? (form) => cfg.afterRender(form, row) : undefined,
        onSubmit: async (d, form) => {
          if (cfg.transform) d = cfg.transform(d, form);
          row ? await put(`${cfg.endpoint}/${row.id}`, d) : await post(cfg.endpoint, d);
          toast('Zapisano', 'ok');
          invalidateLookups(); await loadLookups();
          load();
        },
      });
    }
    bindTable(tbl, {});
    tbl.addEventListener('click', async (e) => {
      const ex = e.target.closest('[data-extra]')?.dataset.extra;
      if (ex) return cfg.extraAction.run(rows.find((r) => r.id === ex), load);
      const id = e.target.closest('[data-edit]')?.dataset.edit;
      if (id) return edit(rows.find((r) => r.id === id));
      const d = e.target.closest('[data-del]')?.dataset.del;
      if (!d) return;
      const row = rows.find((r) => r.id === d);
      if (!(await confirmDialog(`Usunąć „${esc((cfg.label || ((r) => r.name))(row))}”?`, { danger: true, ok: 'Usuń' }))) return;
      try { await del(`${cfg.endpoint}/${d}`); toast('Usunięto', 'ok'); invalidateLookups(); await loadLookups(); load(); } catch (err) { toastError(err); }
    });
    el.querySelector('.toolbar')?.addEventListener('change', (e) => { if (e.target.name && e.target.name !== 'q') { f[e.target.name] = e.target.value; load(); } });
    el.querySelector('[name=q]')?.addEventListener('input', debounce((e) => { f.q = e.target.value; load(); }, 250));
    el.querySelector('[data-act=new]')?.addEventListener('click', () => edit(null));
    el.querySelector('[data-act=csv]')?.addEventListener('click', () => download(cfg.endpoint + qs({ ...f, format: 'csv' })));
    await load();
  };
}

export const employees = make('employees');
export const branches = make('branches');
export const locations = make('locations');
export const categories = make('categories');
export const suppliers = make('suppliers');
export const licenses = make('licenses');
export const users = make('users');
