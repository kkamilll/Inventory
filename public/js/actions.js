// Okna akcji używane w wielu widokach.
import { state, get, post, put, api, del, esc, can, qs, today, statusBadge, MANUAL_STATUSES, STATUS, CONDITION, OWNERSHIP, MAINT_KIND, openWindow, invalidateLookups, loadLookups, date } from './core.js';
import { signaturePad } from './signature.js';
import { modal, formModal, toast, renderFields, bindForm, readForm, debounce, confirmDialog, pickFile } from './ui.js';

const condOpts = Object.entries(CONDITION);

// ---------- Wybór zasobów (wyszukiwarka z zaznaczaniem) ----------
export function assetPicker(container, { status = 'available,reserved', initial = [] } = {}) {
  const selected = new Map(initial.map((a) => [a.id, a]));
  container.innerHTML = `<div class="field full"><label>Sprzęt</label>
    <input type="search" placeholder="Szukaj lub zeskanuj kod (nr inwentarzowy, nazwa, nr seryjny)…" class="ap-q">
    <div class="chips ap-sel" style="margin:8px 0"></div>
    <div class="ap-res" style="max-height:220px;overflow:auto;border:1px solid var(--border);border-radius:8px"></div></div>`;
  const q = container.querySelector('.ap-q');
  const res = container.querySelector('.ap-res');
  const sel = container.querySelector('.ap-sel');
  const drawSel = () => {
    sel.innerHTML = [...selected.values()].map((a) => `<span class="chip active" data-rm="${a.id}">${esc(a.tag)} ✕</span>`).join('') || '<span class="muted small">Nic nie wybrano</span>';
  };
  const load = debounce(async () => {
    const r = await get('/assets' + qs({ q: q.value, status, page_size: 30, sort: 'tag' }));
    res.innerHTML = r.rows.map((a) => `<label class="row" style="padding:6px 10px;border-bottom:1px solid var(--border);cursor:pointer">
      <input type="checkbox" value="${a.id}" ${selected.has(a.id) ? 'checked' : ''}><span class="tag">${esc(a.tag)}</span><span class="grow">${esc(a.name)}</span>
      <span class="small muted">${esc(a.branch_name || '')}</span></label>`).join('') || '<div class="empty">Brak dostępnych zasobów</div>';
    res._rows = Object.fromEntries(r.rows.map((a) => [a.id, a]));
  }, 200);
  q.addEventListener('input', load);
  q.addEventListener('keydown', async (e) => {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    try {
      const a = await get('/assets/lookup?code=' + encodeURIComponent(q.value));
      if (!status.split(',').includes(a.status)) return toast(`${a.tag}: ${STATUS[a.status]?.[0] || a.status}`, 'error');
      selected.set(a.id, a); q.value = ''; drawSel(); load();
    } catch { /* zwykłe wyszukiwanie */ }
  });
  res.addEventListener('change', (e) => {
    const a = res._rows?.[e.target.value];
    if (!a) return;
    e.target.checked ? selected.set(a.id, a) : selected.delete(a.id);
    drawSel();
  });
  sel.addEventListener('click', (e) => { const id = e.target.dataset.rm; if (id) { selected.delete(id); drawSel(); load(); } });
  drawSel(); load();
  return () => [...selected.keys()];
}

