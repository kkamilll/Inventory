// Service worker: instalowalna aplikacja + praca offline (np. inwentaryzacja w piwnicy bez zasięgu).
// Strategia „najpierw sieć”: zawsze świeże dane i kod, a kopia z pamięci tylko gdy nie ma połączenia.
const SHELL = 'inv-shell-v2';
const API = 'inv-api-v1';
const FILES = [
  '/', '/index.html', '/css/app.css', '/icon.svg', '/manifest.webmanifest',
  '/js/app.js', '/js/core.js', '/js/ui.js', '/js/actions.js', '/js/scanner.js', '/js/theme.js', '/js/print.js', '/js/signature.js',
  ...['activity', 'assets', 'assignments', 'audits', 'consumables', 'dashboard', 'employee', 'maintenance', 'reports', 'scan', 'settings', 'simple', 'transfers']
    .map((v) => `/js/views/${v}.js`),
];
// Dane API, których kopię warto mieć offline (lista + karty; bez plików, CSV, kopii zapasowych i logowania)
const API_CACHEABLE = /^\/api\/(auth\/me|lookups|settings|audits|assets|employees|assignments|reports\/dashboard|consumables|licenses|branches|locations|categories|suppliers)(\/|\?|$)/;
const API_NEVER = /(export\.csv|format=csv|\/labels|\/protocol|\/sheet|qr\.svg|\/admin\/)/;

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(SHELL).then((c) => c.addAll(FILES)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== SHELL && k !== API).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('message', (e) => {
  if (e.data === 'clear-api-cache') caches.delete(API);
});

async function networkFirst(req, cacheName) {
  try {
    const res = await fetch(req);
    if (res.ok) (await caches.open(cacheName)).put(req, res.clone());
    return res;
  } catch (err) {
    const hit = await caches.match(req, { ignoreVary: true });
    if (hit) return hit;
    throw err;
  }
}

self.addEventListener('fetch', (e) => {
  const req = e.request;
  const url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== location.origin) return;
  if (url.pathname.startsWith('/api/')) {
    if (API_CACHEABLE.test(url.pathname + url.search) && !API_NEVER.test(url.pathname + url.search)) e.respondWith(networkFirst(req, API));
    return;
  }
  if (req.mode === 'navigate') {
    e.respondWith(fetch(req).catch(() => caches.match('/index.html')));
    return;
  }
  e.respondWith(networkFirst(req, SHELL));
});
