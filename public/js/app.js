import { state, api, get, post, can, esc, loadLookups, ApiError } from './core.js';
import { toast, toastError, formModal, debounce, confirmDialog } from './ui.js';

// ---------- Aplikacja instalowalna (PWA) + praca offline ----------
if ('serviceWorker' in navigator && window.isSecureContext) {
  navigator.serviceWorker.register('/sw.js').catch(() => {});
}
/** Po wylogowaniu usuwa dane zapisane do pracy offline (żeby nie zostały na wspólnym urządzeniu). */
async function clearOfflineData() {
  try {
    navigator.serviceWorker?.controller?.postMessage('clear-api-cache');
    if (window.caches) for (const k of await caches.keys()) if (k.startsWith('inv-api')) await caches.delete(k);
  } catch { /* brak wsparcia */ }
}

const root = document.getElementById('root');

// ---------- Trasy ----------
const ROUTES = [
  ['dashboard', 'dashboard', 'render'],
  ['assets', 'assets', 'list'],
  ['assets/new', 'assets', 'create'],
  ['assets/:id', 'assets', 'detail'],
  ['scan', 'scan', 'render'],
  ['assignments', 'assignments', 'render'],
  ['transfers', 'transfers', 'render'],
  ['maintenance', 'maintenance', 'render'],
  ['audits', 'audits', 'list'],
  ['audits/:id', 'audits', 'detail'],
  ['consumables', 'consumables', 'render'],
  ['licenses', 'simple', 'licenses'],
  ['employees', 'simple', 'employees'],
  ['employees/:id', 'employee', 'render'],
  ['branches', 'simple', 'branches'],
  ['locations', 'simple', 'locations'],
  ['categories', 'simple', 'categories'],
  ['suppliers', 'simple', 'suppliers'],
  ['users', 'simple', 'users'],
  ['reports', 'reports', 'list'],
  ['reports/:id', 'reports', 'detail'],
  ['activity', 'activity', 'render'],
  ['settings', 'settings', 'render'],
];

const NAV = [
  { group: 'Główne' },
  { to: 'dashboard', icon: '📊', label: 'Pulpit' },
  { to: 'assets', icon: '📦', label: 'Zasoby' },
  { to: 'scan', icon: '📷', label: 'Skanuj kod' },
  { to: 'assignments', icon: '🤝', label: 'Wydania i zwroty' },
  { to: 'transfers', icon: '🚚', label: 'Transfery' },
  { to: 'maintenance', icon: '🔧', label: 'Serwis' },
  { to: 'audits', icon: '✅', label: 'Inwentaryzacja' },
  { group: 'Magazyn i licencje' },
  { to: 'consumables', icon: '🧰', label: 'Materiały' },
  { to: 'licenses', icon: '🔑', label: 'Licencje' },
  { group: 'Słowniki' },
  { to: 'employees', icon: '👥', label: 'Pracownicy' },
  { to: 'branches', icon: '🏢', label: 'Oddziały' },
  { to: 'locations', icon: '📍', label: 'Lokalizacje' },
  { to: 'categories', icon: '🏷️', label: 'Kategorie' },
  { to: 'suppliers', icon: '🏭', label: 'Dostawcy' },
  { group: 'Analiza' },
  { to: 'reports', icon: '📈', label: 'Raporty', perm: 'reports.view' },
  { to: 'activity', icon: '🕓', label: 'Dziennik zmian' },
  { group: 'Administracja', perm: 'users.manage' },
  { to: 'users', icon: '🔐', label: 'Użytkownicy', perm: 'users.manage' },
  { to: 'settings', icon: '⚙️', label: 'Ustawienia', perm: 'settings.manage' },
];

function matchRoute(path) {
  const parts = path.split('/').filter(Boolean);
  for (const [pattern, mod, fn] of ROUTES) {
    const pp = pattern.split('/');
    if (pp.length !== parts.length) continue;
    const params = {};
    if (pp.every((p, i) => (p.startsWith(':') ? ((params[p.slice(1)] = decodeURIComponent(parts[i])), true) : p === parts[i]))) return { mod, fn, params };
  }
  return null;
}