// ---------- Wydanie ----------
export function issueDialog({ assets = [], employeeId = '', onDone } = {}) {
  const days = Number(state.settings.default_loan_days) || 0;
  const fields = [
    { type: 'html', html: '<div class="picker"></div>' },
    { name: 'employee_id', label: 'Pracownik', ref: 'employees', required: true, full: true, default: employeeId },
    { name: 'issued_at', label: 'Data wydania', type: 'date', default: today(), required: true },
    { name: 'due_at', label: 'Termin zwrotu', type: 'date', hint: days ? `puste = za ${days} dni (ustawienia)` : 'puste = bezterminowo' },
    { name: 'condition_out', label: 'Stan przy wydaniu', type: 'select', options: condOpts, emptyLabel: '(bez zmian)' },
    { name: 'print', label: 'Wydrukuj protokół wydania', type: 'checkbox', default: true },
    { name: 'notes_out', label: 'Uwagi', type: 'textarea', rows: 2 },
    { type: 'html', html: '<div class="sig"></div>' },
  ];
  let getIds, sig;
  formModal({
    title: 'Wydanie sprzętu pracownikowi', fields, size: 'wide', submitLabel: 'Wydaj',
    afterRender: (form) => {
      getIds = assetPicker(form.querySelector('.picker'), { initial: assets });
      sig = signaturePad(form.querySelector('.sig'), { label: 'Podpis pracownika (odbiór)' });
    },
    onSubmit: async (d) => {
      const ids = getIds();
      if (!ids.length) throw new Error('Wybierz co najmniej jeden zasób');
      const r = await post('/assignments', { ...d, asset_ids: ids, signature_out: sig.get() });
      toast(`Wydano ${ids.length} szt.`, 'ok');
      if (d.print) openWindow('/assignments/protocol?ids=' + r.ids.join(','));
      onDone && onDone();
    },
  });
}

// ---------- Zwrot ----------
export function returnDialog(assignments, { onDone } = {}) {
  const list = assignments.map((a) => `<li><span class="tag">${esc(a.tag)}</span> ${esc(a.asset_name || a.name || '')} <span class="muted">— ${esc(a.employee_name || '')}</span></li>`).join('');
  formModal({
    title: `Przyjęcie zwrotu (${assignments.length})`, submitLabel: 'Przyjmij zwrot',
    fields: [
      { type: 'html', html: `<ul style="margin:0;padding-left:18px">${list}</ul>` },
      { name: 'returned_at', label: 'Data zwrotu', type: 'date', default: today(), required: true },
      { name: 'condition_in', label: 'Stan przy zwrocie', type: 'select', options: condOpts, default: 'good' },
      { name: 'asset_status', label: 'Status po zwrocie', type: 'select', options: [['available', 'Dostępny'], ['repair', 'Do serwisu'], ['reserved', 'Zarezerwowany'], ['retired', 'Wycofany'], ['lost', 'Zaginiony (nie zwrócono)']], default: 'available' },
      { name: 'location_id', label: 'Odłóż do lokalizacji', ref: 'locations', emptyLabel: '(bez zmian)' },
      { name: 'print', label: 'Wydrukuj protokół zwrotu', type: 'checkbox' },
      { name: 'notes_in', label: 'Uwagi', type: 'textarea', rows: 2 },
      { type: 'html', html: '<div class="sig"></div>' },
    ],
    afterRender: (form) => { form._sig = signaturePad(form.querySelector('.sig'), { label: 'Podpis pracownika (zwrot)' }); },
    onSubmit: async (d, form) => {
      const ids = assignments.map((a) => a.id);
      await post('/assignments/return', { ...d, ids, signature_in: form._sig.get() });
      toast('Zwrot przyjęty', 'ok');
      if (d.print) openWindow('/assignments/protocol?type=return&ids=' + ids.join(','));
      onDone && onDone();
    },
  });
}

// ---------- Transfer ----------
export function transferDialog({ assets = [], onDone } = {}) {
  let getIds;
  formModal({
    title: 'Transfer między oddziałami', size: 'wide', submitLabel: 'Wyślij',
    fields: [
      { type: 'html', html: '<div class="picker"></div>' },
      { name: 'to_branch_id', label: 'Oddział docelowy', ref: 'branches', required: true },
      { name: 'to_location_id', label: 'Lokalizacja docelowa', ref: 'locations', filterBy: 'branch_id', emptyLabel: '(dowolna)' },
      { name: 'carrier', label: 'Przewoźnik / kurier', placeholder: 'np. InPost, kierowca firmowy' },
      { name: 'tracking_no', label: 'Nr przesyłki' },
      { name: 'sent_at', label: 'Data wysyłki', type: 'date', default: today() },
      { name: 'instant', label: 'Przenieś od razu (bez etapu „w transporcie”)', type: 'checkbox' },
      { name: 'notes', label: 'Uwagi', type: 'textarea', rows: 2 },
    ],
    afterRender: (form) => {
      getIds = assetPicker(form.querySelector('.picker'), { status: 'available,reserved,repair', initial: assets });
      // lokalizacje filtrowane wg wybranego oddziału docelowego
      const b = form.querySelector('[name=to_branch_id]');
      const l = form.querySelector('[name=to_location_id]');
      const apply = () => { for (const o of l.options) if (o.value) o.hidden = o.dataset.parent !== b.value; if (l.selectedOptions[0]?.hidden) l.value = ''; };
      b.addEventListener('change', apply); apply();
    },
    onSubmit: async (d) => {
      const ids = getIds();
      if (!ids.length) throw new Error('Wybierz co najmniej jeden zasób');
      const r = await post('/transfers', { ...d, instant: d.instant, asset_ids: ids });
      toast(d.instant ? 'Przeniesiono' : `Wysłano (${r.batch_no})`, 'ok');
      onDone && onDone();
    },
  });
}

