import { get, post, esc, can, qs, date, state } from '../core.js';
import { renderTable, bindTable, debounce, options, confirmDialog, toast, toastError, formModal } from '../ui.js';
import { transferDialog } from '../actions.js';

const ST = { in_transit: '<span class="badge info">w drodze</span>', completed: '<span class="badge ok">dostarczono</span>', cancelled: '<span class="badge">anulowano</span>' };

export async function render(el, ctx) {
  const f = { status: 'in_transit', q: '', branch_id: '', ...ctx.query };
  const selected = new Set();
  let rows = [];
  el.innerHTML = `
  <div class="page-head"><div><h1>Transfery</h1><div class="muted">Przesunięcia sprzętu między oddziałami</div></div>
    <div class="actions">${can('transfers.write') ? '<button class="btn primary" data-act="new">🚚 Nowy transfer</button>' : ''}</div></div>
  <div class="card">
    <div class="toolbar">
      <div class="chips">${[['in_transit', 'W drodze'], ['completed', 'Dostarczone'], ['cancelled', 'Anulowane'], ['all', 'Wszystkie']].map(([k, l]) => `<button class="chip ${f.status === k ? 'active' : ''}" data-st="${k}">${l}</button>`).join('')}</div>
      <input type="search" name="q" placeholder="Szukaj: nr inw., nazwa, nr transferu, nr przesyłki" value="${esc(f.q)}">
      <select name="branch_id">${options(state.lookups.branches, f.branch_id, 'Wszystkie oddziały')}</select>
    </div>
    <div class="bulkbar hidden"></div><div class="tbl"></div></div>`;
  const tbl = el.querySelector('.tbl');
  const bulk = el.querySelector('.bulkbar');
  async function load() {
    rows = await get('/transfers' + qs(f));
    if (!ctx.isCurrent()) return;
    tbl.innerHTML = renderTable([
      { key: 'batch_no', label: 'Nr transferu', render: (t) => `<span class="mono small">${esc(t.batch_no)}</span>` },
      { key: 'tag', label: 'Zasób', render: (t) => `<a class="tag" href="#/assets/${t.asset_id}">${esc(t.tag)}</a> ${esc(t.asset_name)}` },
      { key: 'route', label: 'Trasa', render: (t) => `${esc(t.from_branch_name || '—')} → <b>${esc(t.to_branch_name || '—')}</b>${t.to_location_name ? ` / ${esc(t.to_location_name)}` : ''}` },
      { key: 'sent_at', label: 'Wysłano', render: (t) => date(t.sent_at) },
      { key: 'carrier', label: 'Przewoźnik', render: (t) => esc([t.carrier, t.tracking_no].filter(Boolean).join(' · ') || '—'), hideSm: true },
      { key: 'status', label: 'Status', render: (t) => ST[t.status] + (t.received_at ? ` <span class="small muted">${date(t.received_at)}</span>` : '') },
      { key: 'by', label: 'Kto', render: (t) => `<span class="small">${esc(t.created_by || '')}${t.received_by ? ' → ' + esc(t.received_by) : ''}</span>`, hideSm: true },
    ], rows, { selectable: can('transfers.write') && f.status === 'in_transit', selected, empty: 'Brak transferów' });
    draw();
  }
  function draw() {
    bulk.classList.toggle('hidden', !selected.size);
    bulk.innerHTML = `<b>Zaznaczono: ${selected.size}</b><button class="btn sm primary" data-b="receive">📥 Potwierdź odbiór</button><button class="btn sm danger" data-b="cancel">Anuluj transfer</button>`;
  }
  bindTable(tbl, { selected, onSelect: draw });
  bulk.addEventListener('click', async (e) => {
    const b = e.target.dataset.b;
    const ids = [...selected];
    try {
      if (b === 'receive') {
        const branches = new Set(rows.filter((r) => selected.has(r.id)).map((r) => r.to_branch_id));
        const branchId = branches.size === 1 ? [...branches][0] : null;
        formModal({
          title: `Odbiór ${ids.length} pozycji`, submitLabel: 'Potwierdź odbiór',
          fields: [{ name: 'location_id', label: 'Odłóż do lokalizacji', type: 'select', full: true, emptyLabel: '(jak w transferze)', options: state.lookups.locations.filter((l) => !branchId || l.branch_id === branchId).map((l) => [l.id, l.name]) }],
          onSubmit: async (d) => { await post('/transfers/receive', { ids, location_id: d.location_id }); toast('Odebrano', 'ok'); selected.clear(); load(); },
        });
      }
      if (b === 'cancel' && await confirmDialog(`Anulować ${ids.length} transfer(ów)? Sprzęt wróci do poprzedniego statusu w oddziale źródłowym.`, { danger: true, ok: 'Anuluj transfer' })) {
        await post('/transfers/cancel', { ids }); toast('Anulowano', 'ok'); selected.clear(); load();
      }
    } catch (err) { toastError(err); }
  });
  el.querySelector('.chips').addEventListener('click', (e) => {
    const st = e.target.dataset.st;
    if (!st) return;
    f.status = st; selected.clear();
    el.querySelectorAll('[data-st]').forEach((c) => c.classList.toggle('active', c.dataset.st === st));
    load();
  });
  el.querySelector('[name=branch_id]').onchange = (e) => { f.branch_id = e.target.value; load(); };
  el.querySelector('[name=q]').addEventListener('input', debounce((e) => { f.q = e.target.value; load(); }, 300));
  el.querySelector('[data-act=new]')?.addEventListener('click', () => transferDialog({ onDone: load }));
  await load();
}
