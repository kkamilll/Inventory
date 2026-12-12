import { get, post, put, del, esc, can, date, datetime, state, statusBadge, download, openWindow, CONDITION } from '../core.js';
import { renderTable, formModal, confirmDialog, toast, toastError, modal, debounce } from '../ui.js';
import { scannerInput, beep } from '../scanner.js';

// ---------- Kolejka skanów offline ----------
const QKEY = 'inv-scan-queue';
const readQueue = () => { try { return JSON.parse(localStorage.getItem(QKEY) || '[]'); } catch { return []; } };
const writeQueue = (q) => localStorage.setItem(QKEY, JSON.stringify(q));
/** Wysyła zaległe skany. Skany odrzucone przez serwer (np. spis już zamknięty) są pomijane. */
async function flushQueue() {
  const q = readQueue();
  if (!q.length || !navigator.onLine) return 0;
  const rest = [];
  let sent = 0;
  for (const it of q) {
    try { await post(`/audits/${it.audit}/scan`, { code: it.code }); sent++; } catch (e) { if (e instanceof TypeError) rest.push(it); }
  }
  writeQueue(rest);
  return sent;
}

function progress(a) {
  const pct = a.expected_count ? Math.round((a.found_count / a.expected_count) * 100) : 0;
  return `<div class="row" style="flex-wrap:nowrap"><div class="progress" style="width:120px"><div style="width:${pct}%"></div></div><span class="small">${a.found_count}/${a.expected_count} (${pct}%)</span></div>`;
}

export async function list(el, ctx) {
  const rows = await get('/audits?status=all');
  el.innerHTML = `
  <div class="page-head"><div><h1>Inwentaryzacja</h1><div class="muted">Spisy z natury: skanuj kody i porównuj stan faktyczny z ewidencją</div></div>
    <div class="actions">${can('audits.manage') ? '<button class="btn primary" data-act="new">＋ Nowa inwentaryzacja</button>' : ''}</div></div>
  <div class="card">${renderTable([
    { key: 'name', label: 'Nazwa', render: (a) => `<a href="#/audits/${a.id}"><b>${esc(a.name)}</b></a>` },
    { key: 'scope', label: 'Zakres', render: (a) => esc([a.branch_name || 'Wszystkie oddziały', a.location_name, a.category_name].filter(Boolean).join(' · ')) },
    { key: 'progress', label: 'Postęp', render: progress },
    { key: 'unexpected_count', label: 'Spoza zakresu', render: (a) => (a.unexpected_count ? `<span class="badge warn">${a.unexpected_count}</span>` : '—'), hideSm: true },
    { key: 'status', label: 'Status', render: (a) => (a.status === 'open' ? '<span class="badge primary">w toku</span>' : `<span class="badge ok">zamknięta</span>${a.applied ? ' <span class="badge">rozliczona</span>' : ''}`) },
    { key: 'created_at', label: 'Rozpoczęto', render: (a) => `${date(a.created_at)}<div class="small muted">${esc(a.created_by || '')}</div>`, hideSm: true },
  ], rows, { rowLink: (a) => '#/audits/' + a.id, empty: 'Nie przeprowadzono jeszcze żadnej inwentaryzacji', emptyIcon: '✅' })}</div>`;
  el.querySelector('[data-act=new]')?.addEventListener('click', () => newAudit());
}

function newAudit() {
  formModal({
    title: 'Nowa inwentaryzacja', submitLabel: 'Rozpocznij',
    fields: [
      { name: 'name', label: 'Nazwa', required: true, full: true, default: `Inwentaryzacja ${new Date().toLocaleDateString('pl-PL')}` },
      { name: 'branch_id', label: 'Oddział', ref: 'branches', emptyLabel: 'Wszystkie oddziały' },
      { name: 'location_id', label: 'Lokalizacja', ref: 'locations', filterBy: 'branch_id', emptyLabel: 'Wszystkie lokalizacje' },
      { name: 'category_id', label: 'Kategoria', ref: 'categories', emptyLabel: 'Wszystkie kategorie' },
      { name: 'include_assigned', label: 'Uwzględnij sprzęt wydany pracownikom', type: 'checkbox', default: true },
      { name: 'notes', label: 'Uwagi / skład komisji', type: 'textarea' },
    ],
    onSubmit: async (d) => {
      const a = await post('/audits', d);
      toast(`Utworzono — ${a.expected_count} pozycji do sprawdzenia`, 'ok');
      location.hash = '#/audits/' + a.id;
    },
  });
}

