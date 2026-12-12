// Wspólne: stan aplikacji, API, formatowanie, słowniki etykiet.
export const state = { user: null, settings: {}, lookups: null };

export class ApiError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

export async function api(method, url, body, opts = {}) {
  const headers = { 'X-Requested-With': 'inventory', ...(opts.headers || {}) };
  let payload = body;
  if (body !== undefined && !opts.raw) { headers['Content-Type'] = 'application/json'; payload = JSON.stringify(body); }
  const res = await fetch('/api' + url, { method, headers, body: payload, credentials: 'same-origin' });
  const ct = res.headers.get('content-type') || '';
  const data = ct.includes('application/json') ? await res.json() : await res.text();
  if (!res.ok) {
    if (res.status === 401 && !url.startsWith('/auth/')) { state.user = null; window.dispatchEvent(new Event('auth:lost')); }
    throw new ApiError(res.status, (data && data.error) || `Błąd ${res.status}`);
  }
  return data;
}
export const get = (url) => api('GET', url);
export const post = (url, body = {}) => api('POST', url, body);
export const put = (url, body = {}) => api('PUT', url, body);
export const del = (url) => api('DELETE', url);

export function can(perm) {
  const p = state.user?.permissions || [];
  return p.includes('*') || p.includes(perm);
}

export async function loadLookups(force = false) {
  if (!state.lookups || force) state.lookups = await get('/lookups');
  return state.lookups;
}
export function invalidateLookups() { state.lookups = null; }

export function qs(obj) {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(obj || {})) if (v !== undefined && v !== null && v !== '') p.set(k, v);
  const s = p.toString();
  return s ? '?' + s : '';
}

// ---------- Formatowanie ----------
export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
/** Kolor do atrybutu style — tylko #hex, inaczej kolor domyślny (ochrona przed wstrzyknięciem HTML/CSS). */
export const safeColor = (c, fallback = '#94a3b8') => (/^#[0-9a-fA-F]{3,8}$/.test(c || '') ? c : fallback);
export function money(v) {
  if (v === null || v === undefined || v === '') return '—';
  return Number(v).toLocaleString('pl-PL', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' ' + (state.settings.currency || 'PLN');
}
export function num(v, d = 0) {
  if (v === null || v === undefined || v === '') return '—';
  return Number(v).toLocaleString('pl-PL', { maximumFractionDigits: d });
}
export function date(v) {
  if (!v) return '—';
  const s = String(v).slice(0, 10).split('-');
  return s.length === 3 ? `${s[2]}.${s[1]}.${s[0]}` : v;
}
export function datetime(v) {
  if (!v) return '—';
  const d = new Date(v);
  return d.toLocaleString('pl-PL', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
}
export function ago(v) {
  if (!v) return '';
  const s = (Date.now() - new Date(v)) / 1000;
  if (s < 60) return 'przed chwilą';
  if (s < 3600) return `${Math.floor(s / 60)} min temu`;
  if (s < 86400) return `${Math.floor(s / 3600)} godz. temu`;
  if (s < 86400 * 30) return `${Math.floor(s / 86400)} dni temu`;
  return date(v);
}
export function today() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
export function daysUntil(d) {
  if (!d) return null;
  return Math.round((new Date(d + 'T12:00:00') - new Date(today() + 'T12:00:00')) / 86400000);
}

// ---------- Słowniki etykiet ----------
export const STATUS = {
  available: ['Dostępny', 'ok'], assigned: ['Wydany', 'primary'], reserved: ['Zarezerwowany', 'violet'], repair: ['W serwisie', 'warn'],
  transit: ['W transporcie', 'info'], lost: ['Zaginiony', 'danger'], retired: ['Wycofany', ''], disposed: ['Zutylizowany', ''],
};
export const MANUAL_STATUSES = ['available', 'reserved', 'repair', 'lost', 'retired', 'disposed'];
export const CONDITION = { new: 'Nowy', good: 'Dobry', fair: 'Używany', damaged: 'Uszkodzony', broken: 'Niesprawny' };
export const OWNERSHIP = { owned: 'Własny', leased: 'Leasing', rented: 'Najem', private: 'Prywatny' };
export const MAINT_KIND = { repair: 'Naprawa', service: 'Konserwacja', inspection: 'Przegląd', upgrade: 'Rozbudowa', warranty: 'Gwarancja', other: 'Inne' };
export const SUPPLIER_KIND = { supplier: 'Dostawca', lessor: 'Leasingodawca', service: 'Serwis', vendor: 'Producent', other: 'Inny' };
export const BILLING = { 'one-time': 'Jednorazowo', monthly: 'Miesięcznie', yearly: 'Rocznie' };
export const ACTIONS = {
  create: 'Dodanie', update: 'Zmiana', delete: 'Usunięcie', assign: 'Wydanie', return: 'Zwrot', transfer: 'Transfer', maintenance: 'Serwis',
  audit: 'Inwentaryzacja', login: 'Logowanie', import: 'Import', stock: 'Magazyn', attach: 'Załącznik', backup: 'Kopia', restore: 'Przywrócenie', seed: 'Dane demo',
};

export function statusBadge(s) {
  const [l, c] = STATUS[s] || [s, ''];
  return `<span class="badge ${c}">${esc(l)}</span>`;
}
export function conditionBadge(c) {
  if (!c) return '—';
  const cls = { new: 'ok', good: 'ok', fair: '', damaged: 'warn', broken: 'danger' }[c] || '';
  return `<span class="badge ${cls}">${esc(CONDITION[c] || c)}</span>`;
}
export function dueBadge(d, returned) {
  if (returned) return `<span class="badge">zwrócono ${date(returned)}</span>`;
  if (!d) return '<span class="muted">bezterminowo</span>';
  const n = daysUntil(d);
  if (n < 0) return `<span class="badge danger">${date(d)} · ${-n} dni po terminie</span>`;
  if (n <= 14) return `<span class="badge warn">${date(d)} · za ${n} dni</span>`;
  return date(d);
}
export function expiryBadge(d, warnDays = 30) {
  if (!d) return '—';
  const n = daysUntil(d);
  if (n < 0) return `<span class="badge danger">${date(d)} (wygasła)</span>`;
  if (n <= warnDays) return `<span class="badge warn">${date(d)} (${n} dni)</span>`;
  return date(d);
}

export function download(url) {
  const a = document.createElement('a');
  a.href = '/api' + url;
  a.rel = 'noopener';
  document.body.appendChild(a);
  a.click();
  a.remove();
}
export function openWindow(url) { window.open('/api' + url, '_blank', 'noopener'); }