// ---------- Serwis ----------
export function maintenanceDialog({ asset, ticket, onDone } = {}) {
  const editing = !!ticket;
  formModal({
    title: editing ? 'Edycja zgłoszenia serwisowego' : `Zgłoszenie serwisowe${asset ? ' — ' + asset.tag : ''}`,
    fields: [
      ...(!asset && !editing ? [{ type: 'html', html: '<div class="picker"></div>' }] : []),
      { name: 'title', label: 'Tytuł / usterka', required: true, full: true },
      { name: 'kind', label: 'Rodzaj', type: 'select', options: Object.entries(MAINT_KIND), default: 'repair' },
      { name: 'supplier_id', label: 'Serwis zewnętrzny', ref: 'suppliers', emptyLabel: '(wewnętrzny)' },
      { name: 'opened_at', label: 'Data zgłoszenia', type: 'date', default: today() },
      ...(can('finance.view') ? [{ name: 'cost', label: 'Koszt (szacunkowy)', type: 'number', step: '0.01' }] : []),
      ...(!editing ? [{ name: 'set_repair', label: 'Zmień status zasobu na „W serwisie”', type: 'checkbox', default: true }] : []),
      { name: 'description', label: 'Opis', type: 'textarea' },
    ],
    values: ticket || {},
    size: !asset && !editing ? 'wide' : '',
    afterRender: (form) => {
      const p = form.querySelector('.picker');
      if (p) form._ids = assetPicker(p, { status: 'available,reserved,assigned,repair' });
    },
    onSubmit: async (d, form) => {
      if (editing) await put('/maintenance/' + ticket.id, d);
      else {
        const ids = asset ? [asset.id] : form._ids();
        if (!ids.length) throw new Error('Wybierz zasób');
        for (const id of ids) await post('/maintenance', { ...d, asset_id: id });
      }
      toast('Zapisano', 'ok');
      onDone && onDone();
    },
  });
}
export function closeMaintenanceDialog(ticket, { onDone } = {}) {
  formModal({
    title: `Zamknięcie zgłoszenia — ${ticket.tag}`, submitLabel: 'Zamknij zgłoszenie',
    fields: [
      { name: 'closed_at', label: 'Data zakończenia', type: 'date', default: today() },
      ...(can('finance.view') ? [{ name: 'cost', label: 'Koszt końcowy', type: 'number', step: '0.01', default: ticket.cost ?? '' }] : []),
      { name: 'asset_status', label: 'Status zasobu', type: 'select', options: [['', '(przywróć poprzedni)'], ['available', 'Dostępny'], ['retired', 'Wycofany (nienaprawialny)'], ['disposed', 'Zutylizowany']], hint: 'Dotyczy tylko zasobów w statusie „W serwisie”' },
      { name: 'resolution', label: 'Co zrobiono', type: 'textarea' },
    ],
    onSubmit: async (d) => {
      await post(`/maintenance/${ticket.id}/close`, d);
      toast('Zgłoszenie zamknięte', 'ok');
      onDone && onDone();
    },
  });
}

