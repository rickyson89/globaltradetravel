import { html, raw, Raw } from './html';
import { json, type Trip, type Package, type Reservation, type Traveler } from '../db';
import { money, AIRPORTS } from '../pricing';
import { dateRange, fmtDate } from './layout';
import { DOC_TYPES, DOC_STATUS_STAFF, VISA_STATUS, FLIGHT_STATUS, STANDARD_DOCS } from '../docs';
import type { FinanceState } from '../finance';
import type { StaffSession } from '../auth';

export type Me = StaffSession;
export type Flash = { ok?: string; err?: string } | undefined;

const STYLE = raw(`<style>
.admin .layout{display:flex;min-height:100vh}
.admin .side{width:232px;flex-shrink:0;background:#0b1d35;color:#fff;padding:20px 14px;display:flex;flex-direction:column;gap:4px;position:sticky;top:0;height:100vh;overflow:auto}
.admin .side .brand{font-family:Georgia,serif;font-size:20px;padding:4px 10px 16px}
.admin .side a{color:#d3dbe7;padding:9px 12px;border-radius:8px;font-weight:600;font-size:14px;display:flex;justify-content:space-between;gap:8px}
.admin .side a:hover{background:rgba(255,255,255,.07);color:#fff}
.admin .side a.on{background:#d6ad60;color:#0b1d35}
.admin .side .count{background:#d6ad60;color:#0b1d35;border-radius:999px;padding:0 8px;font-size:12px;line-height:20px}
.admin .side a.on .count{background:#0b1d35;color:#fff}
.admin .side .who{margin-top:auto;font-size:13px;color:#aab5c6;padding:12px 10px;border-top:1px solid rgba(255,255,255,.1)}
.admin .content{flex:1;min-width:0}
.admin main{max-width:1240px;margin:0 auto;padding:26px 28px 80px}
.admin .bar{display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap;margin-bottom:18px}
.admin .bar h1{margin:0}
.admin .card h2{font-size:20px}
.admin .grid2{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:18px}
.admin .stack{display:flex;flex-direction:column;gap:18px}
.admin .mini{font-size:13px;padding:7px 12px;border-radius:8px}
.admin .inline{display:inline-flex;gap:6px;align-items:center;margin:0}
.admin select.s,.admin input.s,.admin textarea.s{font:inherit;font-size:14px;padding:7px 9px;border:1px solid #cfc6b4;border-radius:8px;background:#fff}
.admin .chip{display:inline-flex;gap:6px;align-items:center;border:1px solid #e3dccd;border-radius:999px;padding:3px 10px;font-size:12px;background:#fff;white-space:nowrap}
.admin .tr-card{border:1px solid #ece6da;border-radius:12px;padding:16px;display:flex;flex-direction:column;gap:12px}
.admin .doc-row{display:flex;justify-content:space-between;gap:10px;flex-wrap:wrap;align-items:center;padding:8px 0;border-top:1px solid #f0ebe1}
.admin .attn{margin:0;padding:0}
.admin .attn li{padding:8px 0;border-bottom:1px solid #f0ebe1;list-style:none}
@media (max-width:900px){
 .admin .layout{flex-direction:column}
 .admin .side{width:auto;height:auto;position:static;flex-direction:row;flex-wrap:wrap;padding:10px}
 .admin .side .brand{width:100%;padding:4px 8px 8px}
 .admin .side .who{width:100%;margin-top:6px}
 .admin main{padding:18px 14px 60px}
 .admin .grid2{grid-template-columns:1fr}
}
@media print{.admin .side{display:none}}
</style>`);

export interface Counts { review: number; due: number }

