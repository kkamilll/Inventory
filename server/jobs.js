'use strict';
// Zadania cykliczne: codzienne podsumowanie e-mail z alertami i automatyczna kopia zapasowa.
const fs = require('fs');
const path = require('path');
const config = require('./config');
const { db } = require('./db');
const { TABLES } = require('./schema');
const { sendMail, smtpConfigured } = require('./mailer');
const { today, addDays, now, esc, getSettings, setSetting, logActivity } = require('./util');

const backupsDir = path.join(config.dataDir, 'backups');
const SYSTEM = { id: null, name: 'system' };

// ---------- Kopia zapasowa ----------
async function exportData(includeFiles = false) {
  const data = { app: 'inventory', version: 2, created_at: now(), tables: {} };
  for (const t of TABLES) data.tables[t] = await db.all(`SELECT * FROM ${t}`);
  if (includeFiles) {
    data.files = {};
    for (const a of data.tables.attachments) {
      const f = path.join(config.uploadsDir, a.id);
      if (fs.existsSync(f)) data.files[a.id] = fs.readFileSync(f).toString('base64');
    }
  }
  return data;
}

function listBackups() {
  if (!fs.existsSync(backupsDir)) return [];
  return fs.readdirSync(backupsDir)
    .filter((f) => /^inventory-[\d_-]+\.json$/.test(f))
    .map((name) => { const st = fs.statSync(path.join(backupsDir, name)); return { name, size: st.size, created_at: st.mtime.toISOString() }; })
    .sort((a, b) => b.name.localeCompare(a.name));
}

async function runBackup(user = SYSTEM) {
  fs.mkdirSync(backupsDir, { recursive: true });
  const stamp = new Date().toISOString().slice(0, 16).replace('T', '_').replace(':', '-');
  const name = `inventory-${stamp}.json`;
  // Załączniki leżą na dysku obok, więc kopia automatyczna zawiera same dane (mniejszy plik).
  fs.writeFileSync(path.join(backupsDir, name), JSON.stringify(await exportData(false)));
  const s = await getSettings();
  const keep = Math.max(1, Number(s.backup_keep) || 14);
  for (const old of listBackups().slice(keep)) fs.rmSync(path.join(backupsDir, old.name), { force: true });
  await setSetting('job:backup_date', today());
  await logActivity(user, 'backup', 'settings', null, `Utworzono kopię zapasową ${name}`);
  return name;
}

// ---------- Podsumowanie e-mail ----------
async function buildDigest() {
  const s = await getSettings();
  const t = today();
  const warrantyDays = Number(s.warranty_alert_days) || 30;
  const leaseDays = Number(s.lease_alert_days) || 60;
  const [overdue, warranties, leases, licenses, lowStock] = await Promise.all([
    db.all(`SELECT a.tag, a.name, e.first_name || ' ' || e.last_name AS employee, e.email, e.id AS employee_id, s.due_at
      FROM assignments s JOIN assets a ON a.id = s.asset_id LEFT JOIN employees e ON e.id = s.employee_id
      WHERE s.returned_at IS NULL AND s.due_at < ? ORDER BY s.due_at`, [t]),
    db.all(`SELECT tag, name, warranty_until FROM assets WHERE archived = 0 AND status NOT IN ('retired', 'disposed')
      AND warranty_until >= ? AND warranty_until <= ? ORDER BY warranty_until`, [t, addDays(t, warrantyDays)]),
    db.all(`SELECT tag, name, lease_end FROM assets WHERE archived = 0 AND ownership = 'leased' AND lease_end >= ? AND lease_end <= ? ORDER BY lease_end`, [t, addDays(t, leaseDays)]),
    db.all('SELECT name, valid_until FROM licenses WHERE valid_until >= ? AND valid_until <= ? ORDER BY valid_until', [t, addDays(t, 60)]),
    db.all('SELECT name, quantity, min_quantity, unit FROM consumables WHERE min_quantity IS NOT NULL AND quantity <= min_quantity ORDER BY name'),
  ]);
  const d = (x) => (x ? x.split('-').reverse().join('.') : '');
  const sections = [
    ['⏰ Przeterminowane zwroty', overdue.map((x) => `${x.tag} — ${x.name} · ${x.employee || '?'} (termin ${d(x.due_at)})`)],
    [`🛡️ Gwarancje kończące się w ciągu ${warrantyDays} dni`, warranties.map((x) => `${x.tag} — ${x.name} (do ${d(x.warranty_until)})`)],
    [`📄 Leasingi kończące się w ciągu ${leaseDays} dni`, leases.map((x) => `${x.tag} — ${x.name} (do ${d(x.lease_end)})`)],
    ['🔑 Licencje wygasające w ciągu 60 dni', licenses.map((x) => `${x.name} (do ${d(x.valid_until)})`)],
    ['🧰 Materiały poniżej stanu minimalnego', lowStock.map((x) => `${x.name}: ${x.quantity} ${x.unit || ''} (min. ${x.min_quantity})`)],
  ].filter(([, rows]) => rows.length);
  const total = sections.reduce((n, [, rows]) => n + rows.length, 0);
  const link = s.app_url ? `<p><a href="${esc(s.app_url)}">Otwórz aplikację</a></p>` : '';
  const html = `<div style="font-family:Arial,sans-serif;font-size:14px;color:#111">
    <h2 style="margin:0 0 4px">Inwentaryzacja — podsumowanie ${d(t)}</h2><p style="color:#555;margin:0 0 16px">${esc(s.company_name)}</p>
    ${total ? sections.map(([title, rows]) => `<h3 style="margin:18px 0 6px">${esc(title)} (${rows.length})</h3><ul>${rows.map((r) => `<li>${esc(r)}</li>`).join('')}</ul>`).join('')
    : '<p>Brak alertów — wszystko w porządku. ✅</p>'}${link}
    <p style="color:#888;font-size:12px">Wiadomość wygenerowana automatycznie. Ustawienia powiadomień: Ustawienia → Powiadomienia e-mail.</p></div>`;
  const text = total ? sections.map(([title, rows]) => `${title}\n${rows.map((r) => ' - ' + r).join('\n')}`).join('\n\n') : 'Brak alertów.';
  return { total, html, text, overdue, settings: s };
}

