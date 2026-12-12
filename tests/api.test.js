'use strict';
// Testy integracyjne API na tymczasowej bazie SQLite.  Uruchom: npm test
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const os = require('os');
const path = require('path');
const fs = require('fs');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'inventory-test-'));
process.env.DATA_DIR = tmp;
// Domyślnie SQLite; aby przetestować PostgreSQL: TEST_DATABASE_URL=postgres://... npm test (baza musi być pusta)
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL || '';
process.env.ADMIN_EMAIL = 'admin@test.pl';
process.env.ADMIN_PASSWORD = 'admin-test-123';

let server, base, cookie = '';

async function api(method, url, body, { raw = false, headers = {} } = {}) {
  const res = await fetch(base + url, {
    method,
    headers: { 'X-Requested-With': 'inventory', Cookie: cookie, ...(body && !raw ? { 'Content-Type': 'application/json' } : {}), ...headers },
    body: body ? (raw ? body : JSON.stringify(body)) : undefined,
  });
  const set = res.headers.get('set-cookie');
  if (set) cookie = set.split(';')[0];
  const ct = res.headers.get('content-type') || '';
  const data = ct.includes('json') ? await res.json() : await res.text();
  return { status: res.status, data };
}

before(async () => {
  const { createApp } = require('../server/index');
  const app = await createApp();
  server = app.listen(0);
  base = `http://127.0.0.1:${server.address().port}`;
});
after(async () => {
  server.close();
  const { db } = require('../server/db');
  await db.close();
  fs.rmSync(tmp, { recursive: true, force: true });
});

test('wymaga logowania i odrzuca złe hasło', async () => {
  assert.equal((await api('GET', '/api/assets')).status, 401);
  assert.equal((await api('POST', '/api/auth/login', { email: 'admin@test.pl', password: 'zle' })).status, 401);
  const ok = await api('POST', '/api/auth/login', { email: 'admin@test.pl', password: 'admin-test-123' });
  assert.equal(ok.status, 200);
  assert.equal(ok.data.user.role, 'admin');
});

test('CSRF: zapytanie modyfikujące bez nagłówka jest odrzucane', async () => {
  const res = await fetch(base + '/api/branches', { method: 'POST', headers: { Cookie: cookie, 'Content-Type': 'application/json' }, body: '{"name":"x"}' });
  assert.equal(res.status, 403);
});

let branch, branch2, cat, emp, asset, asset2;

test('słowniki: oddziały, kategorie, pracownicy', async () => {
  branch = (await api('POST', '/api/branches', { name: 'Centrala', is_hq: true })).data;
  branch2 = (await api('POST', '/api/branches', { name: 'Filia' })).data;
  cat = (await api('POST', '/api/categories', { name: 'Laptopy', prefix: 'LAP', fields: [{ key: 'cpu', label: 'CPU' }] })).data;
  emp = (await api('POST', '/api/employees', { first_name: 'Jan', last_name: 'Kowalski', branch_id: branch.id, active: true })).data;
  assert.ok(branch.id && cat.id && emp.id);
  assert.equal(emp.full_name, 'Jan Kowalski');
  assert.equal((await api('POST', '/api/branches', {})).status, 400);
});

test('zasoby: automatyczny numer, edycja, wyszukiwanie, kopiowanie', async () => {
  const r = await api('POST', '/api/assets', { name: 'Dell Latitude', category_id: cat.id, branch_id: branch.id, serial: 'SN123', purchase_price: '4 500,50', custom: { cpu: 'i7' } });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  asset = r.data;
  assert.equal(asset.tag, 'LAP-00001');
  assert.equal(asset.purchase_price, 4500.5);
  asset2 = (await api('POST', '/api/assets/' + asset.id + '/duplicate')).data;
  assert.equal(asset2.tag, 'LAP-00002');
  const list = await api('GET', '/api/assets?q=sn123');
  assert.equal(list.data.total, 1);
  const lookup = await api('GET', '/api/assets/lookup?code=' + encodeURIComponent('https://x.pl/a/LAP-00001'));
  assert.equal(lookup.data.id, asset.id);
  const multi = await api('POST', '/api/assets', { name: 'Monitor', copies: 3 });
  assert.equal(multi.data.ids.length, 3);
  assert.equal((await api('POST', '/api/assets', { name: 'X', tag: 'LAP-00001' })).status, 409);
});

