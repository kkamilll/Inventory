import { get, esc, safeColor, money, num, date, ago, STATUS, can, ACTIONS, daysUntil, state } from '../core.js';

const COLORS = { available: '#16a34a', assigned: '#2563eb', reserved: '#7c3aed', repair: '#d97706', transit: '#0891b2', lost: '#dc2626', retired: '#94a3b8', disposed: '#64748b' };

function donut(data) {
  const total = data.reduce((s, d) => s + d.value, 0) || 1;
  let acc = 0;
  const r = 15.915;
  const segs = data.map((d) => {
    const len = (d.value / total) * 100;
    const s = `<circle r="${r}" cx="21" cy="21" fill="transparent" stroke="${d.color}" stroke-width="6" stroke-dasharray="${len} ${100 - len}" stroke-dashoffset="${25 - acc}"></circle>`;
    acc += len;
    return s;
  }).join('');
  return `<svg viewBox="0 0 42 42" width="150" height="150" role="img"><circle r="${r}" cx="21" cy="21" fill="transparent" stroke="var(--gray-soft)" stroke-width="6"></circle>${segs}
    <text x="21" y="22" text-anchor="middle" font-size="7" font-weight="700" fill="currentColor">${total === 1 && !data.length ? 0 : num(data.reduce((s, d) => s + d.value, 0))}</text>
    <text x="21" y="27.5" text-anchor="middle" font-size="3" fill="var(--muted)">zasobów</text></svg>`;
}

function bars(rows, { label, value, color, fmt = num, link }) {
  const max = Math.max(1, ...rows.map(value));
  return `<div class="bars">${rows.map((r) => `<div class="bar-row"><div class="lbl" title="${esc(label(r))}">${link ? `<a href="${link(r)}">${esc(label(r))}</a>` : esc(label(r))}</div>
    <div class="track"><div class="fill" style="width:${(value(r) / max) * 100}%;${color ? `background:${color(r)}` : ''}"></div></div>
    <div class="right small">${fmt(value(r))}</div></div>`).join('') || '<div class="muted">Brak danych</div>'}</div>`;
}

function listCard(title, items, emptyText, href) {
  return `<div class="card"><div class="card-head"><h3>${title}</h3>${href ? `<a class="small" style="margin-left:auto" href="${href}">wszystkie →</a>` : ''}</div>
    <div class="card-body" style="padding-top:4px;padding-bottom:4px">${items.length ? `<ul class="list-plain">${items.join('')}</ul>` : `<div class="muted" style="padding:12px 0">${emptyText}</div>`}</div></div>`;
}