function parseHash() {
  const h = location.hash.replace(/^#\/?/, '');
  const [path, q = ''] = h.split('?');
  return { path: path || 'dashboard', query: Object.fromEntries(new URLSearchParams(q)) };
}

let renderSeq = 0;
async function route() {
  if (!state.user) return;
  const { path, query } = parseHash();
  const m = matchRoute(path);
  const old = document.getElementById('content');
  if (!old) return;
  // świeży kontener = brak nasłuchiwaczy pozostawionych przez poprzedni widok
  const content = old.cloneNode(false);
  old.replaceWith(content);
  document.querySelectorAll('.nav a').forEach((a) => a.classList.toggle('active', path === a.dataset.to || path.startsWith(a.dataset.to + '/')));
  document.querySelector('.sidebar')?.classList.remove('open');
  if (!m) { content.innerHTML = '<div class="empty"><div class="big">🤷</div>Nie znaleziono strony</div>'; return; }
  const seq = ++renderSeq;
  try {
    await loadLookups();
    const mod = await import(`./views/${m.mod}.js`);
    if (seq !== renderSeq) return;
    content.innerHTML = '<div class="muted" style="padding:30px">Ładowanie…</div>';
    const ctx = { params: m.params, query, path, isCurrent: () => seq === renderSeq };
    await mod[m.fn](content, ctx);
    window.scrollTo(0, 0);
  } catch (e) {
    if (seq !== renderSeq) return;
    if (e instanceof ApiError && e.status === 401) return;
    if (e instanceof ApiError && e.status === 403) {
      content.innerHTML = '<div class="empty"><div class="big">🔒</div>Nie masz dostępu do tej sekcji.<br><span class="small">Poproś administratora o nadanie odpowiedniej roli.</span></div>';
      return;
    }
    content.innerHTML = `<div class="alert">Błąd: ${esc(e.message)}</div>`;
    console.error(e);
  }
}

export function navigate(hash) {
  if (location.hash === hash) route(); else location.hash = hash;
}
export const refresh = () => route();

// ---------- Logowanie ----------
function renderLogin(message) {
  root.innerHTML = `<div class="login"><div class="card">
    <div class="brand" style="padding:0;color:inherit"><div class="logo">📦</div><div><h1>Inwentaryzacja</h1><span class="muted">Ewidencja majątku firmy</span></div></div>
    ${message ? `<div class="alert" style="margin-top:16px">${esc(message)}</div>` : ''}
    <form id="login-form">
      <label>E-mail<input type="email" name="email" required autocomplete="username" autofocus></label>
      <label>Hasło<input type="password" name="password" required autocomplete="current-password"></label>
      <div class="alert hidden" id="login-err"></div>
      <button class="btn primary" style="justify-content:center">Zaloguj się</button>
    </form></div></div>`;
  const form = document.getElementById('login-form');
  form.onsubmit = async (e) => {
    e.preventDefault();
    const btn = form.querySelector('button');
    btn.disabled = true;
    try {
      await post('/auth/login', { email: form.email.value, password: form.password.value });
      await boot();
    } catch (err) {
      const box = document.getElementById('login-err');
      box.textContent = err.message;
      box.classList.remove('hidden');
    } finally { btn.disabled = false; }
  };
}

// ---------- Układ ----------
function renderLayout() {
  const u = state.user;
  const initials = u.name.split(/\s+/).map((x) => x[0]).slice(0, 2).join('').toUpperCase();
  const nav = NAV.filter((n) => !n.perm || can(n.perm)).map((n) => n.group
    ? `<div class="group">${esc(n.group)}</div>`
    : `<a href="#/${n.to}" data-to="${n.to}"><span class="ico">${n.icon}</span>${esc(n.label)}</a>`).join('');
  root.innerHTML = `<div class="app">
    <aside class="sidebar"><div class="brand"><div class="logo">📦</div><div>Inwentaryzacja<small>${esc(state.settings.company_name || '')}</small></div></div>
      <nav class="nav">${nav}</nav></aside>
    <div class="main">
      <header class="topbar">
        <button class="btn ghost icon menu-btn" id="menu-btn" aria-label="Menu">☰</button>
        <div class="search-global"><input type="search" id="gsearch" placeholder="Szukaj: nr inwentarzowy, nazwa, nr seryjny, pracownik…  ( / )"><div class="search-results hidden" id="gresults"></div></div>
        <div class="grow"></div>
        <button class="btn ghost icon" id="theme-btn" title="Motyw jasny / ciemny">🌓</button>
        <div class="user-chip" id="user-chip"><div class="avatar">${esc(initials)}</div><div class="uname"><div>${esc(u.name)}</div><div class="small muted">${esc(u.role_label)}</div></div>
          <div class="dropdown hidden" id="user-menu">
            <button data-act="password">🔒 Zmień hasło</button>
            <button data-act="logout">🚪 Wyloguj</button>
            <button data-act="logout-all">🔐 Wyloguj ze wszystkich urządzeń</button>
          </div></div>
      </header>
      <main class="content" id="content"></main>
    </div></div>`;

  document.getElementById('menu-btn').onclick = () => document.querySelector('.sidebar').classList.toggle('open');
  document.getElementById('theme-btn').onclick = () => {
    const t = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
    document.documentElement.dataset.theme = t;
    localStorage.setItem('theme', t);
  };
  const chip = document.getElementById('user-chip');
  const menu = document.getElementById('user-menu');
  chip.onclick = (e) => { e.stopPropagation(); menu.classList.toggle('hidden'); };
  document.addEventListener('click', () => menu.classList.add('hidden'));
  menu.onclick = async (e) => {
    const act = e.target.closest('[data-act]')?.dataset.act;
    if (act === 'logout' || act === 'logout-all') {
      if (act === 'logout-all' && !(await confirmDialog('Zakończyć sesje na wszystkich urządzeniach (także tym)?', { ok: 'Wyloguj wszędzie' }))) return;
      await post(act === 'logout' ? '/auth/logout' : '/auth/logout-all');
      state.user = null;
      await clearOfflineData();
      location.hash = '';
      renderLogin();
    }
    if (act === 'password') changePassword();
  };
  bindGlobalSearch();
}

function changePassword() {
  formModal({
    title: 'Zmiana hasła',
    fields: [
      { name: 'current', label: 'Obecne hasło', type: 'password', required: true, full: true, autocomplete: 'current-password' },
      { name: 'next', label: 'Nowe hasło (min. 8 znaków)', type: 'password', required: true, full: true, autocomplete: 'new-password' },
      { name: 'next2', label: 'Powtórz nowe hasło', type: 'password', required: true, full: true, autocomplete: 'new-password' },
    ],
    onSubmit: async (d) => {
      if (d.next !== d.next2) throw new Error('Hasła nie są identyczne');
      await post('/auth/password', d);
      toast('Hasło zostało zmienione', 'ok');
    },
  });
}

function bindGlobalSearch() {
  const input = document.getElementById('gsearch');
  const box = document.getElementById('gresults');
  let sel = -1;
  const run = debounce(async () => {
    const q = input.value.trim();
    if (q.length < 2) { box.classList.add('hidden'); return; }
    try {
      const r = await get('/search?q=' + encodeURIComponent(q));
      const items = [
        ...(r.assets.length ? ['<div class="sec">Zasoby</div>'] : []),
        ...r.assets.map((a) => `<a href="#/assets/${a.id}"><span class="tag">${esc(a.tag)}</span> — ${esc(a.name)} ${a.serial ? `<span class="muted small">SN ${esc(a.serial)}</span>` : ''}</a>`),
        ...(r.employees.length ? ['<div class="sec">Pracownicy</div>'] : []),
        ...r.employees.map((e) => `<a href="#/employees/${e.id}">👤 ${esc(e.name)} <span class="muted small">${esc(e.department || '')}</span></a>`),
      ];
      box.innerHTML = items.length ? items.join('') + `<a href="#/assets?q=${encodeURIComponent(q)}" class="muted">Pokaż wszystkie wyniki w zasobach →</a>` : '<div class="empty">Brak wyników</div>';
      box.classList.remove('hidden');
      sel = -1;
    } catch { /* ignoruj */ }
  });
  input.addEventListener('input', run);
  input.addEventListener('keydown', (e) => {
    const links = [...box.querySelectorAll('a')];
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      sel = Math.max(0, Math.min(links.length - 1, sel + (e.key === 'ArrowDown' ? 1 : -1)));
      links.forEach((l, i) => l.classList.toggle('sel', i === sel));
    } else if (e.key === 'Enter') {
      const target = links[sel] || links[0];
      if (target) { location.hash = target.getAttribute('href'); box.classList.add('hidden'); input.blur(); }
    } else if (e.key === 'Escape') { box.classList.add('hidden'); input.blur(); }
  });
  box.addEventListener('click', () => { box.classList.add('hidden'); input.value = ''; });
  document.addEventListener('click', (e) => { if (!e.target.closest('.search-global')) box.classList.add('hidden'); });
  document.addEventListener('keydown', (e) => {
    if (e.key === '/' && !e.target.closest('input, textarea, select')) { e.preventDefault(); input.focus(); }
  });
}

// ---------- Start ----------
async function boot() {
  // Link z kodu QR: /a/<nr inwentarzowy> → wyszukanie zasobu
  const m = location.pathname.match(/^\/a\/(.+)$/);
  if (m) {
    history.replaceState(null, '', '/#/scan?code=' + encodeURIComponent(decodeURIComponent(m[1])));
  }
  try {
    const me = await get('/auth/me');
    state.user = me.user;
    state.settings = me.settings;
  } catch {
    return renderLogin();
  }
  document.title = `Inwentaryzacja — ${state.settings.company_name || ''}`;
  renderLayout();
  route();
}

window.addEventListener('hashchange', route);
window.addEventListener('auth:lost', () => renderLogin('Sesja wygasła — zaloguj się ponownie'));
boot();