test('wydanie i zwrot', async () => {
  const r = await api('POST', '/api/assignments', { asset_ids: [asset.id], employee_id: emp.id, due_at: '2020-01-01' });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  assert.equal((await api('GET', '/api/assets/' + asset.id)).data.asset.status, 'assigned');
  assert.equal((await api('POST', '/api/assignments', { asset_ids: [asset.id], employee_id: emp.id })).status, 409);
  assert.equal((await api('PUT', '/api/assets/' + asset.id, { status: 'available' })).status, 409);
  const overdue = await api('GET', '/api/assignments?status=overdue');
  assert.equal(overdue.data.length, 1);
  const proto = await api('GET', '/api/assignments/protocol?ids=' + r.data.ids[0]);
  assert.match(proto.data, /PROTOKÓŁ WYDANIA/);
  assert.equal((await api('POST', '/api/assignments/return', { ids: r.data.ids, condition_in: 'damaged', asset_status: 'repair' })).status, 200);
  const a = (await api('GET', '/api/assets/' + asset.id)).data.asset;
  assert.equal(a.status, 'repair');
  assert.equal(a.employee_id, null);
});

test('transfer między oddziałami', async () => {
  const r = await api('POST', '/api/transfers', { asset_ids: [asset2.id], to_branch_id: branch2.id });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  const list = (await api('GET', '/api/transfers?status=in_transit')).data;
  assert.equal(list.length, 1);
  assert.equal((await api('POST', '/api/transfers/receive', { ids: [list[0].id] })).status, 200);
  const a = (await api('GET', '/api/assets/' + asset2.id)).data.asset;
  assert.equal(a.branch_id, branch2.id);
  assert.equal(a.status, 'available');
});

test('serwis', async () => {
  const m = (await api('POST', '/api/maintenance', { asset_id: asset2.id, title: 'Wymiana baterii', set_repair: true })).data;
  assert.equal((await api('GET', '/api/assets/' + asset2.id)).data.asset.status, 'repair');
  await api('POST', `/api/maintenance/${m.id}/close`, { cost: 250 });
  assert.equal((await api('GET', '/api/assets/' + asset2.id)).data.asset.status, 'available');
});

test('inwentaryzacja: skanowanie i rozliczenie', async () => {
  await api('PUT', '/api/assets/' + asset.id, { status: 'available', branch_id: branch.id });
  const audit = (await api('POST', '/api/audits', { name: 'Spis', branch_id: branch.id })).data;
  assert.equal(audit.expected_count, 1);
  assert.equal((await api('POST', `/api/audits/${audit.id}/scan`, { code: 'LAP-00001' })).data.result, 'found');
  assert.equal((await api('POST', `/api/audits/${audit.id}/scan`, { code: 'lap-00001' })).data.result, 'duplicate');
  assert.equal((await api('POST', `/api/audits/${audit.id}/scan`, { code: 'LAP-00002' })).data.result, 'unexpected');
  assert.equal((await api('POST', `/api/audits/${audit.id}/scan`, { code: 'XYZ' })).data.result, 'unknown');
  const closed = (await api('POST', `/api/audits/${audit.id}/close`, { apply: true })).data;
  assert.equal(closed.status, 'closed');
  assert.equal((await api('GET', '/api/assets/' + asset2.id)).data.asset.branch_id, branch.id);
});

test('materiały: przyjęcie, wydanie, brak stanu', async () => {
  const c = (await api('POST', '/api/consumables', { name: 'Toner', min_quantity: 2 })).data;
  await api('POST', `/api/consumables/${c.id}/move`, { kind: 'in', quantity: 5 });
  const after = (await api('POST', `/api/consumables/${c.id}/move`, { kind: 'out', quantity: 4 })).data;
  assert.equal(after.quantity, 1);
  assert.equal(after.low, 1);
  assert.equal((await api('POST', `/api/consumables/${c.id}/move`, { kind: 'out', quantity: 4 })).status, 409);
});

test('CSV: eksport i import', async () => {
  const csv = await api('GET', '/api/assets/export.csv');
  assert.match(csv.data, /Nr inwentarzowy;Nazwa/);
  const imp = await api('POST', '/api/assets/import', { csv: 'Nazwa;Kategoria;Oddział;Cena zakupu\nKrzesło;Meble;Centrala;900,00\n;brak;;' });
  assert.equal(imp.data.created, 1);
  assert.equal(imp.data.errors.length, 1);
});