export async function detail(el, ctx) {
  const id = ctx.params.id;
  let filter = ctx.query.filter || 'all';
  let q = '';
  let data = await get('/audits/' + id);
  const canScan = can('audits.scan') || can('audits.manage');

  const draw = () => {
    const a = data.audit;
    const open = a.status === 'open';
    el.innerHTML = `
    <div class="breadcrumb"><a href="#/audits">Inwentaryzacja</a></div>
    <div class="page-head"><div><h1>${esc(a.name)}</h1>
      <div class="muted">${esc([a.branch_name || 'Wszystkie oddziały', a.location_name, a.category_name].filter(Boolean).join(' · '))} · rozpoczęta ${datetime(a.created_at)} przez ${esc(a.created_by || '')}
      ${a.closed_at ? ` · zamknięta ${datetime(a.closed_at)}` : ''}</div></div>
      <div class="actions">
        <button class="btn" data-act="sheet">🖨 Arkusz spisowy</button>
        <button class="btn" data-act="csv">⬇ Wyniki CSV</button>
        ${can('audits.manage') && open ? '<button class="btn primary" data-act="close">Zakończ inwentaryzację</button>' : ''}
        ${can('audits.manage') && !open && !a.applied ? '<button class="btn" data-act="reopen">Otwórz ponownie</button>' : ''}
        ${can('audits.manage') ? '<button class="btn danger" data-act="delete">🗑</button>' : ''}
      </div></div>
    <div class="grid grid-4">
      <div class="card kpi"><div class="label">Do sprawdzenia</div><div class="value">${a.expected_count}</div></div>
      <div class="card kpi ok"><div class="label">Znaleziono</div><div class="value">${a.found_count}</div><div class="sub">${progress(a)}</div></div>
      <div class="card kpi ${a.expected_count - a.found_count ? 'danger' : 'ok'}"><div class="label">${open ? 'Jeszcze nie znaleziono' : 'Braki'}</div><div class="value">${a.expected_count - a.found_count}</div></div>
      <div class="card kpi ${a.unexpected_count ? 'warn' : ''}"><div class="label">Spoza zakresu / nieznane</div><div class="value">${a.unexpected_count}</div></div>
    </div>
    ${open && canScan ? '<div class="card" style="margin-top:16px"><div class="card-body"><h3>Skanowanie</h3><div class="scanner"></div><div class="last"></div><div class="queue-info small muted" style="margin-top:8px"></div></div></div>' : ''}
    ${a.notes ? `<div class="alert info" style="margin-top:16px">${esc(a.notes)}</div>` : ''}
    <div class="card" style="margin-top:16px">
      <div class="toolbar"><div class="chips">${[['all', 'Wszystkie'], ['missing', open ? 'Nieznalezione' : 'Braki'], ['found', 'Znalezione'], ['unexpected', 'Spoza zakresu']].map(([k, l]) => `<button class="chip ${filter === k ? 'active' : ''}" data-f="${k}">${l}</button>`).join('')}</div>
        <input type="search" name="q" placeholder="Filtruj listę…" value="${esc(q)}"></div>
      <div class="tbl"></div></div>`;
    drawTable();
    if (open && canScan) {
      const last = el.querySelector('.last');
      scannerInput(el.querySelector('.scanner'), async (code) => {
        try {
          const r = await post(`/audits/${id}/scan`, { code });
          beep(r.result === 'found');
          last.innerHTML = `<div class="scan-result ${r.result}">${{ found: '✔ Znaleziono', duplicate: 'ℹ Już zeskanowany', unexpected: '⚠ Spoza zakresu', unknown: '✖ Nieznany kod' }[r.result]}: ${esc(r.message)}</div>`;
          data = await get('/audits/' + id);
          refreshStats();
        } catch (e) {
          if (e instanceof TypeError) { // brak sieci — zapis w kolejce na urządzeniu
            writeQueue([...readQueue(), { audit: id, code, at: new Date().toISOString() }]);
            markLocally(code);
            beep(true);
            last.innerHTML = `<div class="scan-result duplicate">📴 Brak połączenia — zapisano na urządzeniu: ${esc(code)}. Wyśle się automatycznie.</div>`;
            showQueue();
          } else { beep(false); toastError(e); }
        }
      }, { placeholder: 'Zeskanuj kod QR / kreskowy lub wpisz nr inwentarzowy i Enter' });
    }
  };

  function showQueue() {
    const box = el.querySelector('.queue-info');
    const n = readQueue().filter((x) => x.audit === id).length;
    if (box) box.innerHTML = n ? `📴 Skany czekające na wysłanie: <b>${n}</b> (wyślą się po odzyskaniu połączenia)` : '';
  }
  // Offline: oznacz pozycję jako znalezioną od razu na liście (serwer potwierdzi po synchronizacji)
  function markLocally(code) {
    const c = String(code).trim().replace(/^.*\/a\//, '').toLowerCase();
    const item = data.items.find((i) => (i.tag || '').toLowerCase() === c || (i.serial || '').toLowerCase() === c);
    if (item && !item.found) {
      item.found = 1;
      item.scanned_at = new Date().toISOString();
      item.scanned_by = '(offline)';
      if (item.expected) data.audit.found_count++;
    }
    refreshStats();
  }
  async function syncQueue() {
    const sent = await flushQueue();
    if (!ctx.isCurrent()) return;
    if (sent) {
      toast(`Wysłano ${sent} zaległych skanów`, 'ok');
      data = await get('/audits/' + id);
      refreshStats();
    }
    showQueue();
  }
  window.addEventListener('online', syncQueue);
  window.addEventListener('hashchange', () => window.removeEventListener('online', syncQueue), { once: true });

  function refreshStats() {
    // odśwież tylko liczniki i tabelę, bez ponownego tworzenia skanera
    const a = data.audit;
    const vals = el.querySelectorAll('.kpi .value');
    vals[0].textContent = a.expected_count;
    vals[1].textContent = a.found_count;
    vals[2].textContent = a.expected_count - a.found_count;
    vals[3].textContent = a.unexpected_count;
    el.querySelectorAll('.kpi .sub')[0].innerHTML = progress(a);
    drawTable();
  }

  function drawTable() {
    const open = data.audit.status === 'open';
    let items = data.items;
    if (filter === 'missing') items = items.filter((i) => i.expected && !i.found);
    if (filter === 'found') items = items.filter((i) => i.found && i.expected);
    if (filter === 'unexpected') items = items.filter((i) => !i.expected);
    if (q) {
      const s = q.toLowerCase();
      items = items.filter((i) => [i.tag, i.asset_name, i.serial, i.scanned_code, i.asset_location_name, i.employee_name].some((x) => (x || '').toLowerCase().includes(s)));
    }
    el.querySelector('.tbl').innerHTML = renderTable([
      { key: 'r', label: 'Wynik', render: (i) => (!i.expected ? (i.asset_id ? '<span class="badge warn">spoza zakresu</span>' : '<span class="badge danger">nieznany kod</span>') : i.found ? '<span class="badge ok">✔ jest</span>' : open ? '<span class="badge">oczekuje</span>' : '<span class="badge danger">BRAK</span>') },
      { key: 'tag', label: 'Nr inw.', render: (i) => (i.asset_id ? `<a class="tag" href="#/assets/${i.asset_id}">${esc(i.tag)}</a>` : `<span class="mono">${esc(i.scanned_code)}</span>`) },
      { key: 'asset_name', label: 'Nazwa', render: (i) => `${esc(i.asset_name || '')}${i.serial ? `<div class="small muted mono">${esc(i.serial)}</div>` : ''}` },
      { key: 'loc', label: 'Lokalizacja (ewidencja)', render: (i) => esc([i.asset_branch_name, i.asset_location_name].filter(Boolean).join(' / ') || '—'), hideSm: true },
      { key: 'employee_name', label: 'Pracownik', render: (i) => esc(i.employee_name || '—'), hideSm: true },
      { key: 'scanned_at', label: 'Zeskanowano', render: (i) => (i.scanned_at ? `${datetime(i.scanned_at)}<div class="small muted">${esc(i.scanned_by || '')}</div>` : '—'), hideSm: true },
      { key: 'note', label: 'Uwagi', render: (i) => esc([i.condition_state ? CONDITION[i.condition_state] : '', i.note].filter(Boolean).join(' · ')) },
      { key: 'x', label: '', render: (i) => (open && canScan ? `<div class="row" style="justify-content:flex-end;flex-wrap:nowrap">
        ${i.expected ? `<button class="btn sm" data-toggle="${i.id}">${i.found ? 'Cofnij' : '✔ Jest'}</button>` : ''}
        <button class="btn sm ghost" data-note="${i.id}" title="Uwagi / stan">📝</button>
        ${!i.expected && can('audits.manage') ? `<button class="btn sm ghost danger" data-rm="${i.id}" title="Usuń z listy">✕</button>` : ''}</div>` : '') },
    ], items, { empty: 'Brak pozycji' });
  }

  el.addEventListener('click', async (e) => {
    const t = e.target.closest('[data-f], [data-toggle], [data-note], [data-rm], [data-act]');
    if (!t) return;
    try {
      if (t.dataset.f) {
        filter = t.dataset.f;
        el.querySelectorAll('[data-f]').forEach((c) => c.classList.toggle('active', c.dataset.f === filter));
        drawTable();
      } else if (t.dataset.toggle) {
        const item = data.items.find((i) => i.id === t.dataset.toggle);
        await put(`/audits/${id}/items/${item.id}`, { found: !item.found });
        data = await get('/audits/' + id); refreshStats();
      } else if (t.dataset.note) {
        const item = data.items.find((i) => i.id === t.dataset.note);
        formModal({
          title: `Uwagi — ${item.tag || item.scanned_code}`, values: item,
          fields: [{ name: 'condition_state', label: 'Stan stwierdzony', type: 'select', options: Object.entries(CONDITION), full: true }, { name: 'note', label: 'Uwagi', type: 'textarea' }],
          onSubmit: async (d) => { await put(`/audits/${id}/items/${item.id}`, d); data = await get('/audits/' + id); refreshStats(); },
        });
      } else if (t.dataset.rm) {
        await del(`/audits/${id}/items/${t.dataset.rm}`);
        data = await get('/audits/' + id); refreshStats();
      } else if (t.dataset.act === 'sheet') openWindow(`/audits/${id}/sheet`);
      else if (t.dataset.act === 'csv') download(`/audits/${id}/export.csv`);
      else if (t.dataset.act === 'reopen') { await post(`/audits/${id}/reopen`); data = await get('/audits/' + id); draw(); }
      else if (t.dataset.act === 'delete') {
        if (await confirmDialog('Usunąć tę inwentaryzację wraz z wynikami? Ewidencja zasobów nie zmieni się.', { danger: true, ok: 'Usuń' })) {
          await del('/audits/' + id); location.hash = '#/audits';
        }
      } else if (t.dataset.act === 'close') closeDialog();
    } catch (err) { toastError(err); }
  });
  el.addEventListener('input', debounce((e) => { if (e.target.name === 'q') { q = e.target.value; drawTable(); } }, 200));

  function closeDialog() {
    const a = data.audit;
    const missing = a.expected_count - a.found_count;
    modal({
      title: 'Zakończenie inwentaryzacji',
      body: `<div class="stack"><p style="margin:0">Znaleziono <b>${a.found_count}</b> z <b>${a.expected_count}</b> pozycji. Braki: <b>${missing}</b>, spoza zakresu: <b>${a.unexpected_count}</b>.</p>
        <label class="row"><input type="checkbox" name="apply"> <span><b>Rozlicz różnice w ewidencji</b><br><span class="small muted">brakujące zasoby otrzymają status „Zaginiony” (z pominięciem wydanych pracownikom),
        a znalezione spoza zakresu zostaną przypisane do ${esc(a.branch_name || 'tego oddziału')}${a.location_name ? ' / ' + esc(a.location_name) : ''}.</span></span></label>
        <div class="alert warn small">Po rozliczeniu nie można ponownie otworzyć inwentaryzacji.</div></div>`,
      actions: [
        { label: 'Anuluj' },
        { label: 'Zakończ', kind: 'primary', onClick: async ({ body }) => {
          await post(`/audits/${id}/close`, { apply: body.querySelector('[name=apply]').checked });
          toast('Inwentaryzacja zakończona', 'ok');
          data = await get('/audits/' + id); draw();
        } },
      ],
    });
  }
  draw();
  syncQueue();
}
