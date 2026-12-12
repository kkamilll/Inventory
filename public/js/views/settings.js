import { state, get, put, post, api, esc, can, download, datetime, date } from '../core.js';
import { renderFields, readForm, toast, toastError, confirmDialog, pickFile, readText, modal } from '../ui.js';

const hours = Array.from({ length: 24 }, (_, h) => [String(h), `${String(h).padStart(2, '0')}:00`]);
const yesNo = [['1', 'Włączone'], ['0', 'Wyłączone']];

const FIELDS = [
  { type: 'section', label: 'Firma' },
  { name: 'company_name', label: 'Nazwa firmy', required: true, full: true },
  { name: 'company_address', label: 'Adres (na protokołach)' },
  { name: 'company_tax_id', label: 'NIP' },
  { type: 'section', label: 'Ewidencja' },
  { name: 'tag_prefix', label: 'Domyślny prefiks numerów inwentarzowych', hint: 'Używany, gdy kategoria nie ma własnego prefiksu' },
  { name: 'currency', label: 'Waluta', type: 'select', options: [['PLN', 'PLN'], ['EUR', 'EUR'], ['USD', 'USD'], ['GBP', 'GBP'], ['CZK', 'CZK']] },
  { name: 'default_loan_days', label: 'Domyślny okres wydania (dni)', type: 'number', min: 0, step: 1, hint: '0 = bezterminowo' },
  { name: 'label_size', label: 'Domyślny rozmiar etykiet', type: 'select', options: [['small', 'Mały (48×25 mm)'], ['medium', 'Średni (63×34 mm)'], ['large', 'Duży (90×50 mm)']] },
  { type: 'section', label: 'Alerty na pulpicie i w e-mailach' },
  { name: 'warranty_alert_days', label: 'Ostrzegaj o końcu gwarancji (dni wcześniej)', type: 'number', min: 0, step: 1 },
  { name: 'lease_alert_days', label: 'Ostrzegaj o końcu leasingu (dni wcześniej)', type: 'number', min: 0, step: 1 },
  { type: 'section', label: 'Powiadomienia e-mail' },
  { name: 'notify_enabled', label: 'Codzienne podsumowanie', type: 'select', options: yesNo, required: true, emptyLabel: ' ' },
  { name: 'notify_hour', label: 'Godzina wysyłki', type: 'select', options: hours, required: true, emptyLabel: ' ' },
  { name: 'notify_emails', label: 'Odbiorcy (adresy oddzielone przecinkami)', full: true, placeholder: 'it@firma.pl, ksiegowosc@firma.pl', hint: 'Podsumowanie wysyłane jest tylko wtedy, gdy są alerty.' },
  { name: 'notify_employees', label: 'Przypomnienia dla pracowników o spóźnionych zwrotach', type: 'select', options: [['0', 'Nie wysyłaj'], ['1', 'Wysyłaj (na e-mail z karty pracownika)']], full: true, required: true, emptyLabel: ' ' },
  { type: 'html', html: '<div class="smtp-info small"></div>' },
  { type: 'section', label: 'Automatyczna kopia zapasowa' },
  { name: 'backup_enabled', label: 'Codzienna kopia', type: 'select', options: yesNo, required: true, emptyLabel: ' ' },
  { name: 'backup_hour', label: 'Godzina', type: 'select', options: hours, required: true, emptyLabel: ' ' },
  { name: 'backup_keep', label: 'Przechowuj ostatnich kopii', type: 'number', min: 1, step: 1, hint: 'Starsze są usuwane automatycznie. Kopie leżą w katalogu danych (data/backups).' },
  { type: 'section', label: 'Kody QR' },
  { name: 'app_url', label: 'Publiczny adres aplikacji', full: true, placeholder: 'np. https://inwentarz.firma.pl', hint: 'Jeśli podasz adres, kody QR na etykietach będą linkami — zeskanowanie telefonem otworzy kartę zasobu. Puste = kod zawiera sam numer inwentarzowy.' },
];

