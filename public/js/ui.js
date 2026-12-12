// Komponenty interfejsu: modale, powiadomienia, formularze, tabele.
import { esc, state } from './core.js';

// ---------- Powiadomienia ----------
export function toast(msg, type = '') {
  const el = document.createElement('div');
  el.className = 'toast ' + type;
  el.textContent = msg;
  document.getElementById('toasts').appendChild(el);
  setTimeout(() => el.remove(), type === 'error' ? 6000 : 3500);
}
export const toastError = (e) => toast(e?.message || String(e), 'error');

// ---------- Modale ----------
export function modal({ title, body = '', actions = [], size = '', onClose } = {}) {
  const wrap = document.createElement('div');
  wrap.className = 'modal-backdrop';
  wrap.innerHTML = `<div class="modal ${size}" role="dialog" aria-modal="true">
    <div class="modal-head"><h2>${esc(title)}</h2><button class="btn ghost icon x" data-close aria-label="Zamknij">✕</button></div>
    <div class="modal-body"></div>
    ${actions.length ? '<div class="modal-foot"></div>' : ''}</div>`;
  const bodyEl = wrap.querySelector('.modal-body');
  if (typeof body === 'string') bodyEl.innerHTML = body; else bodyEl.appendChild(body);
  const foot = wrap.querySelector('.modal-foot');
  const close = () => { wrap.remove(); document.removeEventListener('keydown', onKey); onClose && onClose(); };
  const onKey = (e) => { if (e.key === 'Escape' && wrap === document.querySelector('#modals > .modal-backdrop:last-child')) close(); };
  document.addEventListener('keydown', onKey);
  for (const a of actions) {
    const b = document.createElement('button');
    b.className = 'btn ' + (a.kind || '');
    b.textContent = a.label;
    if (a.submit) b.dataset.submit = '1';
    b.onclick = async () => {
      if (!a.onClick) return close();
      b.disabled = true;
      try { if ((await a.onClick({ close, body: bodyEl, button: b })) !== false) close(); }
      catch (e) { toastError(e); }
      finally { b.disabled = false; }
    };
    foot.appendChild(b);
  }
  wrap.addEventListener('mousedown', (e) => { if (e.target === wrap) wrap.dataset.down = '1'; });
  wrap.addEventListener('mouseup', (e) => { if (e.target === wrap && wrap.dataset.down) close(); delete wrap.dataset.down; });
  wrap.querySelector('[data-close]').onclick = close;
  document.getElementById('modals').appendChild(wrap);
  setTimeout(() => bodyEl.querySelector('input:not([type=hidden]):not([type=checkbox]), select, textarea')?.focus(), 30);
  return { el: wrap, body: bodyEl, close };
}

export function confirmDialog(message, { title = 'Potwierdź', ok = 'Tak', danger = false } = {}) {
  return new Promise((resolve) => {
    let done = false;
    const m = modal({
      title, body: `<p style="margin:0">${message}</p>`,
      onClose: () => { if (!done) resolve(false); },
      actions: [
        { label: 'Anuluj' },
        { label: ok, kind: danger ? 'danger solid' : 'primary', onClick: () => { done = true; resolve(true); } },
      ],
    });
    return m;
  });
}

/** Modal z formularzem; onSubmit(data) — gdy rzuci błąd, modal zostaje otwarty. */
export function formModal({ title, fields, values = {}, submitLabel = 'Zapisz', onSubmit, size = '', extra = '', afterRender }) {
  const form = document.createElement('form');
  form.className = 'form';
  form.innerHTML = renderFields(fields, values) + extra;
  bindForm(form, fields);
  const m = modal({
    title, body: form, size,
    actions: [{ label: 'Anuluj' }, { label: submitLabel, kind: 'primary', submit: true, onClick: () => submit() }],
  });
  async function submit() {
    if (!form.reportValidity()) return false;
    const data = readForm(form, fields);
    await onSubmit(data, form);
  }
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    m.el.querySelector('[data-submit]')?.click();
  });
  afterRender && afterRender(form, m);
  return m;
}

// ---------- Formularze ----------
function refOptions(ref, value, f) {
  const lk = state.lookups || {};
  let list = lk[ref] || [];
  if (ref === 'employees') list = list.filter((e) => e.active || e.id === value);
  return list.map((o) => [o.id, ref === 'employees' && o.department ? `${o.name} (${o.department})` : o.name + (ref === 'branches' && o.is_hq ? ' ★' : ''), o]);
}