export async function render(el) {
  const d = await get('/reports/dashboard');
  const fin = can('finance.view');
  const statusData = Object.entries(d.by_status).map(([k, v]) => ({ key: k, label: STATUS[k]?.[0] || k, value: v, color: COLORS[k] || '#999' })).sort((a, b) => b.value - a.value);
  const lookups = state.lookups;

  el.innerHTML = `
  <div class="page-head"><div><h1>Pulpit</h1><div class="muted">${esc(state.settings.company_name)} · ${new Date().toLocaleDateString('pl-PL', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}</div></div>
    <div class="actions">
      ${can('assets.write') ? '<a class="btn primary" href="#/assets/new">＋ Dodaj zasób</a>' : ''}
      ${can('assignments.write') ? '<a class="btn" href="#/assignments?new=1">🤝 Wydaj sprzęt</a>' : ''}
      <a class="btn" href="#/scan">📷 Skanuj</a>
    </div></div>

  <div class="grid grid-4">
    <a class="card kpi" href="#/assets"><div class="label">Zasoby</div><div class="value">${num(d.total)}</div><div class="sub">${num(d.by_status.available || 0)} dostępnych · ${lookups.branches.length} oddz.</div></a>
    <a class="card kpi" href="#/assignments"><div class="label">Wydane</div><div class="value">${num(d.active_assignments)}</div><div class="sub">${lookups.employees.filter((e) => e.active).length} aktywnych pracowników</div></a>
    <a class="card kpi ${d.overdue.length ? 'danger' : 'ok'}" href="#/assignments?status=overdue"><div class="label">Po terminie zwrotu</div><div class="value">${num(d.overdue.length)}</div><div class="sub">${d.overdue.length ? 'wymaga działania' : 'wszystko w porządku'}</div></a>
    ${fin
    ? `<div class="card kpi"><div class="label">Wartość zakupu</div><div class="value" style="font-size:21px">${money(d.value)}</div><div class="sub">leasing: ${money(d.lease_monthly)} / mies.</div></div>`
    : `<a class="card kpi ${d.open_maintenance ? 'warn' : ''}" href="#/maintenance"><div class="label">W serwisie</div><div class="value">${num(d.open_maintenance)}</div><div class="sub">otwarte zgłoszenia</div></a>`}
  </div>

  <div class="grid grid-3" style="margin-top:16px">
    <div class="card"><div class="card-head"><h3>Status zasobów</h3></div><div class="card-body donut-wrap">
      ${donut(statusData)}
      <div class="legend">${statusData.map((s) => `<a href="#/assets?status=${s.key}" style="color:inherit"><span class="dot" style="background:${s.color}"></span>${esc(s.label)}: <b>${s.value}</b></a>`).join('')}</div>
    </div></div>
    <div class="card"><div class="card-head"><h3>Wg kategorii</h3></div><div class="card-body">
      ${bars(d.by_category.slice(0, 8), { label: (r) => r.name || '(bez kategorii)', value: (r) => r.n, color: (r) => safeColor(r.color, '#3b82f6') })}
    </div></div>
    <div class="card"><div class="card-head"><h3>Wg oddziałów</h3></div><div class="card-body">
      ${bars(d.by_branch.slice(0, 8), { label: (r) => r.name || '(bez oddziału)', value: (r) => r.n })}
    </div></div>
  </div>

  <div class="grid grid-3" style="margin-top:16px">
    ${listCard('⏰ Przeterminowane zwroty', d.overdue.slice(0, 6).map((o) => `<li><a class="tag" href="#/assets/${o.asset_id}">${esc(o.tag)}</a><span class="grow">${esc(o.employee_name || '—')}</span><span class="badge danger">${-daysUntil(o.due_at)} dni</span></li>`), 'Brak przeterminowanych zwrotów 🎉', '#/assignments?status=overdue')}
    ${listCard('✅ Trwające inwentaryzacje', d.open_audits.map((a) => {
    const pct = a.expected_count ? Math.round((a.found_count / a.expected_count) * 100) : 0;
    return `<li><a class="grow" href="#/audits/${a.id}">${esc(a.name)}</a><div class="progress" style="width:90px"><div style="width:${pct}%"></div></div><span class="small">${pct}%</span></li>`;
  }), 'Brak otwartych inwentaryzacji', '#/audits')}
    ${listCard('🧰 Niski stan materiałów', d.low_stock.slice(0, 6).map((c) => `<li><span class="grow">${esc(c.name)}</span><span class="badge ${c.quantity <= 0 ? 'danger' : 'warn'}">${num(c.quantity, 2)} / min ${num(c.min_quantity, 2)} ${esc(c.unit || '')}</span></li>`), 'Stany materiałów w normie', '#/consumables?low=1')}
    ${listCard('🛡️ Kończące się gwarancje', d.warranties.slice(0, 6).map((a) => `<li><a class="tag" href="#/assets/${a.id}">${esc(a.tag)}</a><span class="grow small">${esc(a.name)}</span><span class="badge warn">${date(a.warranty_until)}</span></li>`), `Brak gwarancji kończących się w ciągu ${esc(state.settings.warranty_alert_days)} dni`, '#/assets?warranty=' + (state.settings.warranty_alert_days || 30))}
    ${listCard('📄 Kończące się leasingi', d.leases.slice(0, 6).map((a) => `<li><a class="tag" href="#/assets/${a.id}">${esc(a.tag)}</a><span class="grow small">${esc(a.lessor_name || '')}</span><span class="badge warn">${date(a.lease_end)}</span></li>`), `Brak umów kończących się w ciągu ${esc(state.settings.lease_alert_days)} dni`, '#/assets?lease_ending=' + (state.settings.lease_alert_days || 60))}
    ${listCard('🔑 Wygasające licencje', d.licenses.map((l) => `<li><span class="grow">${esc(l.name)}</span><span class="badge warn">${date(l.valid_until)}</span></li>`), 'Brak licencji wygasających w ciągu 60 dni', '#/licenses')}
  </div>

  <div class="card" style="margin-top:16px"><div class="card-head"><h3>Ostatnia aktywność</h3><a class="small" style="margin-left:auto" href="#/activity">pełny dziennik →</a></div>
    <div class="card-body"><ul class="timeline">${d.recent.map((a) => `<li><div>${esc(a.summary || ACTIONS[a.action] || a.action)}</div>
      <div class="when">${esc(a.user_name)} · ${ago(a.at)}${a.entity === 'assets' && a.entity_id ? ` · <a href="#/assets/${a.entity_id}">pokaż</a>` : ''}</div></li>`).join('') || '<div class="muted">Brak</div>'}</ul></div></div>`;
}