export async function render(el) {
  const [s, jobs] = await Promise.all([get('/settings'), get('/admin/jobs')]);
  el.innerHTML = `<div class="page-head"><div><h1>Ustawienia</h1><div class="muted">Konfiguracja systemu, powiadomienia i kopie zapasowe</div></div></div>
  <div class="grid" style="grid-template-columns:minmax(0,1.6fr) minmax(280px,1fr)">
    <div class="card"><div class="card-body"><form class="form" id="sf">${renderFields(FIELDS, s)}
      <div class="field full"><button class="btn primary" style="align-self:flex-start">Zapisz ustawienia</button></div></form></div></div>
    <div class="stack">
      <div class="card"><div class="card-head"><h3>✉️ Powiadomienia</h3></div><div class="card-body stack">
        <p class="small muted" style="margin:0">Ostatnie podsumowanie: <b>${jobs.last_digest ? date(jobs.last_digest) : 'jeszcze nie wysłano'}</b></p>
        <div class="row"><button class="btn" data-n="preview">👁 Podgląd</button><button class="btn" data-n="send" ${jobs.smtp ? '' : 'disabled'}>📨 Wyślij teraz</button></div>
      </div></div>
      <div class="card"><div class="card-head"><h3>💾 Kopie zapasowe</h3></div><div class="card-body stack">
        <div class="row"><button class="btn" data-b="data">⬇ Pobierz kopię (dane)</button><button class="btn" data-b="files">⬇ Kopia z załącznikami</button></div>
        <div><b class="small">Kopie automatyczne</b> <span class="small muted">(ostatnia: ${jobs.last_backup ? date(jobs.last_backup) : 'brak'})</span>
          <div class="bk" style="margin-top:6px"></div>
          <button class="btn sm" data-b="now" style="margin-top:8px">＋ Utwórz kopię teraz</button></div>
        <hr style="border:0;border-top:1px solid var(--border);width:100%">
        <p class="small muted" style="margin:0"><b>Przywracanie</b> zastępuje <u>wszystkie</u> obecne dane zawartością pliku. Tak też przeniesiesz dane z wersji lokalnej na hosting.</p>
        <div><button class="btn danger" data-b="restore">⬆ Przywróć z pliku…</button></div>
      </div></div>
      <div class="card"><div class="card-head"><h3>ℹ️ System</h3></div><div class="card-body small"><dl class="props" style="grid-template-columns:110px 1fr">
        <dt>Baza danych</dt><dd class="dbinfo">…</dd><dt>Poczta (SMTP)</dt><dd>${jobs.smtp ? '✔ skonfigurowana' : '✖ brak (ustaw SMTP_HOST w .env)'}</dd>
        <dt>Zalogowano</dt><dd>${esc(state.user.email)}</dd></dl></div></div>
    </div></div>`;

  el.querySelector('.smtp-info').innerHTML = jobs.smtp ? '' : '<div class="alert warn">Serwer poczty nie jest skonfigurowany. Aby wysyłać e-maile, ustaw w pliku <b>.env</b>: SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS, SMTP_FROM i uruchom aplikację ponownie.</div>';
  get('/health').then((h) => { el.querySelector('.dbinfo').textContent = h.db === 'pg' ? 'PostgreSQL' : 'SQLite (plik lokalny)'; }).catch(() => {});

  const drawBackups = (list) => {
    el.querySelector('.bk').innerHTML = list.length
      ? `<ul class="list-plain small">${list.slice(0, 10).map((b) => `<li><span class="grow mono">${esc(b.name)}</span><span class="muted">${(b.size / 1024).toFixed(0)} KB</span>
        <button class="btn sm" data-dl="${esc(b.name)}">⬇</button></li>`).join('')}</ul>`
      : '<div class="small muted">Brak kopii automatycznych</div>';
  };
  drawBackups(jobs.backups);

  const form = el.querySelector('#sf');
  form.onsubmit = async (e) => {
    e.preventDefault();
    try {
      state.settings = await put('/settings', readForm(form, FIELDS));
      toast('Zapisano ustawienia', 'ok');
    } catch (err) { toastError(err); }
  };

  el.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-b], [data-n], [data-dl]');
    if (!b) return;
    try {
      if (b.dataset.dl) download('/admin/backups/' + encodeURIComponent(b.dataset.dl));
      else if (b.dataset.b === 'data') download('/admin/backup');
      else if (b.dataset.b === 'files') download('/admin/backup?files=1');
      else if (b.dataset.b === 'now') { b.disabled = true; const r = await post('/admin/backups'); drawBackups(r.backups); toast(`Utworzono ${r.name}`, 'ok'); b.disabled = false; }
      else if (b.dataset.b === 'restore') await restore();
      else if (b.dataset.n === 'preview') {
        const p = await get('/admin/notifications/preview');
        // podgląd w izolowanej ramce (sandbox) — bez skryptów
        const m = modal({ title: `Podgląd podsumowania (${p.total} alertów)`, size: 'wide', body: '<iframe sandbox style="width:100%;height:60vh;border:1px solid var(--border);border-radius:8px;background:#fff"></iframe>' });
        m.body.querySelector('iframe').srcdoc = p.html;
      } else if (b.dataset.n === 'send') {
        b.disabled = true;
        const r = await post('/admin/notifications/send');
        toast(`Wysłano do: ${r.sent_to.join(', ')}${r.employees ? ` + ${r.employees} przypomnień dla pracowników` : ''}`, 'ok');
        b.disabled = false;
      }
    } catch (err) { b.disabled = false; toastError(err); }
  });

  async function restore() {
    const [file] = await pickFile({ accept: '.json,application/json' });
    if (!file) return;
    let data;
    try { data = JSON.parse(await readText(file)); } catch { return toast('To nie jest prawidłowy plik JSON', 'error'); }
    const n = Object.values(data.tables || {}).reduce((sum, t) => sum + t.length, 0);
    if (!(await confirmDialog(`Przywrócić kopię z <b>${esc(data.created_at ? datetime(data.created_at) : '?')}</b> (${n} rekordów)?<br><br>Wszystkie obecne dane zostaną <b>zastąpione</b>. Zalecamy najpierw pobrać aktualną kopię.`, { danger: true, ok: 'Przywróć' }))) return;
    const r = await api('POST', '/admin/restore', data);
    toast(`Przywrócono ${r.records} rekordów — zaloguj się ponownie`, 'ok');
    setTimeout(() => location.reload(), 1500);
  }
  if (!can('backup')) el.querySelectorAll('[data-b]').forEach((x) => { x.disabled = true; });
}