export function renderFields(fields, values = {}) {
  return fields.map((f) => {
    if (f.type === 'section') return `<div class="section">${esc(f.label)}</div>`;
    if (f.type === 'html') return `<div class="field full">${f.html}</div>`;
    const v = values[f.name] ?? f.default ?? '';
    const id = 'f_' + f.name + '_' + Math.random().toString(36).slice(2, 7);
    const req = f.required ? 'required' : '';
    const attrs = `id="${id}" name="${esc(f.name)}" ${req} ${f.disabled ? 'disabled' : ''} ${f.placeholder ? `placeholder="${esc(f.placeholder)}"` : ''}`;
    const cls = `field ${f.full || f.type === 'textarea' ? 'full' : ''} ${f.type === 'checkbox' ? 'check' : ''}`;
    const hint = f.hint ? `<div class="hint">${f.hint}</div>` : '';
    if (f.type === 'checkbox') {
      return `<div class="${cls}"><input type="checkbox" ${attrs} ${v === true || v === 1 || v === '1' ? 'checked' : ''}><label for="${id}">${esc(f.label)}</label>${hint}</div>`;
    }
    let input;
    if (f.type === 'textarea') input = `<textarea ${attrs} rows="${f.rows || 3}">${esc(v)}</textarea>`;
    else if (f.type === 'select' || f.ref) {
      const opts = f.ref ? refOptions(f.ref, v, f) : (typeof f.options === 'function' ? f.options() : f.options || []);
      const norm = (Array.isArray(opts) ? opts : Object.entries(opts)).map((o) => (Array.isArray(o) ? o : [o, o]));
      input = `<select ${attrs} ${f.filterBy ? `data-filter-by="${f.filterBy}"` : ''}>
        ${f.required && !f.emptyLabel ? '<option value="">— wybierz —</option>' : `<option value="">${esc(f.emptyLabel || '—')}</option>`}
        ${norm.map(([val, label, o]) => `<option value="${esc(val)}" ${String(val) === String(v) ? 'selected' : ''} ${o && f.filterBy ? `data-parent="${esc(o[f.filterBy] || '')}"` : ''}>${esc(label)}</option>`).join('')}
      </select>`;
    } else {
      const type = f.type || 'text';
      const extra = type === 'number' ? `step="${f.step || 'any'}" ${f.min !== undefined ? `min="${f.min}"` : ''}` : '';
      input = `<input type="${type}" ${attrs} ${extra} value="${esc(type === 'date' ? String(v).slice(0, 10) : v)}" ${f.list ? `list="${id}_dl"` : ''} autocomplete="${f.autocomplete || 'off'}">`;
      if (f.list) input += `<datalist id="${id}_dl">${(typeof f.list === 'function' ? f.list() : f.list).map((x) => `<option value="${esc(x)}">`).join('')}</datalist>`;
    }
    return `<div class="${cls}"><label for="${id}" class="${f.required ? 'req' : ''}">${esc(f.label)}</label>${input}${hint}</div>`;
  }).join('');
}

/** Zależne listy (np. lokalizacje filtrowane wybranym oddziałem). */
export function bindForm(form, fields) {
  for (const f of fields.filter((x) => x.filterBy)) {
    const sel = form.querySelector(`[name="${f.name}"]`);
    const parent = form.querySelector(`[name="${f.filterBy}"]`);
    if (!sel || !parent) continue;
    const apply = () => {
      for (const o of sel.options) {
        if (!o.value) continue;
        const show = !parent.value || o.dataset.parent === parent.value;
        o.hidden = !show;
        if (!show && o.selected) sel.value = '';
      }
    };
    parent.addEventListener('change', apply);
    apply();
  }
}

export function readForm(form, fields) {
  const out = {};
  for (const f of fields) {
    if (!f.name || f.type === 'section' || f.type === 'html') continue;
    const el = form.querySelector(`[name="${f.name}"]`);
    if (!el || el.disabled) continue;
    out[f.name] = f.type === 'checkbox' ? el.checked : el.value.trim();
  }
  return out;
}

// ---------- Tabele ----------
/**
 * columns: [{ key, label, render(row), cls, sort, hideSm }]
 * opts: { selectable, selected: Set, sort: {key, dir}, rowLink(row), empty, footer }
 */
