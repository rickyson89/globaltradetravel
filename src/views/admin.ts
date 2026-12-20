import { html, raw, Raw } from './html';
import { json, type Trip, type Package, type Reservation } from '../db';
import { money } from '../pricing';
import { dateRange } from './layout';

function shell(title: string, body: Raw, flash?: string): Response {
  const doc = html`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex"><title>${title} — GTT Admin</title><link rel="stylesheet" href="/css/site.css?v=2"></head>
<body class="admin"><div class="top"><span class="brand">GTT Manager</span><a href="/admin/">Dashboard</a><a href="/admin/reservations">Reservations</a><a href="/admin/trips">Trips</a><a href="/" target="_blank">View site</a>
<form method="post" action="/admin/logout" style="margin:0"><button class="btn btn-ghost" style="padding:6px 14px">Sign out</button></form></div>
<main>${flash ? html`<div class="alert ok" style="margin-bottom:18px">${flash}</div>` : ''}${body}</main></body></html>`;
  return new Response(doc.value, { headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' } });
}

export function loginPage(error?: string): Response {
  const doc = html`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex">
<title>Staff sign in — GTT</title><link rel="stylesheet" href="/css/site.css?v=2"></head>
<body class="admin" style="display:flex;align-items:center;justify-content:center;padding:24px">
<form method="post" action="/admin/login" class="card" style="width:100%;max-width:380px;display:flex;flex-direction:column;gap:14px">
<h1 style="font-family:Georgia,serif;font-weight:400;margin:0;color:#0b1d35">Staff sign in</h1>
${error ? html`<div class="alert err">${error}</div>` : ''}
<label class="f">Password<input type="password" name="password" required autocomplete="current-password" autofocus></label>
<button class="btn btn-navy" type="submit">Sign in</button></form></body></html>`;
  return new Response(doc.value, { status: error ? 401 : 200, headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' } });
}

const st = (s: string) => html`<span class="st ${s}">${s.replace(/_/g, ' ')}</span>`;
const envTag = (e: string) => (e === 'test' ? html` <span class="st test">test</span>` : '');

export function dashboard(k: { live_collected: number; live_outstanding: number; active: number; pending: number }, recent: (Reservation & { trip_title: string })[], envNow: string, flash?: string): Response {
  return shell('Dashboard', html`
<h1>Dashboard</h1>
${envNow === 'test' ? html`<div class="alert info" style="margin-bottom:18px">Stripe is connected with <strong>test</strong> keys. Bookings made now are test bookings and are never counted in the live totals below.</div>` : ''}
<div class="kpis">
  <div class="kpi"><b>${money(k.live_collected)}</b><span>Collected (live)</span></div>
  <div class="kpi"><b>${money(k.live_outstanding)}</b><span>Balance still owed (live)</span></div>
  <div class="kpi"><b>${k.active}</b><span>Confirmed reservations (live)</span></div>
  <div class="kpi"><b>${k.pending}</b><span>Started, not paid (last 24h)</span></div>
</div>
<h2 style="font-family:Georgia,serif;font-weight:400;color:#0b1d35">Recent reservations</h2>
${resTable(recent)}`, flash);
}

function resTable(rows: (Reservation & { trip_title: string })[]) {
  return html`<div class="tbl-box"><table class="tbl"><thead><tr><th>Code</th><th>Trip</th><th>Lead traveler</th><th class="num">Travelers</th><th class="num">Total</th><th class="num">Paid</th><th>Status</th><th>Created</th></tr></thead><tbody>
${rows.length ? rows.map((r) => html`<tr><td><a href="/admin/reservations/${r.code}" style="color:#8a6420;font-weight:700">${r.code}</a>${envTag(r.environment)}</td><td>${r.trip_title}</td><td>${r.lead_name}<br><span class="muted">${r.lead_email}</span></td>
<td class="num">${r.travelers_count}</td><td class="num">${money(r.total_cents)}</td><td class="num">${money(r.paid_cents)}</td><td>${st(r.status)}</td><td>${r.created_at.slice(0, 16).replace('T', ' ')}</td></tr>`)
  : html`<tr><td colspan="8" class="muted">No reservations yet.</td></tr>`}</tbody></table></div>`;
}

export function reservationsPage(rows: (Reservation & { trip_title: string })[], filter: { env: string; status: string }): Response {
  const opt = (name: string, v: string, cur: string, label: string) => html`<option value="${v}" ${v === cur ? raw('selected') : ''}>${label}</option>`;
  return shell('Reservations', html`<h1>Reservations</h1>
<form method="get" style="display:flex;gap:12px;flex-wrap:wrap;margin-bottom:16px;align-items:flex-end">
<label class="f">Environment<select name="env">${opt('env', 'live', filter.env, 'Live')}${opt('env', 'test', filter.env, 'Test')}</select></label>
<label class="f">Status<select name="status">${opt('s', '', filter.status, 'All')}${['pending_payment', 'deposit_paid', 'paid_in_full', 'cancelled', 'expired'].map((s) => opt('s', s, filter.status, s.replace(/_/g, ' ')))}</select></label>
<button class="btn btn-navy" type="submit">Filter</button></form>${resTable(rows)}`);
}

export function reservationDetail(r: Reservation, trip: Trip, pkg: Package | null, travelers: any[], payments: any[], audit: any[], flash?: string): Response {
  return shell(r.code, html`
<p><a href="/admin/reservations" style="color:#8a6420">← Reservations</a></p>
<h1>${r.code} ${st(r.status)}${envTag(r.environment)}</h1>
<div class="two" style="margin-bottom:20px">
  <div class="card"><h2 style="font-size:20px">Booking</h2>
    <div class="sumrow"><span>Trip</span><strong>${trip.title}</strong></div>
    <div class="sumrow"><span>Package</span><span>${pkg?.name || '#' + r.package_id}</span></div>
    ${trip.start_date ? html`<div class="sumrow"><span>Dates</span><span>${dateRange(trip.start_date, trip.end_date)}</span></div>` : ''}
    <div class="sumrow"><span>Lead</span><span>${r.lead_name}</span></div>
    <div class="sumrow"><span>Email</span><a href="mailto:${r.lead_email}" style="color:#8a6420">${r.lead_email}</a></div>
    <div class="sumrow"><span>Phone</span><span>${r.lead_phone || '—'}</span></div>
    <div class="sumrow"><span>Chose to pay</span><span>${r.pay_option === 'full' ? 'In full' : 'Deposit'}</span></div>
  </div>
  <div class="card"><h2 style="font-size:20px">Price (locked at booking)</h2>
    <div class="sumrow"><span>${money(r.unit_price_cents)} × ${r.travelers_count}</span><span>${money(r.unit_price_cents * r.travelers_count)}</span></div>
    <div class="sumrow"><span>Discount</span><span>−${money(r.unit_discount_cents * r.travelers_count)}</span></div>
    <div class="sumrow"><span>Services</span><span>${money(r.unit_services_cents * r.travelers_count)}</span></div>
    <div class="sumrow"><span>Tax (${r.tax_rate_bp / 100}%)</span><span>${money(r.tax_cents)}</span></div>
    <div class="sumrow total"><span>Total</span><span>${money(r.total_cents)}</span></div>
    <div class="sumrow"><span>Deposit (${r.deposit_pct}%)</span><span>${money(r.deposit_cents)}</span></div>
    <div class="sumrow"><span>Paid</span><strong>${money(r.paid_cents)}</strong></div>
    <div class="sumrow"><span>Balance</span><strong>${money(r.total_cents - r.paid_cents)}</strong></div>
  </div>
</div>
<h2 style="font-family:Georgia,serif;font-weight:400;color:#0b1d35">Travelers</h2>
<div class="tbl-box" style="margin-bottom:20px"><table class="tbl"><thead><tr><th>#</th><th>Name</th><th>Email</th><th>Phone</th></tr></thead><tbody>
${travelers.map((t) => html`<tr><td>${t.position}</td><td>${t.first_name} ${t.last_name}</td><td>${t.email || '—'}</td><td>${t.phone || '—'}</td></tr>`)}</tbody></table></div>
<h2 style="font-family:Georgia,serif;font-weight:400;color:#0b1d35">Payments</h2>
<div class="tbl-box" style="margin-bottom:20px"><table class="tbl"><thead><tr><th>Kind</th><th class="num">Amount</th><th class="num">Refunded</th><th>Status</th><th>Stripe</th><th>Paid at</th></tr></thead><tbody>
${payments.length ? payments.map((p) => html`<tr><td>${p.kind}</td><td class="num">${money(p.amount_cents)}</td><td class="num">${money(p.refunded_cents)}</td><td>${st(p.status)}</td><td style="font-size:12px">${p.stripe_payment_intent || p.stripe_session_id}</td><td>${p.paid_at || '—'}</td></tr>`) : html`<tr><td colspan="6" class="muted">No payments.</td></tr>`}</tbody></table></div>
${r.status !== 'cancelled' ? html`<form method="post" action="/admin/reservations/${r.code}/cancel" onsubmit="return confirm('Cancel reservation ${r.code}? Refunds are made separately in Stripe.')" style="margin-bottom:24px">
<button class="btn btn-outline" type="submit">Mark as cancelled</button> <span class="muted">Refunds are issued in your Stripe dashboard; they are recorded here automatically.</span></form>` : ''}
<h2 style="font-family:Georgia,serif;font-weight:400;color:#0b1d35">History</h2>
<div class="tbl-box"><table class="tbl"><tbody>${audit.map((a) => html`<tr><td style="white-space:nowrap">${a.created_at.replace('T', ' ').slice(0, 19)}</td><td>${a.actor}</td><td>${a.action}</td><td class="muted">${a.detail || ''}</td></tr>`)}</tbody></table></div>`, flash);
}

export function tripsAdmin(trips: (Trip & { pkgs: number })[], flash?: string): Response {
  return shell('Trips', html`<div style="display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap"><h1>Trips</h1><a class="btn btn-gold" href="/admin/trips/new">Add a trip</a></div>
<div class="tbl-box"><table class="tbl"><thead><tr><th>Trip</th><th>Dates</th><th>Status</th><th class="num">Packages</th><th></th></tr></thead><tbody>
${trips.map((t) => html`<tr><td><strong>${t.title}</strong><br><span class="muted">/trips/${t.slug}/</span></td><td>${dateRange(t.start_date, t.end_date) || '—'}</td><td>${st(t.status)}</td><td class="num">${t.pkgs}</td>
<td><a href="/admin/trips/${t.id}" style="color:#8a6420;font-weight:700">Edit</a> · <a href="/trips/${t.slug}/" target="_blank" style="color:#8a6420">View</a></td></tr>`)}</tbody></table></div>`, flash);
}

export function tripForm(t: Partial<Trip> | null, pkgs: Package[], error?: string, flash?: string): Response {
  const v = (k: keyof Trip) => (t?.[k] ?? '') as string;
  const itin = json<{ day: string; title: string; body?: string }[]>(t?.itinerary ?? null, []).map((d) => [d.day, d.title, d.body || ''].join(' | ')).join('\n');
  const lines = (k: keyof Trip) => json<string[]>((t?.[k] as string) ?? null, []).join('\n');
  const dollars = (c: number) => (c / 100).toFixed(2);
  const action = t?.id ? `/admin/trips/${t.id}` : '/admin/trips/new';
  return shell(t?.id ? `Edit ${v('title')}` : 'New trip', html`
<p><a href="/admin/trips" style="color:#8a6420">← Trips</a></p>
<h1>${t?.id ? v('title') : 'New trip'}</h1>
${error ? html`<div class="alert err" style="margin-bottom:16px">${error}</div>` : ''}
<form method="post" action="${action}" class="card" style="display:flex;flex-direction:column;gap:14px;margin-bottom:24px">
  <div class="row2"><label class="f">Title<input name="title" required maxlength="120" value="${v('title')}"></label>
  <label class="f">Web address (slug)<input name="slug" required pattern="[a-z0-9-]+" maxlength="80" value="${v('slug')}" placeholder="spring-canton-fair-2027"></label></div>
  <div class="row3"><label class="f">Season label<input name="season" maxlength="40" value="${v('season')}" placeholder="Spring 2027"></label>
  <label class="f">Start date<input type="date" name="start_date" value="${v('start_date')}"></label>
  <label class="f">End date<input type="date" name="end_date" value="${v('end_date')}"></label></div>
  <div class="row3"><label class="f">Location<input name="location" maxlength="80" value="${v('location')}"></label>
  <label class="f">Image file name<input name="image" maxlength="120" value="${v('image')}" placeholder="Canton-Fair-Entrance-in-Motion.png"></label>
  <label class="f">Status<select name="status">${(['draft', 'published', 'closed'] as const).map((s) => html`<option value="${s}" ${v('status') === s ? raw('selected') : ''}>${s}</option>`)}</select></label></div>
  <div class="row2"><label class="f">Card summary (1–2 sentences)<textarea name="summary" rows="2" maxlength="300">${v('summary')}</textarea></label>
  <label class="f">Tags<input name="tags" maxlength="120" value="${v('tags')}" placeholder="Trade fair • Sourcing • Networking"></label></div>
  <label class="f">Overview<textarea name="overview" rows="5">${v('overview')}</textarea></label>
  <label class="f">Itinerary — one day per line: Day | Title | Description<textarea name="itinerary" rows="6" placeholder="Day 1 | Arrive in Guangzhou | Airport pickup and welcome dinner">${itin}</textarea></label>
  <div class="row2"><label class="f">Included — one per line<textarea name="included" rows="6">${lines('included')}</textarea></label>
  <label class="f">Not included — one per line<textarea name="excluded" rows="6">${lines('excluded')}</textarea></label></div>
  <div class="row2"><label class="f">Hotel<textarea name="hotel" rows="3">${v('hotel')}</textarea></label>
  <label class="f">Transportation<textarea name="transportation" rows="3">${v('transportation')}</textarea></label></div>
  <label class="f">Trip policies (optional)<textarea name="policies" rows="3">${v('policies')}</textarea></label>
  <label class="f" style="max-width:160px">Sort order<input type="number" name="sort" value="${String(t?.sort ?? 0)}"></label>
  <div><button class="btn btn-navy" type="submit">Save trip</button></div>
</form>
${t?.id ? html`
<h2 style="font-family:Georgia,serif;font-weight:400;color:#0b1d35">Packages and prices</h2>
<p class="muted">Prices are per traveler. Tax (set for the whole site) is added at checkout. Changing a price never changes bookings already made.</p>
${[...pkgs, null].map((p) => html`
<form method="post" action="/admin/trips/${t.id}/packages${p ? '/' + p.id : ''}" class="card" style="margin-bottom:12px;display:flex;flex-direction:column;gap:12px">
  <strong style="color:#0b1d35">${p ? p.name : 'Add a package'}</strong>
  <div class="row3"><label class="f">Name<input name="name" required maxlength="80" value="${p?.name || ''}" placeholder="Standard (shared room)"></label>
  <label class="f">Price ($)<input name="price" required inputmode="decimal" value="${p ? dollars(p.price_cents) : ''}"></label>
  <label class="f">Discount ($)<input name="discount" inputmode="decimal" value="${p ? dollars(p.discount_cents) : '0'}"></label></div>
  <div class="row3"><label class="f">Services ($)<input name="services" inputmode="decimal" value="${p ? dollars(p.services_cents) : '0'}"></label>
  <label class="f">Deposit %<input type="number" name="deposit_pct" min="1" max="100" value="${String(p?.deposit_pct ?? 25)}"></label>
  <label class="f">Seats (blank = unlimited)<input type="number" name="capacity" min="0" value="${p?.capacity == null ? '' : String(p.capacity)}"></label></div>
  <label class="f">Description (optional)<input name="description" maxlength="200" value="${p?.description || ''}"></label>
  <div style="display:flex;gap:16px;align-items:center;flex-wrap:wrap"><label class="check"><input type="checkbox" name="active" value="1" ${!p || p.active ? raw('checked') : ''}> Bookable</label>
  <button class="btn btn-navy" type="submit">${p ? 'Save package' : 'Add package'}</button></div>
</form>`)}` : ''}`, flash);
}