// ---------- Formularz zasobu ----------
function parseFields(cat) {
  try { return JSON.parse(cat?.fields || '[]') || []; } catch { return []; }
}
export async function assetForm(asset, { onSaved } = {}) {
  await loadLookups();
  const editing = !!asset?.id;
  const locked = editing && ['assigned', 'transit'].includes(asset.status);
  const fin = can('finance.view') || can('assets.write');
  const fields = [
    { type: 'section', label: 'Podstawowe' },
    { name: 'name', label: 'Nazwa', required: true, full: true, placeholder: 'np. Laptop Dell Latitude 5540' },
    { name: 'category_id', label: 'Kategoria', ref: 'categories' },
    { name: 'tag', label: 'Nr inwentarzowy', placeholder: 'puste = nadany automatycznie', hint: editing ? '' : 'Prefiks z kategorii lub ustawień' },
    { name: 'manufacturer', label: 'Producent' },
    { name: 'model', label: 'Model' },
    { name: 'serial', label: 'Nr seryjny' },
    { name: 'condition_state', label: 'Stan techniczny', type: 'select', options: Object.entries(CONDITION), default: 'good' },
    locked
      ? { type: 'html', html: `<div class="muted small">Status: ${statusBadge(asset.status)} — zmienia się przez zwrot / zakończenie transferu</div>` }
      : { name: 'status', label: 'Status', type: 'select', options: MANUAL_STATUSES.map((s) => [s, STATUS[s][0]]), default: 'available', required: true, emptyLabel: ' ' },
    { type: 'section', label: 'Lokalizacja' },
    { name: 'branch_id', label: 'Oddział', ref: 'branches' },
    { name: 'location_id', label: 'Lokalizacja / pomieszczenie', ref: 'locations', filterBy: 'branch_id' },
    ...(fin ? [
      { type: 'section', label: 'Zakup i gwarancja' },
      { name: 'supplier_id', label: 'Dostawca', ref: 'suppliers' },
      { name: 'invoice_no', label: 'Nr faktury' },
      { name: 'purchase_date', label: 'Data zakupu', type: 'date' },
      { name: 'purchase_price', label: `Cena zakupu (${state.settings.currency || 'PLN'})`, type: 'number', step: '0.01', min: 0 },
      { name: 'warranty_until', label: 'Gwarancja do', type: 'date' },
      { name: 'ownership', label: 'Forma własności', type: 'select', options: Object.entries(OWNERSHIP), default: 'owned', required: true, emptyLabel: ' ' },
      { type: 'section', label: 'Leasing / najem' },
      { name: 'lessor_id', label: 'Leasingodawca', ref: 'suppliers' },
      { name: 'lease_contract', label: 'Nr umowy' },
      { name: 'lease_start', label: 'Początek umowy', type: 'date' },
      { name: 'lease_end', label: 'Koniec umowy', type: 'date' },
      { name: 'lease_monthly', label: 'Rata miesięczna', type: 'number', step: '0.01', min: 0 },
    ] : []),
    { type: 'html', html: '<div class="custom-wrap"></div>' },
    { type: 'section', label: 'Inne' },
    { name: 'notes', label: 'Uwagi', type: 'textarea' },
    ...(!editing ? [{ name: 'copies', label: 'Liczba sztuk', type: 'number', min: 1, step: 1, default: 1, hint: 'Utworzy kilka identycznych pozycji z kolejnymi numerami' }] : []),
  ];
  let custom = {};
  try { custom = JSON.parse(asset?.custom || '{}') || {}; } catch { custom = {}; }

  formModal({
    title: editing ? `Edycja: ${asset.tag}` : 'Nowy zasób', size: 'wide', fields, values: asset || {},
    afterRender: (form) => {
      const wrap = form.querySelector('.custom-wrap');
      wrap.parentElement.classList.add('full');
      const catSel = form.querySelector('[name=category_id]');
      const drawCustom = () => {
        wrap.querySelectorAll('[data-custom]').forEach((i) => { custom[i.dataset.custom] = i.value; });
        const cat = state.lookups.categories.find((c) => c.id === catSel.value);
        const defs = parseFields(cat);
        const extraKeys = Object.keys(custom).filter((k) => custom[k] && !defs.some((d) => d.key === k));
        const all = [...defs, ...extraKeys.map((k) => ({ key: k, label: k }))];
        wrap.innerHTML = all.length ? `<div class="form"><div class="section">Parametry${cat ? ' — ' + esc(cat.name) : ''}</div>${all.map((d) => `
          <div class="field"><label>${esc(d.label)}</label><input data-custom="${esc(d.key)}" type="${d.type === 'number' ? 'number' : d.type === 'date' ? 'date' : 'text'}" value="${esc(custom[d.key] ?? '')}"></div>`).join('')}</div>` : '';
      };
      catSel.addEventListener('change', drawCustom);
      drawCustom();
      // Ostrzeżenie o leasingu
      const own = form.querySelector('[name=ownership]');
      if (own) {
        const toggle = () => form.querySelectorAll('[name^=lease], [name=lessor_id]').forEach((i) => { i.closest('.field').style.opacity = own.value === 'leased' || own.value === 'rented' ? 1 : 0.45; });
        own.addEventListener('change', toggle); toggle();
      }
      form._custom = () => {
        const out = {};
        wrap.querySelectorAll('[data-custom]').forEach((i) => { if (i.value.trim()) out[i.dataset.custom] = i.value.trim(); });
        return out;
      };
    },
    onSubmit: async (d, form) => {
      d.custom = form._custom();
      if (editing && !d.tag) delete d.tag;
      const saved = editing ? await put('/assets/' + asset.id, d) : await post('/assets', d);
      toast(editing ? 'Zapisano zmiany' : saved.ids ? `Dodano ${saved.ids.length} pozycji` : `Dodano ${saved.tag}`, 'ok');
      onSaved && onSaved(saved);
    },
  });
}