export function shell(me: Me, active: string, title: string, body: Raw, flash?: Flash, counts?: Counts): Response {
  const link = (href: string, key: string, label: string, n?: number, adminOnly = false) =>
    adminOnly && me.role !== 'admin' ? '' : html`<a href="${href}" class="${active === key ? 'on' : ''}"><span>${label}</span>${n ? html`<span class="count">${n}</span>` : ''}</a>`;
  const doc = html`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex"><title>${title} — GTT Manager</title><link rel="stylesheet" href="/css/site.css?v=4">${STYLE}</head>
<body class="admin"><div class="layout">
<nav class="side" aria-label="GTT Manager">
  <div class="brand">GTT Manager</div>
  ${link('/admin/', 'dash', 'Dashboard', counts ? counts.review + counts.due : 0)}
  ${link('/admin/reservations', 'res', 'Reservations')}
  ${link('/admin/travelers', 'trav', 'Travel preparation', counts?.review)}
  ${link('/admin/trips', 'trips', 'Trips & prices', 0, true)}
  ${link('/admin/reports', 'reports', 'Financial reports', 0, true)}
  ${link('/admin/staff', 'staff', 'Staff', 0, true)}
  <a href="/" target="_blank" rel="noopener"><span>View website ↗</span></a>
  <div class="who">${me.name} · ${me.role}<br><a href="/admin/account" style="padding:4px 0;display:inline">My account</a> ·
  <form method="post" action="/admin/logout" style="display:inline;margin:0"><button style="background:none;border:0;color:#d3dbe7;font:inherit;font-weight:600;cursor:pointer;padding:0">Sign out</button></form></div>
</nav>
<div class="content"><main>
${flash?.err ? html`<div class="alert err" role="alert" style="margin-bottom:16px">${flash.err}</div>` : flash?.ok ? html`<div class="alert ok" role="status" style="margin-bottom:16px">${flash.ok}</div>` : ''}
${body}
</main></div></div></body></html>`;
  return new Response(doc.value, { headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' } });
}

export function loginPage(error?: string, email = ''): Response {
  const doc = html`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex">
<title>Staff sign in — GTT Manager</title><link rel="stylesheet" href="/css/site.css?v=4"></head>
<body class="admin" style="display:flex;align-items:center;justify-content:center;padding:24px;background:#0b1d35">
<form method="post" action="/admin/login" class="card" style="width:100%;max-width:400px;display:flex;flex-direction:column;gap:14px">
<div class="eyebrow">Global Trade Travel</div>
<h1 style="font-family:Georgia,serif;font-weight:400;margin:0;color:#0b1d35">GTT Manager</h1>
${error ? html`<div class="alert err" role="alert">${error}</div>` : ''}
<label class="f">Email<input type="email" name="email" required autocomplete="username" value="${email}" autofocus></label>
<label class="f">Password<input type="password" name="password" required autocomplete="current-password"></label>
<button class="btn btn-navy" type="submit">Sign in</button>
<p class="muted" style="margin:0">Travelers sign in at the <a href="/portal/login" style="color:#8a6420">Traveler Portal</a>.</p></form></body></html>`;
  return new Response(doc.value, { status: error ? 401 : 200, headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' } });
}

export const st = (s: string, label?: string) => html`<span class="st ${s}">${label || s.replace(/_/g, ' ')}</span>`;
const envTag = (e: string) => (e === 'test' ? html` <span class="st test">test</span>` : '');
const sel = (name: string, opts: Record<string, string>, cur: string, cls = 's') => html`<select name="${name}" class="${cls}">${Object.entries(opts).map(([v, l]) => html`<option value="${v}" ${v === cur ? raw('selected') : ''}>${l}</option>`)}</select>`;
const docChip = (s: string) => st(s === 'approved' ? 'paid_in_full' : s === 'uploaded' ? 'deposit_paid' : s === 'rejected' ? 'cancelled' : 'pending_payment', DOC_STATUS_STAFF[s]);
const link = (href: string, text: unknown) => html`<a href="${href}" style="color:#8a6420;font-weight:700">${text}</a>`;

// ---------- dashboard ----------
export interface DashData {
  kpi: { collected: number; outstanding: number; confirmed: number; travelers: number; pending: number };
  review: any[]; due: any[]; noDocs: any[]; recent: (Reservation & { trip_title: string })[]; upcoming: any[]; stripeEnv: string;
}
export function dashboard(me: Me, d: DashData, flash: Flash, counts: Counts): Response {
  return shell(me, 'dash', 'Dashboard', html`
<div class="bar"><h1>Hello, ${me.name.split(' ')[0]}</h1><a class="btn btn-gold" href="/admin/reservations">Find a reservation</a></div>
${d.stripeEnv === 'test' ? html`<div class="alert info" style="margin-bottom:16px">Stripe is using <strong>test</strong> keys. Test bookings are tagged <span class="st test">test</span> and never counted in live totals.</div>` : d.stripeEnv === '' ? html`<div class="alert info" style="margin-bottom:16px">Online payments are off until a Stripe key is added in Cloudflare.</div>` : ''}
<div class="kpis">
  <div class="kpi"><b>${money(d.kpi.collected)}</b><span>Collected (live, net of refunds)</span></div>
  <div class="kpi"><b>${money(d.kpi.outstanding)}</b><span>Balances still owed (live)</span></div>
  <div class="kpi"><b>${d.kpi.confirmed}</b><span>Confirmed reservations · ${d.kpi.travelers} travelers</span></div>
  <div class="kpi"><b>${d.kpi.pending}</b><span>Checkouts started, not paid (24h)</span></div>
</div>
<div class="grid2">
  <div class="card"><h2>Documents to review <span class="badge">${d.review.length}</span></h2>
    ${d.review.length ? html`<ul class="attn">${d.review.slice(0, 12).map((x) => html`<li>${link(`/admin/reservations/${x.code}#t${x.traveler_id}`, `${x.first_name} ${x.last_name}`)} — ${DOC_TYPES[x.doc_type]?.label || x.doc_type}<span class="muted"> · ${x.code}</span>${envTag(x.environment)}</li>`)}</ul>` : html`<p class="muted">Nothing waiting.</p>`}
  </div>
  <div class="card"><h2>Balances due within 30 days (60 days before departure) <span class="badge">${d.due.length}</span></h2>
    ${d.due.length ? html`<ul class="attn">${d.due.slice(0, 12).map((x) => html`<li>${link(`/admin/reservations/${x.code}`, x.code)} ${x.lead_name} — <strong>${money(x.balance)}</strong> <span class="muted">due ${fmtDate(x.due_date)}</span>${x.overdue ? html` <span class="st cancelled">overdue</span>` : ''}${envTag(x.environment)}</li>`)}</ul>` : html`<p class="muted">No balances coming due.</p>`}
  </div>
  <div class="card"><h2>Confirmed, no documents requested yet <span class="badge">${d.noDocs.length}</span></h2>
    ${d.noDocs.length ? html`<ul class="attn">${d.noDocs.slice(0, 12).map((x) => html`<li>${link(`/admin/reservations/${x.code}`, x.code)} ${x.lead_name} · ${x.trip_title}${envTag(x.environment)}</li>`)}</ul>` : html`<p class="muted">Every confirmed traveler has a document request.</p>`}
  </div>
  <div class="card"><h2>Upcoming trips</h2>
    ${d.upcoming.length ? html`<ul class="attn">${d.upcoming.map((t) => html`<li>${link(`/admin/travelers?trip=${t.id}`, t.title)} <span class="muted">${t.start_date ? dateRange(t.start_date, t.end_date) : 'no dates yet'}</span> — ${t.travelers} traveler${t.travelers === 1 ? '' : 's'} confirmed</li>`)}</ul>` : html`<p class="muted">No published trips.</p>`}
  </div>
</div>
<h2 style="font-family:Georgia,serif;font-weight:400;color:#0b1d35;margin-top:28px">Latest reservations</h2>
${resTable(d.recent)}`, flash, counts);
}

export function resTable(rows: (Reservation & { trip_title: string })[]) {
  return html`<div class="tbl-box"><table class="tbl"><thead><tr><th>Code</th><th>Trip</th><th>Lead traveler</th><th class="num">Travelers</th><th class="num">Amount due</th><th class="num">Paid</th><th class="num">Balance</th><th>Status</th><th>Booked</th></tr></thead><tbody>
${rows.length ? rows.map((r) => html`<tr><td>${link(`/admin/reservations/${r.code}`, r.code)}${envTag(r.environment)}</td><td>${r.trip_title}</td><td>${r.lead_name}<br><span class="muted">${r.lead_email}</span></td>
<td class="num">${r.travelers_count}</td><td class="num">${money(r.total_cents + (r.finance_charge_cents || 0))}</td><td class="num">${money(r.paid_cents)}</td><td class="num">${money(Math.max(0, r.total_cents + (r.finance_charge_cents || 0) - r.paid_cents - (r.refunded_cents || 0)))}</td><td>${st(r.status)}</td><td>${r.created_at.slice(0, 10)}</td></tr>`)
  : html`<tr><td colspan="9" class="muted">No reservations match.</td></tr>`}</tbody></table></div>`;
}

export function reservationsPage(me: Me, rows: (Reservation & { trip_title: string })[], f: { env: string; status: string; trip: string; q: string }, trips: Trip[], counts: Counts): Response {
  const opts = { '': 'All statuses', pending_payment: 'Awaiting payment', deposit_paid: 'Deposit paid', paid_in_full: 'Paid in full', cancelled: 'Cancelled', expired: 'Not completed' };
  return shell(me, 'res', 'Reservations', html`<div class="bar"><h1>Reservations</h1></div>
<form method="get" class="card" style="display:flex;gap:12px;flex-wrap:wrap;margin-bottom:16px;align-items:flex-end;padding:16px 18px">
<label class="f" style="flex:1 1 240px">Search<input name="q" value="${f.q}" placeholder="Code, name or email"></label>
<label class="f">Trip${sel('trip', { '': 'All trips', ...Object.fromEntries(trips.map((t) => [String(t.id), t.title])) }, f.trip, '')}</label>
<label class="f">Status${sel('status', opts, f.status, '')}</label>
<label class="f">Payments${sel('env', { live: 'Live', test: 'Test' }, f.env, '')}</label>
<button class="btn btn-navy" type="submit">Filter</button></form>${resTable(rows)}`, undefined, counts);
}

// ---------- reservation workspace ----------
export interface ResData {
  r: Reservation; trip: Trip; pkg: Package | null; f: FinanceState; travelers: (Traveler & { docs: any[] })[];
  payments: any[]; refunds: any[]; notes: any[]; audit: any[]; plan?: any;
}
/** "Paid add-ons: Visa Services · Flights from 1. Seattle 2. … 3. …" — empty when none. */
export function addonLine(t: Traveler) {
  if (!t.addon_visa && !t.addon_flight) return '';
  const ap = json<string[]>(t.airports, []);
  return html`<div style="font-size:14px;background:#faf6ec;border-radius:8px;padding:8px 12px"><strong style="color:#6b4c14">Paid add-ons:</strong>
    ${t.addon_visa ? html`Visa Services` : ''}${t.addon_visa && t.addon_flight ? ' · ' : ''}${t.addon_flight ? html`Flights — preferred airports: ${ap.map((c, i) => `${i + 1}. ${AIRPORTS[c] || c}`).join('  ')}` : ''}</div>`;
}
export function reservationDetail(me: Me, d: ResData, flash: Flash, counts: Counts): Response {
  const { r, trip, f } = d;
  const admin = me.role === 'admin';
  const closed = r.status === 'cancelled' || r.status === 'expired';
  const base = `/admin/reservations/${r.code}`;
  const trav = (t: Traveler & { docs: any[] }) => {
    const have = new Set(t.docs.map((x) => x.doc_type));
    const missing = Object.keys(DOC_TYPES).filter((k) => !have.has(k));
    return html`
<div class="tr-card" id="t${t.id}">
  <div style="display:flex;justify-content:space-between;gap:10px;flex-wrap:wrap;align-items:baseline">
    <strong style="font-size:17px;color:#0b1d35">${t.position}. ${t.first_name} ${t.last_name}</strong>
    <span class="muted">${t.email || ''} ${t.phone || ''}</span>
  </div>
  ${addonLine(t)}
  <div class="grid2" style="gap:12px">
    <form method="post" action="${base}/travelers/${t.id}/visa" class="inline" style="flex-wrap:wrap"><span class="muted" style="width:52px">Visa</span>${sel('visa_status', VISA_STATUS, t.visa_status)}
      <label class="check" style="font-size:13px"><input type="checkbox" name="notify" value="1" checked> email traveler</label><button class="btn btn-outline mini" type="submit">Save</button></form>
    <form method="post" action="${base}/travelers/${t.id}/flight" style="display:flex;flex-direction:column;gap:6px;margin:0">
      <div class="inline" style="flex-wrap:wrap"><span class="muted" style="width:52px">Flight</span>${sel('flight_status', FLIGHT_STATUS, t.flight_status)}
      <label class="check" style="font-size:13px"><input type="checkbox" name="notify" value="1" checked> email traveler</label><button class="btn btn-outline mini" type="submit">Save</button></div>
      <textarea name="flight_details" rows="2" class="s" placeholder="Airline, flight numbers, times, confirmation code">${t.flight_details || ''}</textarea>
    </form>
  </div>
  <div class="muted" style="font-size:14px">Emergency contact: ${t.emergency_name ? html`<strong style="color:#1c2533">${t.emergency_name}</strong> · ${t.emergency_phone || ''}${t.emergency_relation ? ` · ${t.emergency_relation}` : ''}` : html`<span style="color:#8a1f11">not provided yet</span>`}${t.flight_status === 'booked' ? ' (locked for the traveler — flight booked)' : ''}</div>
  <div>
    <strong style="color:#0b1d35">Documents</strong>
    ${t.docs.length ? t.docs.map((x) => html`
    <div class="doc-row">
      <span>${DOC_TYPES[x.doc_type]?.label || x.doc_type} ${docChip(x.status)}${x.file_name ? html` <a href="/admin/docs/${x.id}" target="_blank" rel="noopener" style="color:#8a6420;font-size:14px">${x.file_name}</a>` : ''}${x.note ? html`<br><span class="muted" style="font-size:13px">Note: ${x.note}</span>` : ''}</span>
      <span class="inline">
        ${x.status === 'uploaded' ? html`<form method="post" action="${base}/docs/${x.id}/approve" class="inline"><button class="btn btn-navy mini" type="submit">Approve</button></form>` : ''}
        ${x.status === 'uploaded' || x.status === 'approved' ? html`<form method="post" action="${base}/docs/${x.id}/reject" class="inline"><input name="note" class="s" placeholder="What to fix" style="width:180px" aria-label="What to fix"><button class="btn btn-outline mini" type="submit">Ask again</button></form>` : ''}
        ${x.status === 'requested' ? html`<form method="post" action="${base}/docs/${x.id}/withdraw" class="inline"><button class="btn btn-outline mini" type="submit">Withdraw request</button></form>` : ''}
      </span>
    </div>`) : html`<p class="muted" style="margin:6px 0">None requested yet.</p>`}
    ${!closed && missing.length ? html`<form method="post" action="${base}/travelers/${t.id}/request" style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin-top:10px">
      ${missing.map((k) => html`<label class="chip"><input type="checkbox" name="doc" value="${k}" ${STANDARD_DOCS.includes(k) ? raw('checked') : ''}> ${DOC_TYPES[k].label}</label>`)}
      <button class="btn btn-navy mini" type="submit">Request selected</button></form>` : ''}
  </div>
</div>`;
  };

  return shell(me, 'res', r.code, html`
<p style="margin:0 0 6px"><a href="/admin/reservations" style="color:#8a6420">← Reservations</a></p>
<div class="bar"><h1>${r.code} ${st(r.status)}${envTag(r.environment)}</h1>
  <div class="inline" style="flex-wrap:wrap">
    ${!closed ? html`<form method="post" action="${base}/request-standard" class="inline"><button class="btn btn-gold mini" type="submit">Request standard documents for everyone</button></form>` : ''}
    <form method="post" action="${base}/portal-link" class="inline"><button class="btn btn-outline mini" type="submit">Email portal sign-in link</button></form>
  </div>
</div>
<div class="grid2" style="margin-bottom:18px">
  <div class="card"><h2>Booking</h2>
    <div class="sumrow"><span>Trip</span>${link(`/admin/trips/${trip.id}`, trip.title)}</div>
    <div class="sumrow"><span>Dates</span><span>${trip.start_date ? dateRange(trip.start_date, trip.end_date) : 'Not set'}</span></div>
    <div class="sumrow"><span>Package</span><span>${d.pkg?.name || '#' + r.package_id}</span></div>
    <div class="sumrow"><span>Lead</span><span>${r.lead_name}</span></div>
    <div class="sumrow"><span>Email</span><a href="mailto:${r.lead_email}" style="color:#8a6420">${r.lead_email}</a></div>
    <div class="sumrow"><span>Phone</span><span>${r.lead_phone ? html`<a href="https://wa.me/${r.lead_phone.replace(/\D/g, '')}" target="_blank" rel="noopener" style="color:#8a6420">${r.lead_phone}</a>` : '—'}</span></div>
    <div class="sumrow"><span>Booked</span><span>${r.created_at.slice(0, 16).replace('T', ' ')} UTC</span></div>
    <div class="sumrow"><span>Traveler signs in with</span><span class="muted">${r.lead_email} + ${r.code}</span></div>
  </div>
  <div class="card"><h2>Money</h2>
    <div class="sumrow"><span>Trip: (${money(r.unit_price_cents)} − ${money(r.unit_discount_cents)} + ${money(r.unit_services_cents)}) × ${r.travelers_count}</span><span>${money(r.subtotal_cents - r.addons_cents)}</span></div>
    ${r.visa_count ? html`<div class="sumrow"><span>Visa Services: ${money(r.visa_unit_cents)} × ${r.visa_count}</span><span>${money(r.visa_unit_cents * r.visa_count)}</span></div>` : ''}
    ${r.flight_count ? html`<div class="sumrow"><span>Flights: ${money(r.flight_unit_cents)} × ${r.flight_count}</span><span>${money(r.flight_unit_cents * r.flight_count)}</span></div>` : ''}
    ${r.addons_cents ? html`<div class="sumrow"><span>Subtotal</span><span>${money(r.subtotal_cents)}</span></div>` : ''}
    <div class="sumrow"><span>Tax (${r.tax_rate_bp / 100}%)</span><span>${money(r.tax_cents)}</span></div>
    ${r.service_fee_cents ? html`<div class="sumrow"><span>Booking &amp; Payment Service Fee (${r.service_fee_bp / 100}%)</span><span>${money(r.service_fee_cents)}</span></div>` : ''}
    <div class="sumrow"><span>Trip total</span><span>${money(r.total_cents)}</span></div>
    ${r.finance_charge_cents ? html`<div class="sumrow"><span>Interest, 7% APR (${r.interest_months} month${r.interest_months === 1 ? '' : 's'}, last ${(r.finance_assessed_at || '').slice(0, 10)})</span><span>${money(r.finance_charge_cents)}</span></div>` : ''}
    <div class="sumrow total"><span>Amount due</span><span>${money(f.amount_due_cents)}</span></div>
    <div class="sumrow"><span>Paid (net of refunds)</span><strong>${money(r.paid_cents)}</strong></div>
    <div class="sumrow"><span>Balance</span><strong>${money(f.balance_cents)}</strong></div>
    <div class="sumrow"><span>Deposit (${r.deposit_pct}%)</span><span>${money(r.deposit_cents)}${r.deposit_paid_at ? ` · received ${r.deposit_paid_at.slice(0, 10)}` : ''}</span></div>
    ${f.interest_free_until && f.in_interest_free && f.balance_cents ? html`<div class="sumrow"><span>Interest-free until</span><span>${fmtDate(f.interest_free_until)}</span></div>` : ''}
    ${f.next_interest_date && f.balance_cents ? html`<div class="sumrow"><span>Next interest</span><span>${fmtDate(f.next_interest_date)} <span class="muted">(about ${money(f.next_interest_cents)} on today's balance)</span></span></div>` : ''}
    ${r.transfers ? html`<div class="sumrow"><span>Trip transfers</span><span>${r.transfers}</span></div>` : ''}
    ${f.balance_due_date ? html`<div class="sumrow"><span>Balance due</span><span>${fmtDate(f.balance_due_date)}${f.overdue ? html` <span class="st cancelled">overdue</span>` : ''}</span></div>` : ''}
    <div class="sumrow"><span>Installments used</span><span>${f.installments_paid} of 18</span></div>
    ${d.plan ? html`<div class="sumrow"><span>Automatic payments</span><span>${({ active: 'On', pending: 'Card not saved yet', off: 'Off', failed: 'Stopped (3 failed tries)', done: 'Finished' } as Record<string, string>)[d.plan.status] || d.plan.status}${d.plan.card_label ? ` · ${d.plan.card_label}` : ''}${d.plan.status === 'active' && d.plan.next_date ? ` · next ${d.plan.next_date}` : ''} · ${d.plan.payments_made}/${d.plan.payments_planned} made</span></div>
    ${d.plan.last_error ? html`<div class="sumrow"><span>Last autopay error</span><span style="color:#8a1f11">${d.plan.last_error}</span></div>` : ''}
    ${['active', 'pending', 'failed'].includes(d.plan.status) ? html`<form method="post" action="/admin/reservations/${r.code}/autopay-off" class="inline" onsubmit="return confirm('Turn off automatic payments for this traveler?')"><button class="btn btn-outline mini" type="submit">Turn off automatic payments</button></form>` : ''}` : ''}
  </div>
</div>
<div class="card" style="margin-bottom:18px"><h2>Travelers &amp; travel preparation</h2><div class="stack">${d.travelers.map(trav)}</div></div>
<div class="grid2" style="margin-bottom:18px">
  <div class="card"><h2>Payments</h2>
    <div class="tbl-box"><table class="tbl"><thead><tr><th>Date</th><th>Kind</th><th>Method</th><th class="num">Amount</th><th>Status</th></tr></thead><tbody>
    ${d.payments.length ? d.payments.map((p) => html`<tr><td>${(p.paid_at || p.created_at).slice(0, 10)}</td><td>${p.kind}</td><td>${p.method}${p.note ? html`<br><span class="muted">${p.note}</span>` : ''}</td><td class="num">${money(p.amount_cents)}</td><td>${st(p.status)}</td></tr>`) : html`<tr><td colspan="5" class="muted">No payments.</td></tr>`}
    </tbody></table></div>
    ${admin && !closed ? html`<details style="margin-top:12px"><summary style="cursor:pointer;font-weight:600;color:#0b1d35">Record a payment made outside Stripe</summary>
    <form method="post" action="${base}/payments" class="row3" style="margin-top:10px;align-items:end">
      <label class="f">Amount ($)<input name="amount" required inputmode="decimal"></label>
      <label class="f">Method${sel('method', { zelle: 'Zelle', cash: 'Cash', bank_transfer: 'Bank transfer', check: 'Check', other: 'Other' }, 'zelle', '')}</label>
      <label class="f">Counts as${sel('kind', { installment: 'Installment', additional: 'Other payment' }, 'installment', '')}</label>
      <label class="f" style="grid-column:1/-1">Note / reference<input name="note" maxlength="200"></label>
      <div><button class="btn btn-navy" type="submit">Record payment</button></div></form></details>` : ''}
  </div>
  <div class="card"><h2>Refunds</h2>
    <div class="tbl-box"><table class="tbl"><thead><tr><th>Date</th><th>Method</th><th class="num">Amount</th><th>Reference</th></tr></thead><tbody>
    ${d.refunds.length ? d.refunds.map((x) => html`<tr><td>${x.created_at.slice(0, 10)}</td><td>${x.method}</td><td class="num">${money(x.amount_cents)}</td><td class="muted">${x.reference || ''}</td></tr>`) : html`<tr><td colspan="4" class="muted">No refunds.</td></tr>`}
    </tbody></table></div>
    ${admin ? html`<p class="muted" style="font-size:13px">Card refunds made in Stripe are recorded here automatically.</p>
    <details><summary style="cursor:pointer;font-weight:600;color:#0b1d35">Record a refund made outside Stripe</summary>
    <form method="post" action="${base}/refunds" class="row2" style="margin-top:10px;align-items:end">
      <label class="f">Amount ($)<input name="amount" required inputmode="decimal"></label>
      <label class="f">Reference / note<input name="reference" maxlength="200"></label>
      <div><button class="btn btn-navy" type="submit">Record refund</button></div></form></details>` : ''}
  </div>
</div>
<div class="grid2">
  <div class="card"><h2>Team notes</h2>
    <form method="post" action="${base}/notes" style="display:flex;flex-direction:column;gap:8px;margin-bottom:12px"><textarea name="body" rows="3" class="s" required maxlength="2000" placeholder="Visible to staff only" aria-label="Note"></textarea><div><button class="btn btn-navy mini" type="submit">Add note</button></div></form>
    ${d.notes.map((n) => html`<div style="border-top:1px solid #f0ebe1;padding:8px 0"><div class="muted" style="font-size:13px">${n.author} · ${n.created_at.slice(0, 16).replace('T', ' ')}</div><div style="white-space:pre-line">${n.body}</div></div>`)}
    ${admin && !closed ? html`<form method="post" action="${base}/cancel" onsubmit="return confirm('Cancel ${r.code}? Record any refund separately.')" style="margin-top:16px;border-top:1px solid #f0ebe1;padding-top:14px"><button class="btn btn-outline mini" type="submit">Cancel this reservation</button> <span class="muted" style="font-size:13px">Frees the seats. Travelers request cancellations by email.</span></form>` : ''}
  </div>
  <div class="card"><h2>History</h2>
    <div style="max-height:420px;overflow:auto">${d.audit.map((a) => html`<div style="border-top:1px solid #f0ebe1;padding:6px 0;font-size:13px"><span class="muted">${a.created_at.replace('T', ' ').slice(0, 16)} · ${a.actor}</span><br>${a.action.replace(/_/g, ' ')} <span class="muted">${a.detail || ''}</span></div>`)}</div>
  </div>
</div>`, flash, counts);
}

// ---------- travel preparation ----------
export function travelersPage(me: Me, rows: any[], trips: Trip[], f: { trip: string; q: string; show: string }, counts: Counts, flash: Flash): Response {
  const trip = trips.find((t) => String(t.id) === f.trip);
  return shell(me, 'trav', 'Travel preparation', html`
<div class="bar"><h1>Travel preparation${trip ? html` — ${trip.title}` : ''}</h1>
${trip ? html`<form method="post" action="/admin/travelers/request-standard" class="inline" onsubmit="return confirm('Ask every confirmed traveler on this trip for passport, photo and visa form (only those not asked yet)?')"><input type="hidden" name="trip" value="${trip.id}"><button class="btn btn-gold mini" type="submit">Request standard documents from everyone on this trip</button></form>` : ''}</div>
<form method="get" class="card" style="display:flex;gap:12px;flex-wrap:wrap;margin-bottom:16px;align-items:flex-end;padding:16px 18px">
<label class="f" style="flex:1 1 220px">Search<input name="q" value="${f.q}" placeholder="Name or reservation code"></label>
<label class="f">Trip${sel('trip', { '': 'All trips', ...Object.fromEntries(trips.map((t) => [String(t.id), t.title])) }, f.trip, '')}</label>
<label class="f">Show${sel('show', { '': 'Everyone confirmed', review: 'Documents to review', missing: 'Documents still needed', visa: 'Visa not approved', flight: 'Flight not booked', visa_service: 'Paid Visa Services', flight_service: 'Paid Flights — still to book', emergency: 'No emergency contact' }, f.show, '')}</label>
<button class="btn btn-navy" type="submit">Filter</button></form>
<div class="tbl-box"><table class="tbl"><thead><tr><th>Traveler</th><th>Reservation</th><th>Trip</th><th>Documents</th><th>Visa</th><th>Flight</th><th>Emergency contact</th></tr></thead><tbody>
${rows.length ? rows.map((x) => html`<tr>
<td><strong>${x.first_name} ${x.last_name}</strong>${x.email ? html`<br><span class="muted">${x.email}</span>` : ''}</td>
<td>${link(`/admin/reservations/${x.code}#t${x.id}`, x.code)}${envTag(x.environment)}</td>
<td>${x.trip_title}</td>
<td>${x.docs_total ? html`${x.docs_approved}/${x.docs_total} approved${x.docs_review ? html` · <span class="st deposit_paid">${x.docs_review} to review</span>` : ''}${x.docs_needed ? html` · <span class="muted">${x.docs_needed} waiting</span>` : ''}` : html`<span class="muted">none requested</span>`}</td>
<td>${st(x.visa_status === 'approved' || x.visa_status === 'not_required' ? 'paid_in_full' : x.visa_status === 'denied' ? 'cancelled' : 'pending_payment', VISA_STATUS[x.visa_status])}${x.addon_visa ? html`<br><span class="muted" style="font-size:12px">Paid Visa Services</span>` : ''}</td>
<td>${st(x.flight_status === 'booked' || x.flight_status === 'own' ? 'paid_in_full' : 'pending_payment', FLIGHT_STATUS[x.flight_status])}${x.addon_flight ? html`<br><span class="muted" style="font-size:12px">Paid Flights: ${json<string[]>(x.airports, []).join(' › ')}</span>` : ''}</td>
<td>${x.emergency_name ? 'Yes' : html`<span style="color:#8a1f11">Missing</span>`}</td></tr>`) : html`<tr><td colspan="7" class="muted">No travelers match.</td></tr>`}
</tbody></table></div>`, flash, counts);
}

// ---------- reports ----------
export interface ReportData {
  env: string; from: string; to: string; trip: string; trips: Trip[];
  received: number; refunded: number; byTrip: { title: string; received: number; refunded: number; count: number }[];
  byMethod: { method: string; amount: number }[]; outstanding: number; financeCharges: number; lines: any[];
}
export function reportsPage(me: Me, d: ReportData, counts: Counts): Response {
  const q = new URLSearchParams({ env: d.env, from: d.from, to: d.to, trip: d.trip }).toString();
  return shell(me, 'reports', 'Financial reports', html`
<div class="bar"><h1>Financial reports</h1><a class="btn btn-gold" href="/admin/reports.csv?${q}">Download CSV</a></div>
<form method="get" class="card" style="display:flex;gap:12px;flex-wrap:wrap;margin-bottom:16px;align-items:flex-end;padding:16px 18px">
<label class="f">From<input type="date" name="from" value="${d.from}"></label>
<label class="f">To<input type="date" name="to" value="${d.to}"></label>
<label class="f">Trip${sel('trip', { '': 'All trips', ...Object.fromEntries(d.trips.map((t) => [String(t.id), t.title])) }, d.trip, '')}</label>
<label class="f">Payments${sel('env', { live: 'Live only', test: 'Test only' }, d.env, '')}</label>
<button class="btn btn-navy" type="submit">Update</button></form>
${d.env === 'test' ? html`<div class="alert info" style="margin-bottom:16px">Showing <strong>test</strong> payments only. They are never included in live reports.</div>` : ''}
<div class="kpis">
  <div class="kpi"><b>${money(d.received)}</b><span>Received ${d.from} → ${d.to}</span></div>
  <div class="kpi"><b>${money(d.refunded)}</b><span>Refunded in period</span></div>
  <div class="kpi"><b>${money(d.received - d.refunded)}</b><span>Net received</span></div>
  <div class="kpi"><b>${money(d.outstanding)}</b><span>Balances still owed today${d.financeCharges ? ` (incl. ${money(d.financeCharges)} finance charges)` : ''}</span></div>
</div>
<div class="grid2" style="margin-bottom:18px">
  <div class="card"><h2>By trip</h2><div class="tbl-box"><table class="tbl"><thead><tr><th>Trip</th><th class="num">Payments</th><th class="num">Received</th><th class="num">Refunded</th></tr></thead><tbody>
  ${d.byTrip.length ? d.byTrip.map((x) => html`<tr><td>${x.title}</td><td class="num">${x.count}</td><td class="num">${money(x.received)}</td><td class="num">${money(x.refunded)}</td></tr>`) : html`<tr><td colspan="4" class="muted">Nothing in this period.</td></tr>`}</tbody></table></div></div>
  <div class="card"><h2>By method</h2><div class="tbl-box"><table class="tbl"><thead><tr><th>Method</th><th class="num">Received</th></tr></thead><tbody>
  ${d.byMethod.length ? d.byMethod.map((x) => html`<tr><td>${x.method}</td><td class="num">${money(x.amount)}</td></tr>`) : html`<tr><td colspan="2" class="muted">Nothing in this period.</td></tr>`}</tbody></table></div></div>
</div>
<div class="card"><h2>Transactions</h2><div class="tbl-box"><table class="tbl"><thead><tr><th>Date</th><th>Reservation</th><th>Lead traveler</th><th>Trip</th><th>Type</th><th>Method</th><th class="num">Amount</th></tr></thead><tbody>
${d.lines.length ? d.lines.map((x) => html`<tr><td>${x.date.slice(0, 10)}</td><td>${link(`/admin/reservations/${x.code}`, x.code)}</td><td>${x.lead_name}</td><td>${x.trip_title}</td><td>${x.type}</td><td>${x.method}</td><td class="num">${x.type === 'refund' ? '−' : ''}${money(x.amount_cents)}</td></tr>`) : html`<tr><td colspan="7" class="muted">No transactions.</td></tr>`}
</tbody></table></div></div>`, undefined, counts);
}

// ---------- staff ----------
export function staffPage(me: Me, rows: any[], ownerEmail: string, counts: Counts, flash: Flash): Response {
  return shell(me, 'staff', 'Staff', html`<div class="bar"><h1>Staff</h1></div>
<div class="grid2">
<div class="card"><h2>Team</h2><div class="tbl-box"><table class="tbl"><thead><tr><th>Name</th><th>Role</th><th>Last sign-in</th><th></th></tr></thead><tbody>
<tr><td><strong>Owner</strong><br><span class="muted">${ownerEmail}</span></td><td>admin</td><td class="muted">—</td><td class="muted">Password set in Cloudflare</td></tr>
${rows.map((s) => html`<tr><td><strong>${s.name}</strong>${s.active ? '' : html` <span class="st cancelled">inactive</span>`}<br><span class="muted">${s.email}</span></td><td>${s.role}</td><td>${s.last_login ? s.last_login.slice(0, 16).replace('T', ' ') : 'never'}</td>
<td><form method="post" action="/admin/staff/${s.id}" class="inline" style="flex-wrap:wrap">${sel('role', { staff: 'staff', admin: 'admin' }, s.role)}${sel('active', { '1': 'active', '0': 'inactive' }, String(s.active))}<input name="password" class="s" placeholder="New temporary password" style="width:190px" autocomplete="new-password" aria-label="New temporary password"><button class="btn btn-outline mini" type="submit">Save</button></form></td></tr>`)}
</tbody></table></div></div>
<form method="post" action="/admin/staff" class="card" style="display:flex;flex-direction:column;gap:12px"><h2>Add a team member</h2>
<label class="f">Name<input name="name" required maxlength="80"></label>
<label class="f">Email<input type="email" name="email" required maxlength="120"></label>
<label class="f">Role${sel('role', { staff: 'Staff — reservations and travel preparation', admin: 'Admin — everything, including prices, money and reports' }, 'staff', '')}</label>
<label class="f">Temporary password<input name="password" required minlength="10" autocomplete="new-password"></label>
<p class="muted" style="margin:0">They choose their own password the first time they sign in.</p>
<div><button class="btn btn-navy" type="submit">Add team member</button></div></form>
</div>`, flash, counts);
}

export function accountPage(me: Me, first: boolean, counts: Counts, flash: Flash): Response {
  return shell(me, '', 'My account', html`<div class="bar"><h1>My account</h1></div>
${first ? html`<div class="alert info" style="margin-bottom:16px">Welcome! Please choose your own password to continue.</div>` : ''}
${me.sid === 0 ? html`<div class="card"><p>You're signed in as the owner. The owner password is the <code>ADMIN_PASSWORD</code> secret in Cloudflare (Workers &amp; Pages → globaltradetravel → Settings → Variables and Secrets).</p></div>` : html`
<form method="post" action="/admin/account" class="card" style="display:flex;flex-direction:column;gap:12px;max-width:480px">
<h2>Change password</h2>
${first ? '' : html`<label class="f">Current password<input type="password" name="current" required autocomplete="current-password"></label>`}
<label class="f">New password<input type="password" name="password" required minlength="10" autocomplete="new-password"></label>
<label class="f">Repeat new password<input type="password" name="password2" required minlength="10" autocomplete="new-password"></label>
<p class="muted" style="margin:0">At least 10 characters, with letters and numbers.</p>
<div><button class="btn btn-navy" type="submit">Save password</button></div></form>`}`, flash, counts);
}

// ---------- trips ----------
export function tripsAdmin(me: Me, trips: (Trip & { pkgs: number; booked: number })[], counts: Counts, flash: Flash): Response {
  return shell(me, 'trips', 'Trips', html`<div class="bar"><h1>Trips &amp; prices</h1><a class="btn btn-gold" href="/admin/trips/new">Add a trip</a></div>
<div class="tbl-box"><table class="tbl"><thead><tr><th>Trip</th><th>Dates</th><th>Status</th><th>Price</th><th class="num">Travelers booked</th><th></th></tr></thead><tbody>
${trips.length ? '' : html`<tr><td colspan="6" class="muted">No trips yet. Click <strong>Add a trip</strong> to create one.</td></tr>`}
${trips.map((t) => html`<tr><td><strong>${t.title}</strong><br><span class="muted">/trips/${t.slug}/</span></td><td>${dateRange(t.start_date, t.end_date) || html`<span style="color:#8a1f11">not set</span>`}</td><td>${t.cancelled ? st('cancelled', 'cancelled') : st(t.status === 'published' ? 'paid_in_full' : t.status === 'closed' ? 'cancelled' : 'pending_payment', t.status)}</td><td>${t.pkgs ? (t.pkgs === 1 ? 'Set' : `${t.pkgs} options`) : html`<span style="color:#8a1f11">Not set</span>`}</td><td class="num">${t.booked}</td>
<td>${link(`/admin/trips/${t.id}`, 'Edit')} · <a href="/admin/travelers?trip=${t.id}" style="color:#8a6420">Travelers</a> · <a href="/trips/${t.slug}/" target="_blank" style="color:#8a6420">View</a>
<form method="post" action="/admin/trips/${t.id}/delete" class="inline" style="display:inline" onsubmit="return confirm('Delete the trip “${t.title}” and its prices? This can\u2019t be undone.${t.booked ? ' Its bookings are kept.' : ''}')"> · <button type="submit" style="background:none;border:0;padding:0;font:inherit;color:#8a1f11;cursor:pointer;text-decoration:underline">Delete</button></form></td></tr>`)}</tbody></table></div>
<p class="muted">Booking opens when a trip is <strong>published</strong> and has a price set. <strong>Cancelled</strong> trips stay on the website marked as cancelled and can't be booked.</p>`, flash, counts);
}

export function tripForm(me: Me, t: Partial<Trip> | null, pkgs: Package[], counts: Counts, flash: Flash): Response {
  const v = (k: keyof Trip) => (t?.[k] ?? '') as string;
  const itin = json<{ day: string; title: string; body?: string }[]>(t?.itinerary ?? null, []).map((d) => [d.day, d.title, d.body || ''].join(' | ')).join('\n');
  const lines = (k: keyof Trip) => json<string[]>((t?.[k] as string) ?? null, []).join('\n');
  const dollars = (c: number) => (c / 100).toFixed(2);
  const action = t?.id ? `/admin/trips/${t.id}` : '/admin/trips/new';
  return shell(me, 'trips', t?.id ? `Edit ${v('title')}` : 'New trip', html`
<p style="margin:0 0 6px"><a href="/admin/trips" style="color:#8a6420">← Trips</a></p>
<div class="bar"><h1>${t?.id ? v('title') : 'New trip'}</h1>${t?.id && t.slug ? html`<div class="inline"><a class="btn btn-outline mini" href="/trips/${t.slug}/" target="_blank">View on website ↗</a>
  <form method="post" action="/admin/trips/${t.id}/delete" class="inline" onsubmit="return confirm('Delete this trip and its prices? This can\u2019t be undone. Any bookings are kept.')"><button class="btn btn-outline mini" type="submit" style="color:#8a1f11;border-color:#e3c2bb">Delete trip</button></form></div>` : ''}</div>
${t?.id ? html`
<div class="card" style="margin-bottom:18px"><h2>Trip price</h2>
<p class="muted">Prices are per traveler. Tax is added at checkout. Changing a price never changes bookings already made.
Most trips need just <strong>one</strong> price — travelers then see the price without having to choose. Add more only if you sell different options (for example a shared room and a private room).</p>
${[...pkgs, null].map((p) => html`
<form method="post" action="/admin/trips/${t.id}/packages${p ? '/' + p.id : ''}" style="display:flex;flex-direction:column;gap:12px;border:1px solid #ece6da;border-radius:12px;padding:16px;margin-bottom:12px">
  <strong style="color:#0b1d35">${p ? p.name : pkgs.length ? '+ Add another price option' : 'Set the trip price'}</strong>
  <div class="row3"><label class="f">Name<input name="name" required maxlength="80" value="${p?.name || (pkgs.length ? '' : 'Standard')}" placeholder="Standard (shared room)"></label>
  <label class="f">Price ($)<input name="price" required inputmode="decimal" value="${p ? dollars(p.price_cents) : ''}"></label>
  <label class="f">Discount ($)<input name="discount" inputmode="decimal" value="${p ? dollars(p.discount_cents) : '0'}"></label></div>
  <div class="row3"><label class="f">Services ($)<input name="services" inputmode="decimal" value="${p ? dollars(p.services_cents) : '0'}"></label>
  <div class="f"><span>Deposit</span><span class="muted" style="padding-top:10px">Traveler chooses 10%, 15%, 25% or 50%</span></div>
  <label class="f">Seats (blank = unlimited)<input type="number" name="capacity" min="0" value="${p?.capacity == null ? '' : String(p.capacity)}"></label></div>
  <label class="f">Description (optional)<input name="description" maxlength="200" value="${p?.description || ''}"></label>
  <div style="display:flex;gap:16px;align-items:center;flex-wrap:wrap"><label class="check"><input type="checkbox" name="active" value="1" ${!p || p.active ? raw('checked') : ''}> Bookable</label>
  <button class="btn btn-navy" type="submit">${p ? 'Save price' : pkgs.length ? 'Add price option' : 'Save trip price'}</button>
  ${p ? html`<button class="btn btn-outline" type="submit" formaction="/admin/trips/${t.id}/packages/${p.id}/delete" formnovalidate onclick="return confirm('Delete the price “${p.name}”? Bookings already made keep their price.')" style="color:#8a1f11;border-color:#e3c2bb">Delete</button>` : ''}</div>
</form>`)}</div>` : ''}
<form method="post" action="${action}" class="card" style="display:flex;flex-direction:column;gap:14px">
  <h2>Trip details</h2>
  <div class="row2"><label class="f">Title<input name="title" required maxlength="120" value="${v('title')}"></label>
  <label class="f">Web address (slug)<input name="slug" required pattern="[a-z0-9-]+" maxlength="80" value="${v('slug')}" placeholder="spring-canton-fair-2027"></label></div>
  <div class="row3"><label class="f">Season label<input name="season" maxlength="40" value="${v('season')}" placeholder="Spring 2027"></label>
  <label class="f">Start date<input type="date" name="start_date" value="${v('start_date')}"></label>
  <label class="f">End date<input type="date" name="end_date" value="${v('end_date')}"></label></div>
  <div class="row3"><label class="f">Location<input name="location" maxlength="80" value="${v('location')}"></label>
  <label class="f">Image file name<input name="image" maxlength="120" value="${v('image')}" placeholder="Canton-Fair-Entrance-in-Motion.png"></label>
  <label class="f">Status<select name="status">${(['draft', 'published', 'closed', 'cancelled'] as const).map((s) => html`<option value="${s}" ${(t?.cancelled ? 'cancelled' : v('status') || 'draft') === s ? raw('selected') : ''}>${s}</option>`)}</select></label></div>
  <div class="row2"><label class="f">Card summary (1–2 sentences)<textarea name="summary" rows="2" maxlength="300">${v('summary')}</textarea></label>
  <label class="f">Tags<input name="tags" maxlength="120" value="${v('tags')}" placeholder="Trade fair • Sourcing • Networking"></label></div>
  <label class="f">Overview<textarea name="overview" rows="5">${v('overview')}</textarea></label>
  <label class="f">Itinerary — one day per line: Day | Title | Description<textarea name="itinerary" rows="6" placeholder="Day 1 | Arrive in Guangzhou | Airport pickup and welcome dinner">${itin}</textarea></label>
  <div class="row2"><label class="f">Included — one per line<textarea name="included" rows="6">${lines('included')}</textarea></label>
  <label class="f">Not included — one per line<textarea name="excluded" rows="6">${lines('excluded')}</textarea></label></div>
  <div class="row2"><label class="f">Hotel<textarea name="hotel" rows="3">${v('hotel')}</textarea></label>
  <label class="f">Transportation<textarea name="transportation" rows="3">${v('transportation')}</textarea></label></div>
  <label class="f">Trip policies (optional)<textarea name="policies" rows="3">${v('policies')}</textarea></label>
  <div style="border:1px solid #ece6da;border-radius:12px;padding:16px;display:flex;flex-direction:column;gap:10px">
    <strong style="color:#0b1d35">Additional services travelers can add</strong>
    <p class="muted" style="margin:0">Price per traveler. Leave blank if this trip doesn't offer it. Tax is added the same as the trip price. Changing a price never changes bookings already made.</p>
    <div class="row2"><div style="display:flex;flex-direction:column;gap:6px"><label class="f">Visa Services ($)<input name="visa_service" inputmode="decimal" value="${t?.visa_service_cents == null || Number.isNaN(t.visa_service_cents) ? '' : dollars(t.visa_service_cents)}" placeholder="Not offered"></label>
      ${t?.id && t.visa_service_cents != null && !Number.isNaN(t.visa_service_cents) ? html`<div><button class="btn btn-outline mini" type="submit" formaction="/admin/trips/${t.id}/services/visa/remove" formnovalidate onclick="return confirm('Stop offering Visa Services on this trip?')" style="color:#8a1f11;border-color:#e3c2bb">Remove Visa Services</button></div>` : ''}</div>
    <div style="display:flex;flex-direction:column;gap:6px"><label class="f">Flights — round trip ($)<input name="flight_price" inputmode="decimal" value="${t?.flight_cents == null || Number.isNaN(t.flight_cents) ? '' : dollars(t.flight_cents)}" placeholder="Not offered"></label>
      ${t?.id && t.flight_cents != null && !Number.isNaN(t.flight_cents) ? html`<div><button class="btn btn-outline mini" type="submit" formaction="/admin/trips/${t.id}/services/flight/remove" formnovalidate onclick="return confirm('Stop offering Flights on this trip?')" style="color:#8a1f11;border-color:#e3c2bb">Remove Flights</button></div>` : ''}</div></div>
    <p class="muted" style="margin:0">Travelers who add Flights pick their top 3 departure airports: Miami/Fort Lauderdale, Orlando, Seattle, Houston, Dallas, Atlanta, New York City, San Francisco, Los Angeles.</p>
  </div>
  <div class="row3"><label class="f">Seats for the whole trip (blank = no limit)<input type="number" name="capacity" min="0" value="${t?.capacity == null || Number.isNaN(t.capacity) ? '' : String(t.capacity)}"></label>
  <label class="f">Sort order<input type="number" name="sort" value="${String(t?.sort ?? 0)}"></label></div>
  <p class="muted" style="margin:0">Trip seats are shared by all its prices (for example shared and single rooms together). Online booking closes 60 days before the start date.</p>
  <div><button class="btn btn-navy" type="submit">Save trip</button></div>
</form>`, flash, counts);
}

export function forbidden(me: Me, counts: Counts): Response {
  const r = shell(me, '', 'Admins only', html`<div class="card"><h2>Admins only</h2><p>This page is for admins. Ask an admin if you need access.</p></div>`, undefined, counts);
  return new Response(r.body, { status: 403, headers: r.headers });
}