function recipients(list) {
  return String(list || '').split(/[,;\s]+/).map((x) => x.trim()).filter((x) => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(x));
}

async function runDigest({ force = false, user = SYSTEM } = {}) {
  const digest = await buildDigest();
  const s = digest.settings;
  const to = recipients(s.notify_emails);
  const result = { total: digest.total, sent_to: [], employees: 0 };
  if (!to.length) throw Object.assign(new Error('Brak adresów odbiorców w ustawieniach powiadomień'), { status: 400 });
  if (digest.total || force) {
    await sendMail({ to: to.join(', '), subject: `Inwentaryzacja: ${digest.total} alertów — ${s.company_name}`, html: digest.html, text: digest.text });
    result.sent_to = to;
  }
  // Przypomnienia dla pracowników o przeterminowanych zwrotach
  if (s.notify_employees === '1') {
    const byEmp = new Map();
    for (const o of digest.overdue) if (o.email) byEmp.set(o.email, [...(byEmp.get(o.email) || []), o]);
    for (const [email, items] of byEmp) {
      const list = items.map((i) => `<li>${esc(i.tag)} — ${esc(i.name)} (termin zwrotu: ${esc(i.due_at)})</li>`).join('');
      await sendMail({
        to: email, subject: 'Przypomnienie: zwrot sprzętu firmowego',
        html: `<div style="font-family:Arial,sans-serif;font-size:14px">Dzień dobry,<p>minął termin zwrotu następującego sprzętu:</p><ul>${list}</ul>
          <p>Prosimy o kontakt z działem IT / administracją w sprawie zwrotu lub przedłużenia.</p><p>${esc(s.company_name)}</p></div>`,
      });
      result.employees++;
    }
  }
  await setSetting('job:digest_date', today());
  await logActivity(user, 'update', 'settings', null, `Wysłano podsumowanie e-mail (${digest.total} alertów, ${result.employees} przypomnień dla pracowników)`);
  return result;
}

// ---------- Harmonogram ----------
function startScheduler() {
  const tick = async () => {
    try {
      const s = await getSettings();
      const hour = new Date().getHours();
      const done = Object.fromEntries((await db.all("SELECT key, value FROM settings WHERE key LIKE 'job:%'")).map((r) => [r.key, r.value]));
      if (s.backup_enabled === '1' && done['job:backup_date'] !== today() && hour >= (Number(s.backup_hour) || 0)) await runBackup();
      if (s.notify_enabled === '1' && smtpConfigured() && done['job:digest_date'] !== today() && hour >= (Number(s.notify_hour) || 7)) {
        await runDigest().catch(async (e) => {
          await setSetting('job:digest_date', today()); // nie ponawiaj co 5 minut
          await logActivity(SYSTEM, 'update', 'settings', null, `Błąd wysyłki podsumowania e-mail: ${e.message}`);
        });
      }
    } catch (e) {
      console.error('[jobs]', e.message);
    }
  };
  setTimeout(tick, 10 * 1000).unref();
  setInterval(tick, 5 * 60 * 1000).unref();
}

module.exports = { exportData, runBackup, listBackups, backupsDir, buildDigest, runDigest, startScheduler };
