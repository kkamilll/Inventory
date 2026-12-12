'use strict';
// Dane demonstracyjne.  npm run seed        → czyści bazę i wgrywa przykładowe dane
//                       npm run seed:clean  → czyści bazę i zostawia tylko konto administratora
const { init, db } = require('../server/db');
const { TABLES } = require('../server/schema');
const { hashPassword } = require('../server/auth');
const { uuid, now, today, addDays, insertSql, setSetting } = require('../server/util');

const clean = process.argv.includes('--clean');
const rnd = (arr) => arr[Math.floor(Math.random() * arr.length)];
const between = (a, b) => Math.floor(a + Math.random() * (b - a + 1));

async function main() {
  if (process.env.NODE_ENV === 'production' && !process.argv.includes('--force')) {
    console.error('Odmowa: NODE_ENV=production. Ten skrypt KASUJE wszystkie dane i tworzy konta demo ze słabymi hasłami.\nJeśli na pewno tego chcesz, dodaj --force.');
    process.exit(1);
  }
  await init();
  await db.tx(async (t) => {
    for (const table of [...TABLES].reverse()) await t.run(`DELETE FROM ${table}`);
    const ins = (table, data) => t.run(...insertSql(table, { id: data.id || uuid(), ...data }));

    await ins('users', { email: 'admin@firma.pl', name: 'Administrator', password_hash: hashPassword('admin123'), role: 'admin', active: 1, created_at: now() });
    if (clean) return;

    await setSetting('company_name', 'Przykładowa Firma Sp. z o.o.', t);
    await setSetting('company_address', 'ul. Przykładowa 1, 00-001 Warszawa', t);
    await setSetting('company_tax_id', '525-000-00-00', t);

    // Oddziały i lokalizacje
    const branches = [
      { id: uuid(), name: 'Centrala Warszawa', code: 'WAW', city: 'Warszawa', address: 'ul. Przykładowa 1', is_hq: 1 },
      { id: uuid(), name: 'Oddział Kraków', code: 'KRK', city: 'Kraków', address: 'ul. Długa 10', is_hq: 0 },
      { id: uuid(), name: 'Oddział Gdańsk', code: 'GDN', city: 'Gdańsk', address: 'ul. Morska 5', is_hq: 0 },
    ];
    for (const b of branches) await ins('branches', { ...b, created_at: now() });
    const locations = [];
    for (const b of branches) {
      for (const name of ['Magazyn IT', 'Biuro — piętro 1', 'Biuro — piętro 2', 'Sala konferencyjna']) {
        const l = { id: uuid(), branch_id: b.id, name, created_at: now() };
        locations.push(l);
        await ins('locations', l);
      }
    }

    // Kategorie z polami dodatkowymi
    const cats = {
      laptop: { name: 'Laptopy', prefix: 'LAP', icon: '💻', color: '#3b82f6', depreciation_months: 36, fields: [{ key: 'cpu', label: 'Procesor' }, { key: 'ram', label: 'RAM' }, { key: 'disk', label: 'Dysk' }, { key: 'os', label: 'System' }] },
      desktop: { name: 'Komputery stacjonarne', prefix: 'PC', icon: '🖥️', color: '#6366f1', depreciation_months: 36, fields: [{ key: 'cpu', label: 'Procesor' }, { key: 'ram', label: 'RAM' }, { key: 'disk', label: 'Dysk' }] },
      monitor: { name: 'Monitory', prefix: 'MON', icon: '📺', color: '#14b8a6', depreciation_months: 60, fields: [{ key: 'size', label: 'Przekątna' }, { key: 'resolution', label: 'Rozdzielczość' }] },
      phone: { name: 'Telefony', prefix: 'TEL', icon: '📱', color: '#f59e0b', depreciation_months: 24, fields: [{ key: 'imei', label: 'IMEI' }, { key: 'number', label: 'Numer telefonu' }] },
      printer: { name: 'Drukarki', prefix: 'DRK', icon: '🖨️', color: '#ef4444', depreciation_months: 60, fields: [] },
      furniture: { name: 'Meble', prefix: 'MEB', icon: '🪑', color: '#a16207', depreciation_months: 120, fields: [] },
      network: { name: 'Sieć i serwery', prefix: 'NET', icon: '🛜', color: '#8b5cf6', depreciation_months: 60, fields: [{ key: 'ip', label: 'Adres IP' }, { key: 'mac', label: 'MAC' }] },
    };
    for (const c of Object.values(cats)) { c.id = uuid(); await ins('categories', { ...c, fields: JSON.stringify(c.fields), created_at: now() }); }

    // Dostawcy
    const sup = [
      { id: uuid(), name: 'Komputronik Biznes', kind: 'supplier', tax_id: '972-000-00-01', email: 'biznes@example.com' },
      { id: uuid(), name: 'X-kom B2B', kind: 'supplier', tax_id: '527-000-00-02', email: 'b2b@example.com' },
      { id: uuid(), name: 'IT Leasing S.A.', kind: 'lessor', tax_id: '526-000-00-03', email: 'umowy@example.com' },
      { id: uuid(), name: 'Serwis Komputerowy PRO', kind: 'service', phone: '+48 600 000 000' },
      { id: uuid(), name: 'Microsoft', kind: 'vendor' },
    ];
    for (const s of sup) await ins('suppliers', { ...s, created_at: now() });

    // Pracownicy
    const first = ['Anna', 'Piotr', 'Katarzyna', 'Tomasz', 'Magdalena', 'Michał', 'Agnieszka', 'Krzysztof', 'Ewa', 'Paweł', 'Joanna', 'Marcin', 'Monika', 'Jakub', 'Karolina', 'Łukasz', 'Natalia', 'Adam'];
    const last = ['Nowak', 'Kowalski', 'Wiśniewska', 'Wójcik', 'Kamińska', 'Lewandowski', 'Zielińska', 'Szymański', 'Woźniak', 'Dąbrowski', 'Kozłowska', 'Jankowski', 'Mazur', 'Kwiatkowski', 'Krawczyk', 'Piotrowski', 'Grabowska', 'Pawłowski'];
    const depts = ['Sprzedaż', 'Księgowość', 'IT', 'Marketing', 'Logistyka', 'Zarząd', 'HR'];
    const employees = [];
    for (let i = 0; i < first.length; i++) {
      const e = {
        id: uuid(), first_name: first[i], last_name: last[i], department: rnd(depts), job_title: rnd(['Specjalista', 'Kierownik', 'Asystent', 'Analityk']),
        email: `${first[i]}.${last[i]}@firma.pl`.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/ł/g, 'l'),
        employee_no: `P${String(100 + i)}`, branch_id: branches[i % 3].id, active: i === first.length - 1 ? 0 : 1, created_at: now(),
      };
      employees.push(e);
      await ins('employees', e);
    }

    // Zasoby
    const models = {
      laptop: [['Dell', 'Latitude 5540', 4800], ['Lenovo', 'ThinkPad T14 Gen 4', 5600], ['HP', 'EliteBook 840 G10', 5900], ['Apple', 'MacBook Air M3', 6200]],
      desktop: [['Dell', 'OptiPlex 7010', 3600], ['HP', 'ProDesk 400 G9', 3200]],
      monitor: [['Dell', 'P2723D', 1300], ['LG', '27UP850', 1900], ['Samsung', 'S24C450', 700]],
      phone: [['Apple', 'iPhone 15', 4200], ['Samsung', 'Galaxy A55', 1800]],
      printer: [['Brother', 'MFC-L8900CDW', 3400], ['HP', 'LaserJet Pro 4002', 1500]],
      furniture: [['Nowy Styl', 'Krzesło ergonomiczne', 900], ['Ikea', 'Biurko regulowane', 1600]],
      network: [['Ubiquiti', 'UniFi U6 Pro', 800], ['Synology', 'DS923+', 3100], ['Cisco', 'Catalyst 1000', 2700]],
    };
    const plan = { laptop: 24, desktop: 8, monitor: 20, phone: 10, printer: 4, furniture: 10, network: 5 };
    const assets = [];
    const seq = {};
    for (const [key, n] of Object.entries(plan)) {
      const c = cats[key];
      for (let i = 0; i < n; i++) {
        const [man, model, price] = rnd(models[key]);
        const branch = rnd(branches);
        const loc = rnd(locations.filter((l) => l.branch_id === branch.id));
        const purchase = addDays(today(), -between(30, 365 * 5));
        const leased = key === 'laptop' && Math.random() < 0.4;
        seq[c.prefix] = (seq[c.prefix] || 0) + 1;
        const custom = {};
        if (key === 'laptop' || key === 'desktop') Object.assign(custom, { cpu: rnd(['Intel i5-1345U', 'Intel i7-1365U', 'AMD Ryzen 7 7840U', 'Apple M3']), ram: rnd(['16 GB', '32 GB']), disk: rnd(['512 GB SSD', '1 TB SSD']) });
        if (key === 'laptop') custom.os = rnd(['Windows 11 Pro', 'macOS']);
        if (key === 'monitor') Object.assign(custom, { size: rnd(['24"', '27"']), resolution: rnd(['1920×1080', '2560×1440', '3840×2160']) });
        if (key === 'phone') custom.imei = String(between(100000000, 999999999)) + String(between(100000, 999999));
        const a = {
          id: uuid(), tag: `${c.prefix}-${String(seq[c.prefix]).padStart(5, '0')}`, name: `${man} ${model}`, category_id: c.id,
          manufacturer: man, model, serial: key === 'furniture' ? null : Math.random().toString(36).slice(2, 12).toUpperCase(),
          status: 'available', condition_state: rnd(['new', 'good', 'good', 'good', 'fair']),
          branch_id: branch.id, location_id: loc.id, supplier_id: rnd(sup.slice(0, 2)).id,
          purchase_date: purchase, purchase_price: leased ? null : price, invoice_no: leased ? null : `FV/${purchase.slice(0, 4)}/${between(100, 9999)}`,
          warranty_until: addDays(purchase, rnd([365, 730, 1095])), ownership: leased ? 'leased' : 'owned',
          lessor_id: leased ? sup[2].id : null, lease_start: leased ? purchase : null, lease_end: leased ? addDays(purchase, 365 * 3) : null,
          lease_monthly: leased ? Math.round(price / 30) : null, lease_contract: leased ? `UL/${purchase.slice(0, 4)}/${between(10, 999)}` : null,
          custom: JSON.stringify(custom), archived: 0, created_at: purchase + 'T09:00:00.000Z', updated_at: now(),
        };
        if (Math.random() < 0.05) a.status = 'retired';
        assets.push(a);
        await ins('assets', a);
      }
    }
    for (const [p, n] of Object.entries(seq)) await setSetting('seq:' + p, n, t);

    // Wydania (część przeterminowanych) i historia zwrotów
    const issuable = assets.filter((a) => ['laptop', 'phone', 'monitor'].some((k) => a.category_id === cats[k].id) && a.status === 'available');
    const activeEmps = employees.filter((e) => e.active);
    for (const a of issuable.slice(0, 30)) {
      const e = rnd(activeEmps);
      const issued = addDays(today(), -between(5, 500));
      const due = Math.random() < 0.15 ? addDays(today(), -between(1, 30)) : addDays(issued, 365 * 2);
      await ins('assignments', { asset_id: a.id, employee_id: e.id, issued_at: issued, due_at: due, condition_out: a.condition_state, issued_by: 'Administrator', created_at: now() });
      await t.run('UPDATE assets SET status = ?, employee_id = ?, branch_id = ? WHERE id = ?', ['assigned', e.id, e.branch_id, a.id]);
      a.status = 'assigned';
    }
    for (const a of issuable.slice(30, 38)) {
      const issued = addDays(today(), -between(400, 900));
      await ins('assignments', { asset_id: a.id, employee_id: rnd(activeEmps).id, issued_at: issued, due_at: addDays(issued, 365), returned_at: addDays(issued, between(100, 360)), condition_out: 'good', condition_in: 'good', issued_by: 'Administrator', returned_by: 'Administrator', created_at: now() });
    }

    // Serwis
    const forRepair = assets.filter((a) => a.status === 'available').slice(0, 3);
    for (const a of forRepair) {
      await ins('maintenance', { asset_id: a.id, kind: 'repair', title: rnd(['Wymiana baterii', 'Uszkodzona matryca', 'Nie włącza się']), supplier_id: sup[3].id, status: 'open', prev_status: 'available', opened_at: addDays(today(), -between(1, 14)), created_by: 'Administrator', created_at: now() });
      await t.run("UPDATE assets SET status = 'repair' WHERE id = ?", [a.id]);
      a.status = 'repair';
    }
    for (let i = 0; i < 8; i++) {
      const a = rnd(assets);
      const opened = addDays(today(), -between(30, 400));
      await ins('maintenance', { asset_id: a.id, kind: rnd(['repair', 'service', 'upgrade']), title: rnd(['Rozbudowa RAM', 'Czyszczenie i konserwacja', 'Wymiana klawiatury', 'Wymiana dysku']), supplier_id: sup[3].id, cost: between(80, 900), status: 'closed', opened_at: opened, closed_at: addDays(opened, between(1, 10)), resolution: 'Wykonano', created_by: 'Administrator', created_at: now() });
    }

    // Transfer w toku
    const tr = assets.find((a) => a.status === 'available' && a.branch_id === branches[0].id);
    if (tr) {
      await ins('transfers', { batch_no: `TR-${today().replace(/-/g, '')}-DEMO`, asset_id: tr.id, from_branch_id: branches[0].id, to_branch_id: branches[1].id, status: 'in_transit', prev_status: 'available', carrier: 'InPost', tracking_no: '6800000000000', sent_at: addDays(today(), -2), created_by: 'Administrator' });
      await t.run("UPDATE assets SET status = 'transit', prev_status = 'available' WHERE id = ?", [tr.id]);
    }

    // Materiały eksploatacyjne
    const cons = [
      ['Toner Brother TN-421BK', 'TN-421BK', 'Tonery', 'szt.', 6, 3, 289], ['Toner HP 149A', 'W1490A', 'Tonery', 'szt.', 1, 2, 349],
      ['Papier A4 80g', 'PAP-A4', 'Papier', 'ryza', 40, 20, 22], ['Mysz bezprzewodowa Logitech M185', 'M185', 'Akcesoria', 'szt.', 12, 5, 59],
      ['Klawiatura Logitech K120', 'K120', 'Akcesoria', 'szt.', 3, 5, 49], ['Kabel HDMI 2 m', 'HDMI-2', 'Kable', 'szt.', 25, 10, 19],
      ['Zasilacz USB-C 65W', 'PSU-65', 'Akcesoria', 'szt.', 4, 3, 149], ['Słuchawki z mikrofonem Jabra', 'J-EVOLVE', 'Akcesoria', 'szt.', 7, 4, 289],
    ];
    for (const [name, sku, group, unit, qty, min, price] of cons) {
      const id = uuid();
      await ins('consumables', { id, name, sku, group_name: group, unit, quantity: qty, min_quantity: min, unit_price: price, branch_id: branches[0].id, location_id: locations[0].id, supplier_id: sup[0].id, created_at: now() });
      await ins('stock_movements', { consumable_id: id, delta: qty, kind: 'in', quantity_after: qty, note: 'Stan początkowy', created_by: 'Administrator', created_at: now() });
    }

    // Licencje
    const lic = [
      ['Microsoft 365 Business Standard', 20, 17, addDays(today(), 45), 5520, 'yearly'], ['Adobe Acrobat Pro', 5, 5, addDays(today(), 200), 3200, 'yearly'],
      ['ESET Endpoint Security', 60, 48, addDays(today(), 320), 7800, 'yearly'], ['Windows Server 2022 Standard', 2, 2, null, 4400, 'one-time'],
    ];
    for (const [name, seats, used, until, cost, billing] of lic) {
      await ins('licenses', { name, supplier_id: sup[4].id, seats, seats_used: used, valid_from: addDays(today(), -100), valid_until: until, cost, billing, created_at: now() });
    }

    // Użytkownicy demo
    const users = [
      ['it@firma.pl', 'Jan IT', 'manager', 'it123456'], ['ksiegowosc@firma.pl', 'Maria Księgowa', 'accountant', 'ksieg123'],
      ['spis@firma.pl', 'Tadeusz Spisowy', 'auditor', 'spis1234'], ['podglad@firma.pl', 'Ola Podgląd', 'viewer', 'podglad1'],
    ];
    for (const [email, name, role, pw] of users) await ins('users', { email, name, role, password_hash: hashPassword(pw), active: 1, created_at: now() });

    // Inwentaryzacja w toku
    const auditId = uuid();
    await ins('audits', { id: auditId, name: `Spis roczny ${today().slice(0, 4)} — ${branches[1].name}`, branch_id: branches[1].id, status: 'open', created_by: 'Administrator', created_at: now() });
    const inBranch = assets.filter((a) => a.branch_id === branches[1].id && !['retired', 'disposed'].includes(a.status));
    for (const [i, a] of inBranch.entries()) {
      const found = i < inBranch.length * 0.6 ? 1 : 0;
      await ins('audit_items', { audit_id: auditId, asset_id: a.id, expected: 1, found, scanned_code: found ? a.tag : null, scanned_at: found ? now() : null, scanned_by: found ? 'Tadeusz Spisowy' : null });
    }

    await ins('activity', { at: now(), user_name: 'system', action: 'seed', entity: 'settings', summary: 'Wgrano dane demonstracyjne' });
  });
  console.log(clean
    ? 'Baza wyczyszczona. Konto: admin@firma.pl / admin123'
    : 'Dane demo wgrane. Konta: admin@firma.pl/admin123, it@firma.pl/it123456, ksiegowosc@firma.pl/ksieg123, spis@firma.pl/spis1234, podglad@firma.pl/podglad1');
  await db.close();
}

main().catch((e) => { console.error(e); process.exit(1); });
