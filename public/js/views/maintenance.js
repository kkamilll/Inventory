import { get, del, esc, can, qs, date, money, MAINT_KIND, download } from '../core.js';
import { renderTable, debounce, options, confirmDialog, toast, toastError } from '../ui.js';
import { maintenanceDialog, closeMaintenanceDialog } from '../actions.js';

export async function render(el, ctx) {
  const f = { status: 'open', q: '', kind: '', ...ctx.query };
  const fin = can('finance.view');
  let rows = [];
  el.innerHTML = `
  <div class="page-head"><div><h1>Serwis</h1><div class="muted">Naprawy, przeglądy, konserwacje i rozbudowy</div></div>
    <div class="actions">${can('maintenance.write') ? '<button class="btn primary" data-act="new">🔧 Nowe zgłoszenie</button>' : ''}<button class="btn" data-act="csv">⬇ CSV</button></div></div>
  <div class="card">
    <div class="toolbar">
      <div class="chips">${[['open', 'Otwarte'], ['closed', 'Zamknięte'], ['all', 'Wszystkie']].map(([k, l]) => `<button class="chip ${f.status === k ? 'active' : ''}" data-st="${k}">${l}</button>`).join('')}</div>
      <input type="search" name="q" placeholder="Szukaj: zasób, tytuł, serwis" value="${esc(f.q)}">
      <select name="kind">${options(Object.entries(MAINT_KIND), f.kind, 'Każdy rodzaj')}</select>
      <span class="grow"></span><span class="sum muted"></span>
    </div><div class="tbl"></div></div>`;
  const tbl = el.querySelector('.tbl');
  async function load() {
    rows = await get('/maintenance' + qs(f));
    if (!ctx.isCurrent()) return;
    if (fin) el.querySelector('.sum').textContent = `Suma kosztów: ${money(rows.reduce((s, r) => s + (r.cost || 0), 0))}`;
    tbl.innerHTML = renderTable([
      { key: 'tag', label: 'Zasób', render: (m) => `<a class="tag" href="#/assets/${m.asset_id}">${esc(m.tag)}</a><div class="small muted">${esc(m.asset_name)}</div>` },
      { key: 'title', label: 'Zgłoszenie', render: (m) => `<b>${esc(m.title)}</b><div class="small muted">${esc(MAINT_KIND[m.kind] || m.kind)}${m.description ? ' · ' + esc(m.description.slice(0, 80)) : ''}</div>` },
      { key: 'supplier_name', label: 'Serwis', render: (m) => esc(m.supplier_name || 'wewnętrzny'), hideSm: true },
      { key: 'opened_at', label: 'Okres', render: (m) => `${date(m.opened_at)} – ${m.closed_at ? date(m.closed_at) : '…'}` },
      { key: 'status', label: 'Status', render: (m) => (m.status === 'open' ? '<span class="badge warn">otwarte</span>' : '<span class="badge ok">zamknięte</span>') },
      ...(fin ? [{ key: 'cost', label: 'Koszt', cls: 'num', render: (m) => money(m.cost) }] : []),
      { key: 'x', label: '', render: (m) => can('maintenance.write') ? `<div class="row" style="justify-content:flex-end">
        <button class="btn sm ghost" data-edit="${m.id}" title="Edytuj">✏️</button>
        ${m.status === 'open' ? `<button class="btn sm" data-close="${m.id}">Zamknij</button>` : ''}
        <button class="btn sm ghost danger" data-del="${m.id}" title="Usuń">🗑</button></div>` : '' },
    ], rows, { empty: f.status === 'open' ? 'Brak otwartych zgłoszeń 🎉' : 'Brak zgłoszeń' });
  }
  tbl.addEventListener('click', async (e) => {
    const t = (k) => rows.find((r) => r.id === e.target.closest(`[data-${k}]`)?.dataset[k]);
    try {
      if (t('edit')) maintenanceDialog({ ticket: t('edit'), onDone: load });
      if (t('close')) closeMaintenanceDialog(t('close'), { onDone: load });
      const d = t('del');
      if (d && await confirmDialog(`Usunąć zgłoszenie „${esc(d.title)}”?`, { danger: true, ok: 'Usuń' })) { await del('/maintenance/' + d.id); toast('Usunięto', 'ok'); load(); }
    } catch (err) { toastError(err); }
  });
  el.querySelector('.chips').addEventListener('click', (e) => {
    const st = e.target.dataset.st;
    if (!st) return;
    f.status = st;
    el.querySelectorAll('[data-st]').forEach((c) => c.classList.toggle('active', c.dataset.st === st));
    load();
  });
  el.querySelector('[name=kind]').onchange = (e) => { f.kind = e.target.value; load(); };
  el.querySelector('[name=q]').addEventListener('input', debounce((e) => { f.q = e.target.value; load(); }, 300));
  el.querySelector('.page-head').addEventListener('click', (e) => {
    const a = e.target.closest('[data-act]')?.dataset.act;
    if (a === 'new') maintenanceDialog({ onDone: load });
    if (a === 'csv') download('/maintenance' + qs({ ...f, format: 'csv' }));
  });
  await load();
}
