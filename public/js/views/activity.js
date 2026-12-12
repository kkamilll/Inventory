import { get, esc, qs, datetime, ACTIONS } from '../core.js';
import { renderTable, pager, debounce, options } from '../ui.js';

const ENTITY = { assets: 'Zasób', users: 'Użytkownik', audits: 'Inwentaryzacja', consumables: 'Materiał', settings: 'Ustawienia', branches: 'Oddział', locations: 'Lokalizacja', categories: 'Kategoria', suppliers: 'Dostawca', employees: 'Pracownik', licenses: 'Licencja', maintenance: 'Serwis' };
const LINK = { assets: '#/assets/', audits: '#/audits/', employees: '#/employees/' };

export async function render(el, ctx) {
  const f = { q: '', action: '', entity: '', from: '', to: '', page: 1, page_size: 100, ...ctx.query };
  f.page = Number(f.page) || 1;
  el.innerHTML = `<div class="page-head"><div><h1>Dziennik zmian</h1><div class="muted">Kto, co i kiedy zmienił w systemie</div></div></div>
  <div class="card"><div class="toolbar">
    <input type="search" name="q" placeholder="Szukaj w opisie lub użytkowniku" value="${esc(f.q)}">
    <select name="action">${options(Object.entries(ACTIONS), f.action, 'Każda operacja')}</select>
    <select name="entity">${options(Object.entries(ENTITY), f.entity, 'Każdy obiekt')}</select>
    <label class="row small">od <input type="date" name="from" value="${esc(f.from)}"></label>
    <label class="row small">do <input type="date" name="to" value="${esc(f.to)}"></label>
  </div><div class="tbl"></div><div class="pg"></div></div>`;
  async function load() {
    const r = await get('/activity' + qs(f));
    if (!ctx.isCurrent()) return;
    el.querySelector('.tbl').innerHTML = renderTable([
      { key: 'at', label: 'Kiedy', render: (a) => `<span class="nowrap">${datetime(a.at)}</span>` },
      { key: 'user_name', label: 'Użytkownik' },
      { key: 'action', label: 'Operacja', render: (a) => `<span class="badge">${esc(ACTIONS[a.action] || a.action)}</span>` },
      { key: 'summary', label: 'Opis', render: (a) => `${esc(a.summary || '')}${LINK[a.entity] && a.entity_id ? ` <a href="${LINK[a.entity]}${a.entity_id}">→</a>` : ''}` },
    ], r.rows, { empty: 'Brak wpisów' });
    el.querySelector('.pg').innerHTML = pager({ page: r.page, pageSize: r.page_size, total: r.total });
  }
  el.querySelector('.toolbar').addEventListener('change', (e) => { if (e.target.name && e.target.name !== 'q') { f[e.target.name] = e.target.value; f.page = 1; load(); } });
  el.querySelector('[name=q]').addEventListener('input', debounce((e) => { f.q = e.target.value; f.page = 1; load(); }, 300));
  el.querySelector('.pg').addEventListener('click', (e) => { if (e.target.dataset.page) { f.page = Number(e.target.dataset.page); load(); } });
  el.querySelector('.pg').addEventListener('change', (e) => { if (e.target.dataset.pagesize !== undefined) { f.page_size = Number(e.target.value); f.page = 1; load(); } });
  await load();
}