// ---------- Załączniki ----------
export async function attachmentsPanel(el, entity, entityId, { canWrite = can('attachments.write') || can('assets.write') } = {}) {
  const draw = async () => {
    const files = await get(`/attachments${qs({ entity, entity_id: entityId })}`);
    el.innerHTML = `${canWrite ? '<div class="dropzone">📎 Przeciągnij pliki tutaj lub kliknij, aby dodać (faktury, zdjęcia, umowy…)</div>' : ''}
      <div class="thumbs" style="margin-top:12px">${files.map((f) => {
        const isImg = /^image\//.test(f.mime);
        const url = `/api/attachments/${f.id}/file`;
        return `<div class="file">${isImg ? `<a href="${url}" target="_blank"><img src="${url}" alt="" loading="lazy"></a>` : `<a href="${url}" target="_blank" class="fi">${/pdf/.test(f.mime) ? '📄' : '📁'}</a>`}
          <div style="word-break:break-all"><a href="${url}" target="_blank">${esc(f.filename)}</a></div>
          <div class="muted">${(f.size / 1024).toFixed(0)} KB · ${date(f.created_at)}</div>
          <div class="row" style="margin-top:4px"><a class="btn sm" href="${url}?download=1">Pobierz</a>${canWrite ? `<button class="btn sm danger" data-del="${f.id}">Usuń</button>` : ''}</div></div>`;
      }).join('') || '<div class="muted">Brak załączników</div>'}</div>`;
    const dz = el.querySelector('.dropzone');
    if (dz) {
      dz.onclick = async () => upload(await pickFile({ multiple: true }));
      dz.ondragover = (e) => { e.preventDefault(); dz.classList.add('over'); };
      dz.ondragleave = () => dz.classList.remove('over');
      dz.ondrop = (e) => { e.preventDefault(); dz.classList.remove('over'); upload([...e.dataTransfer.files]); };
    }
    el.querySelectorAll('[data-del]').forEach((b) => b.onclick = async () => {
      if (!(await confirmDialog('Usunąć ten plik?', { danger: true, ok: 'Usuń' }))) return;
      await del('/attachments/' + b.dataset.del);
      draw();
    });
  };
  async function upload(files) {
    for (const f of files) {
      try {
        await api('POST', `/attachments${qs({ entity, entity_id: entityId, name: f.name })}`, f, { raw: true, headers: { 'Content-Type': f.type || 'application/octet-stream' } });
      } catch (e) { toast(`${f.name}: ${e.message}`, 'error'); }
    }
    if (files.length) toast('Przesłano pliki', 'ok');
    draw();
  }
  await draw();
}

export { invalidateLookups };