export function renderTable(columns, rows, opts = {}) {
  if (!rows.length) return `<div class="empty"><div class="big">${opts.emptyIcon || '📭'}</div>${esc(opts.empty || 'Brak danych')}</div>`;
  const sel = opts.selected || new Set();
  const allSel = opts.selectable && rows.every((r) => sel.has(r.id));
  const head = columns.map((c) => {
    const sorted = opts.sort && opts.sort.key === (c.sortKey || c.key);
    const arrow = sorted ? `<span class="arrow">${opts.sort.dir === 'asc' ? '▲' : '▼'}</span>` : '';
    return `<th class="${c.cls || ''} ${c.sort ? 'sortable' : ''} ${c.hideSm ? 'hide-sm' : ''}" ${c.sort ? `data-sort="${c.sortKey || c.key}"` : ''}>${esc(c.label)}${arrow}</th>`;
  }).join('');
  const body = rows.map((r) => {
    const link = opts.rowLink ? opts.rowLink(r) : null;
    return `<tr data-id="${esc(r.id)}" class="${link ? 'clickable' : ''} ${sel.has(r.id) ? 'selected' : ''}" ${link ? `data-href="${esc(link)}"` : ''}>
      ${opts.selectable ? `<td class="w-check"><input type="checkbox" class="row-sel" value="${esc(r.id)}" ${sel.has(r.id) ? 'checked' : ''}></td>` : ''}
      ${columns.map((c) => `<td class="${c.cls || ''} ${c.hideSm ? 'hide-sm' : ''}" data-label="${esc(c.label)}">${c.render ? c.render(r) : esc(r[c.key] ?? '')}</td>`).join('')}
    </tr>`;
  }).join('');
  return `<div class="table-wrap"><table class="table ${opts.selectable ? 'has-sel' : ''}">
    <thead><tr>${opts.selectable ? `<th class="w-check"><input type="checkbox" class="all-sel" ${allSel ? 'checked' : ''}></th>` : ''}${head}</tr></thead>
    <tbody>${body}</tbody>${opts.footer ? `<tfoot>${opts.footer}</tfoot>` : ''}</table></div>`;
}

/** Podpina zdarzenia tabeli: sortowanie, klik w wiersz, zaznaczanie. */
export function bindTable(el, { onSort, onSelect, selected } = {}) {
  el.addEventListener('click', (e) => {
    const th = e.target.closest('th[data-sort]');
    if (th && onSort) return onSort(th.dataset.sort);
    if (e.target.closest('input, button, a, select, label')) return;
    const tr = e.target.closest('tr[data-href]');
    if (tr) location.hash = tr.dataset.href;
  });
  el.addEventListener('change', (e) => {
    if (!selected) return;
    if (e.target.classList.contains('row-sel')) {
      e.target.checked ? selected.add(e.target.value) : selected.delete(e.target.value);
      e.target.closest('tr').classList.toggle('selected', e.target.checked);
      onSelect && onSelect();
    } else if (e.target.classList.contains('all-sel')) {
      el.querySelectorAll('.row-sel').forEach((cb) => {
        cb.checked = e.target.checked;
        e.target.checked ? selected.add(cb.value) : selected.delete(cb.value);
        cb.closest('tr').classList.toggle('selected', cb.checked);
      });
      onSelect && onSelect();
    }
  });
}

export function pager({ page, pageSize, total }) {
  const pages = Math.max(1, Math.ceil(total / pageSize));
  return `<div class="pager"><span class="muted">${total} pozycji</span>
    <select data-pagesize>${[25, 50, 100, 250, 500].map((n) => `<option ${n === pageSize ? 'selected' : ''}>${n}</option>`).join('')}</select>
    <button class="btn sm" data-page="${page - 1}" ${page <= 1 ? 'disabled' : ''}>‹</button>
    <span>${page} / ${pages}</span>
    <button class="btn sm" data-page="${page + 1}" ${page >= pages ? 'disabled' : ''}>›</button></div>`;
}

export function debounce(fn, ms = 250) {
  let t;
  return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); };
}

export function options(list, value, emptyLabel) {
  const norm = (Array.isArray(list) ? list : Object.entries(list)).map((o) => (Array.isArray(o) ? o : [o.id, o.name]));
  return (emptyLabel !== undefined ? `<option value="">${esc(emptyLabel)}</option>` : '') +
    norm.map(([v, l]) => `<option value="${esc(v)}" ${String(v) === String(value ?? '') ? 'selected' : ''}>${esc(l)}</option>`).join('');
}

export function pickFile({ accept = '', multiple = false } = {}) {
  return new Promise((resolve) => {
    const i = document.createElement('input');
    i.type = 'file'; i.accept = accept; i.multiple = multiple;
    i.onchange = () => resolve([...i.files]);
    i.click();
  });
}
export function readText(file) {
  return new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result); r.onerror = rej; r.readAsText(file, 'utf-8'); });
}
