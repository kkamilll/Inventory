// Szybkie wyszukiwanie zasobu po kodzie (QR / kod kreskowy / nr seryjny) i akcje na nim.
import { get, esc, can, statusBadge } from '../core.js';
import { scannerInput, beep } from '../scanner.js';
import { issueDialog, returnDialog, maintenanceDialog } from '../actions.js';

export async function render(el, ctx) {
  el.innerHTML = `<div class="page-head"><div><h1>Skanuj kod</h1><div class="muted">Czytnik kodów, kamera telefonu lub wpisanie numeru inwentarzowego / seryjnego</div></div></div>
    <div class="card"><div class="card-body"><div class="scanner"></div><div class="res"></div></div></div>`;
  const res = el.querySelector('.res');
  const show = async (code) => {
    try {
      const a = await get('/assets/lookup?code=' + encodeURIComponent(code));
      beep(true);
      let active = null;
      if (a.status === 'assigned') active = (await get('/assignments?status=active&asset_id=' + a.id))[0];
      res.innerHTML = `<div class="scan-result found" style="display:flex;gap:12px;align-items:center;flex-wrap:wrap">
        <div class="grow"><span class="tag">${esc(a.tag)}</span> — ${esc(a.name)}<div class="small" style="font-weight:400;margin-top:4px">${statusBadge(a.status)}
        ${esc(a.branch_name || '')}${a.location_name ? ' / ' + esc(a.location_name) : ''}${a.employee_name ? ' · 👤 ' + esc(a.employee_name) : ''}</div></div>
        <a class="btn" href="#/assets/${a.id}">Otwórz kartę</a>
        ${can('assignments.write') && ['available', 'reserved'].includes(a.status) ? '<button class="btn primary" data-a="issue">Wydaj</button>' : ''}
        ${can('assignments.write') && active ? '<button class="btn primary" data-a="return">Przyjmij zwrot</button>' : ''}
        ${can('maintenance.write') ? '<button class="btn" data-a="service">Serwis</button>' : ''}</div>`;
      res.onclick = (e) => {
        const x = e.target.dataset.a;
        if (x === 'issue') issueDialog({ assets: [a], onDone: () => show(a.tag) });
        if (x === 'return') returnDialog([{ ...active, tag: a.tag, asset_name: a.name }], { onDone: () => show(a.tag) });
        if (x === 'service') maintenanceDialog({ asset: a, onDone: () => show(a.tag) });
      };
    } catch (e) {
      beep(false);
      res.innerHTML = `<div class="scan-result unknown">${esc(e.message)}</div>`;
    }
  };
  scannerInput(el.querySelector('.scanner'), show);
  if (ctx.query.code) show(ctx.query.code);
}