test('raporty, pulpit, kopia zapasowa, uprawnienia', async () => {
  const d = (await api('GET', '/api/reports/dashboard')).data;
  assert.ok(d.total >= 5);
  for (const rep of (await api('GET', '/api/reports')).data) {
    const r = await api('GET', '/api/reports/' + rep.id);
    assert.equal(r.status, 200, rep.id);
  }
  const backup = (await api('GET', '/api/admin/backup')).data;
  assert.ok(backup.tables.assets.length >= 5);
  assert.equal((await api('POST', '/api/admin/restore', backup)).status, 200);

  await api('POST', '/api/users', { email: 'view@test.pl', name: 'Viewer', role: 'viewer', password: 'viewer-123' });
  await api('POST', '/api/auth/login', { email: 'view@test.pl', password: 'viewer-123' });
  assert.equal((await api('POST', '/api/assets', { name: 'X' })).status, 403);
  const list = (await api('GET', '/api/assets')).data;
  assert.equal(list.rows[0].purchase_price, undefined);
  const asg = (await api('GET', '/api/assignments?status=all')).data;
  assert.ok(asg.length && asg.every((x) => x.purchase_price === undefined));
});

test('nagłówki bezpieczeństwa (CSP)', async () => {
  const res = await fetch(base + '/');
  assert.match(res.headers.get('content-security-policy'), /script-src 'self'/);
  assert.equal(res.headers.get('x-frame-options'), 'SAMEORIGIN');
});

test('zmiana hasła unieważnia inne sesje, bieżąca zostaje', async () => {
  await api('POST', '/api/auth/login', { email: 'admin@test.pl', password: 'admin-test-123' });
  const other = cookie; // „drugie urządzenie”
  await api('POST', '/api/auth/login', { email: 'admin@test.pl', password: 'admin-test-123' });
  assert.equal((await api('POST', '/api/auth/password', { current: 'admin-test-123', next: 'nowe-haslo-123' })).status, 200);
  assert.equal((await api('GET', '/api/auth/me')).status, 200); // bieżąca sesja działa (nowe ciasteczko)
  const mine = cookie;
  cookie = other;
  assert.equal((await api('GET', '/api/auth/me')).status, 401); // stara sesja wylogowana
  cookie = mine;
  await api('POST', '/api/auth/password', { current: 'nowe-haslo-123', next: 'admin-test-123' });
});

test('podpis przy wydaniu, licencje z limitem stanowisk, kopie automatyczne', async () => {
  await api('POST', '/api/auth/login', { email: 'admin@test.pl', password: 'admin-test-123' });
  const a = (await api('POST', '/api/assets', { name: 'Telefon' })).data;
  const sig = 'data:image/png;base64,iVBORw0KGgo=';
  assert.equal((await api('POST', '/api/assignments', { asset_ids: [a.id], employee_id: emp.id, signature_out: '<script>' })).status, 400);
  const r = await api('POST', '/api/assignments', { asset_ids: [a.id], employee_id: emp.id, signature_out: sig });
  assert.equal(r.status, 201);
  const row = (await api('GET', '/api/assignments?asset_id=' + a.id)).data[0];
  assert.equal(row.signed_out, true);
  assert.equal(row.signature_out, undefined); // listy bez obrazów
  assert.match((await api('GET', '/api/assignments/protocol?ids=' + r.data.ids[0])).data, /data:image\/png/);

  const lic = (await api('POST', '/api/licenses', { name: 'Office', seats: 1, license_key: 'SECRET' })).data;
  assert.equal((await api('POST', `/api/licenses/${lic.id}/assignments`, { employee_id: emp.id })).status, 201);
  assert.equal((await api('POST', `/api/licenses/${lic.id}/assignments`, { asset_id: a.id })).status, 409); // brak wolnych stanowisk
  assert.equal((await api('GET', '/api/licenses/assignments?employee_id=' + emp.id)).data.length, 1);

  const b = await api('POST', '/api/admin/backups');
  assert.equal(b.status, 201);
  assert.ok(b.data.backups.some((x) => x.name === b.data.name));
  assert.equal((await api('GET', '/api/admin/notifications/preview')).status, 200);
  assert.equal((await api('GET', '/api/admin/backups/..%2F.jwt-secret')).status, 404);
});

test('kolor kategorii nie przyjmuje HTML (ochrona przed XSS)', async () => {
  await api('POST', '/api/auth/login', { email: 'admin@test.pl', password: 'admin-test-123' });
  const bad = await api('POST', '/api/categories', { name: 'X', color: '"><img src=x onerror=alert(1)>' });
  assert.equal(bad.status, 400);
  assert.equal((await api('POST', '/api/categories', { name: 'Y', color: '#ff0000' })).status, 201);
});

test('klucz licencji niewidoczny dla roli „Podgląd”', async () => {
  await api('POST', '/api/auth/login', { email: 'view@test.pl', password: 'viewer-123' });
  const list = (await api('GET', '/api/licenses')).data;
  assert.ok(list.length);
  assert.ok(list.every((l) => l.license_key === undefined && l.cost === undefined));
});
