import { html, raw, Raw } from './html';
import { page, ICON, dateRange, fmtDate } from './layout';
import { money, AIRPORTS } from '../pricing';
import { json } from '../db';
import { DOC_TYPES, DOC_STATUS, VISA_STATUS, FLIGHT_STATUS } from '../docs';
import { MIN_INSTALLMENT_CENTS as MIN_PAY, type FinanceState } from '../finance';
import type { Reservation, Trip, Traveler } from '../db';
import type { TransferOption } from '../transfer';
import type { Plan } from '../autopay';

const portalPage = (title: string, body: Raw, signedIn = true) => {
  const r = page({ title: `${title} — Traveler Portal`, noindex: true }, html`
<section class="page-hero"><div class="shade"><div class="wrap" style="padding-top:44px;padding-bottom:44px;display:flex;justify-content:space-between;align-items:flex-end;gap:16px;flex-wrap:wrap">
  <div><div class="eyebrow">Traveler Portal</div><h1 class="serif" style="margin:10px 0 0;font-size:40px">${title}</h1></div>
  ${signedIn ? html`<div style="display:flex;gap:10px;flex-wrap:wrap"><a class="btn btn-ghost" href="/portal/">My trips</a><form method="post" action="/portal/logout" style="margin:0"><button class="btn btn-ghost" type="submit">Sign out</button></form></div>` : ''}
</div></div></section>
<section class="form-page"><div class="wrap">${body}</div></section>`);
  r.headers.set('Cache-Control', 'no-store');
  return r;
};

const flashBox = (flash?: { ok?: string; err?: string }) =>
  flash?.err ? html`<div class="alert err" role="alert" style="margin-bottom:18px">${flash.err}</div>` : flash?.ok ? html`<div class="alert ok" role="status" style="margin-bottom:18px">${flash.ok}</div>` : '';

export function loginPage(o: { error?: string; sent?: boolean; email?: string; code?: string; next?: string } = {}): Response {
  return portalPage('Sign in', html`
<div class="form-grid">
  <div class="main" style="max-width:720px">
    ${o.error ? html`<div class="alert err" role="alert">${o.error}</div>` : ''}
    ${o.sent ? html`<div class="alert ok" role="status">If that email has a booking with us, a sign-in link is on its way. It expires in 30 minutes.</div>` : ''}
    <form method="post" action="/portal/login" class="card" style="display:flex;flex-direction:column;gap:14px">
      <h2>Sign in with your reservation code</h2>
      <p class="muted" style="margin:0">Your code starts with GTT- and is in your booking confirmation.</p>
      <input type="hidden" name="next" value="${o.next || ''}">
      <div class="row2">
        <label class="f">Email used for the booking<input type="email" name="email" required autocomplete="email" value="${o.email || ''}"></label>
        <label class="f">Reservation code<input name="code" required placeholder="GTT-ABC123" autocomplete="off" style="text-transform:uppercase" value="${o.code || ''}"></label>
      </div>
      <div><button class="btn btn-navy" type="submit">Sign in</button></div>
    </form>
    <form method="post" action="/portal/link" class="card" style="display:flex;flex-direction:column;gap:14px">
      <h2>Or get a sign-in link by email</h2>
      <label class="f" style="max-width:420px">Email<input type="email" name="email" required autocomplete="email" value="${o.email || ''}"></label>
      <div><button class="btn btn-outline" type="submit">Email me a link</button></div>
    </form>
    <p class="muted">No booking yet? <a href="/trips/" style="color:#8a6420">See our trips</a>. Need help? <a href="https://wa.me/19414679063" style="color:#8a6420">WhatsApp us</a>.</p>
  </div>
</div>`, false);
}

const stLabel: Record<string, string> = { pending_payment: 'Awaiting payment', deposit_paid: 'Seat reserved', paid_in_full: 'Paid in full', cancelled: 'Cancelled', expired: 'Not completed' };

export function homePage(email: string, list: { r: Reservation; trip: Trip; f: FinanceState; todo: number }[]): Response {
  return portalPage('My trips', html`
<p class="muted" style="margin-top:0">Signed in as <strong>${email}</strong></p>
${list.length ? html`<div style="display:flex;flex-direction:column;gap:16px">${list.map(({ r, trip, f, todo }) => html`
<a class="card" href="/portal/r/${r.code}" style="display:flex;justify-content:space-between;gap:18px;flex-wrap:wrap;align-items:center">
  <div>
    <div class="eyebrow">${r.code} · ${stLabel[r.status] || r.status}</div>
    <h2 style="margin:6px 0 4px">${trip.title}</h2>
    <div class="muted">${trip.start_date ? dateRange(trip.start_date, trip.end_date) : 'Dates to be announced'} · ${r.travelers_count} traveler${r.travelers_count === 1 ? '' : 's'}</div>
  </div>
  <div style="text-align:right">
    ${r.status === 'cancelled' || r.status === 'expired' ? '' : f.balance_cents > 0 ? html`<div class="muted">Balance</div><div style="font-size:22px;font-weight:700;color:#0b1d35">${money(f.balance_cents)}</div>` : html`<div style="font-weight:700;color:#185c34">Paid in full</div>`}
    ${todo ? html`<div class="badge" style="margin-top:6px">${todo} thing${todo === 1 ? '' : 's'} to do</div>` : ''}
  </div>
</a>`)}</div>` : html`<div class="card"><p>We couldn't find a booking for this email yet.</p><a class="btn btn-gold" href="/trips/">See our trips</a></div>`}`);
}

export interface PortalReservation {
  r: Reservation; trip: Trip; pkgName: string; f: FinanceState; travelers: (Traveler & { docs: any[] })[];
  payments: any[]; refunds: any[]; canPayOnline: boolean; flash?: { ok?: string; err?: string };
  canTransfer?: string | null; // last day a trip change is allowed (YYYY-MM-DD), or null
  autopay?: AutopayView | null;
}

export interface AutopayView {
  plan: Plan | null; limits: { first: string; day: number; max: number } | null; balance: number; nextAmount: number; left: number; available: boolean;
}

const countSelect = (name: string, max: number, selected: number, balance: number) => html`<select name="${name}" class="ap-count" data-balance="${balance}" style="font:inherit;padding:10px;border:1px solid #cfc6b4;border-radius:8px">
  ${Array.from({ length: max }, (_, i) => i + 1).map((n) => html`<option value="${n}" ${n === selected ? raw('selected') : ''}>${n} payment${n === 1 ? '' : 's'} of about ${money(Math.round(balance / n))}</option>`)}</select>`;

function autopayBox(code: string, a?: AutopayView | null): Raw | '' {
  if (!a || !a.available) return '';
  const p = a.plan;
  const box = (inner: Raw) => html`<div style="border-top:1px solid #ece6da;margin-top:18px;padding-top:16px"><div class="eyebrow">Automatic payments</div>${inner}</div>`;
  if (p && p.status === 'active') {
    return box(html`
      <p style="margin:8px 0 4px"><strong style="color:#0b1d35">On</strong> · ${p.card_label || 'Saved card'}</p>
      ${p.last_error ? html`<div class="alert err" style="margin:8px 0">Last try didn't go through: ${p.last_error}. We'll try again on ${p.next_date ? fmtDate(p.next_date) : 'soon'}.</div>` : ''}
      ${a.balance > 0 && p.next_date ? html`<p class="muted" style="margin:0">Next: <strong>${money(a.nextAmount)}</strong> on ${fmtDate(p.next_date)} · ${a.left} payment${a.left === 1 ? '' : 's'} left</p>` : ''}
      ${a.limits ? html`<form method="post" action="/portal/r/${code}/autopay/count" style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin-top:10px">${countSelect('count', a.limits.max, Math.min(a.left, a.limits.max), a.balance)}<button class="btn btn-outline mini" type="submit">Change</button></form>` : ''}
      <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:10px">
        <form method="post" action="/portal/r/${code}/autopay" style="margin:0"><button class="btn btn-outline mini" type="submit">Change card</button></form>
        <form method="post" action="/portal/r/${code}/autopay/off" style="margin:0" onsubmit="return confirm('Turn off automatic payments?')"><button class="btn btn-outline mini" type="submit">Turn off</button></form>
      </div>`);
  }
  if (a.balance <= 0) return '';
  if (!a.limits) return box(html`<p class="muted" style="margin:8px 0 0">Less than a month is left before your balance is due, so please pay it here directly.</p>`);
  return box(html`
    ${p && p.status === 'failed' ? html`<div class="alert err" style="margin:8px 0">Automatic payments are paused after 3 failed tries${p.last_error ? `: ${p.last_error}` : ''}. Save a card to turn them back on.</div>` : ''}
    <p class="muted" style="margin:8px 0 10px">Choose how many monthly payments you'd like and save a card. We charge it on the same day each month, starting ${fmtDate(a.limits.first)}. Paying extra here lowers the remaining payments.</p>
    <form method="post" action="/portal/r/${code}/autopay" style="display:flex;flex-direction:column;gap:10px">
      ${countSelect('count', a.limits.max, Math.min(a.limits.max, p ? Math.max(1, p.payments_planned - p.payments_made) : a.limits.max), a.balance)}
      <button class="btn btn-navy" type="submit">Save a card and turn on</button>
      <span class="muted" style="font-size:13px">Your card is saved securely by Stripe. You can change it or turn this off anytime.</span>
    </form>`);
}

export function reservationPage(p: PortalReservation): Response {
  const { r, trip, f } = p;
  const closed = r.status === 'cancelled' || r.status === 'expired';
  const pct = f.amount_due_cents ? Math.min(100, Math.round((r.paid_cents / f.amount_due_cents) * 100)) : 0;
  const todos: Raw[] = [];
  if (!closed && r.status === 'pending_payment') todos.push(html`Complete your deposit to reserve your seat.`);
  for (const t of p.travelers) for (const d of t.docs) if (d.status === 'requested' || d.status === 'rejected') todos.push(html`Upload <strong>${DOC_TYPES[d.doc_type]?.label || d.doc_type}</strong> for ${t.first_name} ${t.last_name}.`);
  for (const t of p.travelers) if (!t.emergency_name && !closed) todos.push(html`Add an emergency contact for ${t.first_name} ${t.last_name}.`);
  if (!closed && f.balance_cents > 0 && f.balance_due_date) todos.push(html`Pay your balance of ${money(f.balance_cents)} by ${fmtDate(f.balance_due_date)}.`);

  const payForm = !closed && f.balance_cents > 0 && r.status !== 'pending_payment' ? (p.canPayOnline ? html`
    <form method="post" action="/portal/r/${r.code}/pay" style="display:flex;flex-direction:column;gap:10px;margin-top:16px">
      <label class="choice"><input type="radio" name="mode" value="full" checked> <span><strong>Pay the full balance</strong> — ${money(f.balance_cents)}</span></label>
      ${f.last_installment ? html`<p class="muted" style="margin:0">This is your last available installment, so it pays the full balance.</p>` : f.balance_cents <= MIN_PAY ? html`<p class="muted" style="margin:0">Balances of $50 or less must be paid in full.</p>` : html`
      <label class="choice"><input type="radio" name="mode" value="custom"> <span style="flex:1"><strong>Pay another amount</strong>
        <span style="display:flex;gap:8px;align-items:center;margin-top:8px">$<input name="amount" inputmode="decimal" placeholder="${(f.min_payment_cents / 100).toFixed(0)}" style="font:inherit;padding:10px;border:1px solid #cfc6b4;border-radius:8px;width:160px" aria-label="Amount in dollars"></span>
        <span class="muted">Minimum $50. A balance of $50 or less must be paid in full. ${f.installments_left} installment${f.installments_left === 1 ? '' : 's'} left.</span></span></label>`}
      <div><button class="btn btn-gold" type="submit">Continue to secure payment ${ICON.arrow}</button></div>
    </form>` : html`<div class="alert info" style="margin-top:14px">To make a payment, contact us at <a href="mailto:business@globaltradetravel.com" style="color:#6b4c14">business@globaltradetravel.com</a> or <a href="https://wa.me/19414679063" style="color:#6b4c14">WhatsApp</a>.</div>`) : '';

  const travelerCard = (t: Traveler & { docs: any[] }) => {
    const locked = t.flight_status === 'booked';
    return html`
<div class="card" id="t${t.id}">
  <h2 style="font-size:22px">${t.first_name} ${t.last_name}${t.position === 1 ? html` <span class="muted" style="font-size:14px">(lead traveler)</span>` : ''}</h2>
  <div class="two" style="margin-bottom:8px">
    <div><div class="eyebrow">Visa</div><p style="margin:4px 0 0;font-weight:600;color:#0b1d35">${VISA_STATUS[t.visa_status] || t.visa_status}</p>${t.addon_visa ? html`<p class="muted" style="margin:4px 0 0">Visa Services included — our team handles your application.</p>` : ''}</div>
    <div><div class="eyebrow">Flight</div><p style="margin:4px 0 0;font-weight:600;color:#0b1d35">${FLIGHT_STATUS[t.flight_status] || t.flight_status}</p>${t.flight_details ? html`<p class="muted" style="white-space:pre-line;margin:4px 0 0">${t.flight_details}</p>` : ''}${t.addon_flight && !t.flight_details ? html`<p class="muted" style="margin:4px 0 0">Flight included. Your preferred airports: ${json<string[]>(t.airports, []).map((c, i) => `${i + 1}. ${AIRPORTS[c] || c}`).join(', ')}</p>` : ''}</div>
  </div>
  <h3 style="margin:18px 0 8px;color:#0b1d35;font-size:17px">Travel documents</h3>
  ${t.docs.length ? html`<div style="display:flex;flex-direction:column;gap:10px">${t.docs.map((d) => html`
    <div style="border:1px solid #ece6da;border-radius:12px;padding:14px 16px">
      <div style="display:flex;justify-content:space-between;gap:10px;flex-wrap:wrap;align-items:center">
        <strong style="color:#0b1d35">${DOC_TYPES[d.doc_type]?.label || d.doc_type}</strong>
        <span class="st ${d.status === 'approved' ? 'paid_in_full' : d.status === 'uploaded' ? 'deposit_paid' : d.status === 'rejected' ? 'cancelled' : 'pending_payment'}">${DOC_STATUS[d.status]}</span>
      </div>
      ${d.status === 'rejected' && d.note ? html`<div class="alert info" style="margin-top:10px">${d.note}</div>` : ''}
      ${d.file_name ? html`<p class="muted" style="margin:6px 0 0">${d.file_name} · <a href="/portal/r/${r.code}/docs/${d.id}" style="color:#8a6420">View</a></p>` : ''}
      ${!closed && (d.status === 'requested' || d.status === 'rejected') ? html`
      <p class="muted" style="margin:6px 0 10px">${DOC_TYPES[d.doc_type]?.help || ''}</p>
      <form method="post" action="/portal/r/${r.code}/docs/${d.id}" enctype="multipart/form-data" style="display:flex;gap:10px;flex-wrap:wrap;align-items:center">
        <input type="file" name="file" required accept=".pdf,.jpg,.jpeg,.png,.webp,.heic,.heif,application/pdf,image/*" aria-label="Choose file for ${DOC_TYPES[d.doc_type]?.label || d.doc_type}">
        <button class="btn btn-navy" type="submit" style="padding:10px 18px">Upload</button>
        <span class="muted">PDF or photo, up to 10 MB</span>
      </form>` : ''}
    </div>`)}</div>` : html`<p class="muted">No documents needed yet. We'll email you when we need something.</p>`}
  <h3 style="margin:20px 0 8px;color:#0b1d35;font-size:17px">Emergency contact</h3>
  ${locked ? html`<p class="muted">${t.emergency_name ? html`${t.emergency_name} · ${t.emergency_phone || ''}${t.emergency_relation ? html` · ${t.emergency_relation}` : ''}` : 'Not provided'}<br>Locked because the flight is booked. To change it, contact us.</p>`
    : closed ? html`<p class="muted">${t.emergency_name || 'Not provided'}</p>` : html`
  <form method="post" action="/portal/r/${r.code}/travelers/${t.id}/emergency" class="row3" style="align-items:end">
    <label class="f">Name<input name="name" required maxlength="80" value="${t.emergency_name || ''}"></label>
    <label class="f">Phone<input type="tel" name="phone" required maxlength="40" value="${t.emergency_phone || ''}"></label>
    <label class="f">Relationship<input name="relation" maxlength="40" value="${t.emergency_relation || ''}"></label>
    <div><button class="btn btn-outline" type="submit">Save contact</button></div>
  </form>`}
</div>`;
  };

  return portalPage(trip.title, html`
${flashBox(p.flash)}
<div class="form-grid portal-grid">
  <div class="main">
    ${todos.length && !closed ? html`<div class="card" style="border-left:4px solid #d6ad60"><h2 style="font-size:22px">Your next steps</h2><ul class="checks">${todos.map((t) => html`<li>${ICON.check}<span>${t}</span></li>`)}</ul></div>`
      : !closed ? html`<div class="alert ok">You're all set for now. We'll email you if we need anything.</div>` : ''}
    ${closed ? html`<div class="alert info">This reservation is ${r.status === 'cancelled' ? 'cancelled' : 'not completed'}. Questions? Email <a href="mailto:business@globaltradetravel.com" style="color:#6b4c14">business@globaltradetravel.com</a>.</div>` : ''}
    ${p.travelers.map(travelerCard)}
    <div class="card">
      <h2 style="font-size:22px">Payment history</h2>
      ${p.payments.length ? html`<div class="tbl-box"><table class="tbl"><thead><tr><th>Date</th><th>Payment</th><th class="num">Amount</th><th></th></tr></thead><tbody>
        ${p.payments.map((x) => html`<tr><td>${fmtDate((x.paid_at || x.created_at).slice(0, 10))}</td><td>${x.kind === 'initial' ? (r.pay_option === 'full' ? 'Payment in full' : 'Deposit') : x.kind === 'installment' ? 'Installment' : 'Payment'}${x.refunded_cents ? html` <span class="muted">(refunded ${money(x.refunded_cents)})</span>` : ''}</td><td class="num">${money(x.amount_cents)}</td><td><a href="/portal/r/${r.code}/receipt/${x.id}" style="color:#8a6420">Receipt</a></td></tr>`)}
        ${p.refunds.filter((x) => x.method === 'manual').map((x) => html`<tr><td>${fmtDate(x.created_at.slice(0, 10))}</td><td>Refund</td><td class="num">−${money(x.amount_cents)}</td><td></td></tr>`)}
      </tbody></table></div>` : html`<p class="muted">No payments yet.</p>`}
      <p class="muted" style="margin-top:14px">Payments are non-refundable. ${p.canTransfer ? html`You can move this booking to a different trip until ${fmtDate(p.canTransfer)}.` : ''} Questions? Email <a href="mailto:business@globaltradetravel.com?subject=${encodeURIComponent('Reservation ' + r.code)}" style="color:#8a6420">business@globaltradetravel.com</a>. See the <a href="/cancellation-policy/" style="color:#8a6420">Cancellation &amp; Transfer Policy</a>.</p>
    </div>
  </div>
  <aside class="card aside">
    <div class="eyebrow">${r.code}</div>
    <h2 style="font-size:22px;margin-top:6px">${stLabel[r.status] || r.status}</h2>
    <div class="sumrow"><span>Dates</span><span>${trip.start_date ? dateRange(trip.start_date, trip.end_date) : 'To be announced'}</span></div>
    <div class="sumrow"><span>Package</span><span>${p.pkgName}</span></div>
    <div class="sumrow"><span>Travelers</span><span>${r.travelers_count}</span></div>
    ${r.visa_count ? html`<div class="sumrow"><span>Visa Services × ${r.visa_count}</span><span>${money(r.visa_unit_cents * r.visa_count)}</span></div>` : ''}
    ${r.flight_count ? html`<div class="sumrow"><span>Flights × ${r.flight_count}</span><span>${money(r.flight_unit_cents * r.flight_count)}</span></div>` : ''}
    ${r.service_fee_cents ? html`<div class="sumrow"><span>Booking &amp; Payment Service Fee</span><span>${money(r.service_fee_cents)}</span></div>` : ''}
    <div class="sumrow total"><span>Trip total</span><span>${money(r.total_cents)}</span></div>
    ${f.finance_charge_cents ? html`<div class="sumrow"><span>Interest (7% a year)</span><span>${money(f.finance_charge_cents)}</span></div>` : ''}
    <div class="sumrow"><span>Paid</span><span>${money(r.paid_cents)}</span></div>
    ${!closed ? html`<div style="height:10px;background:#ece6da;border-radius:999px;overflow:hidden;margin:8px 0" role="progressbar" aria-valuenow="${pct}" aria-valuemin="0" aria-valuemax="100" aria-label="Paid ${pct}%"><div style="height:100%;width:${pct}%;background:#d6ad60"></div></div>
    <div class="due"><div class="sumrow"><span>Balance</span><strong>${money(f.balance_cents)}</strong></div>
      ${f.balance_cents > 0 && f.balance_due_date ? html`<div class="sumrow"><span>Due by</span><span>${fmtDate(f.balance_due_date)}</span></div>` : ''}
      ${f.balance_cents > 0 && f.in_interest_free && f.interest_free_until ? html`<div class="sumrow"><span>Interest-free until</span><span>${fmtDate(f.interest_free_until)}</span></div>` : ''}
    </div>
    ${f.overdue ? html`<div class="alert err">Your balance is past due. Please pay or contact us.</div>` : ''}
    ${f.balance_cents > 0 && f.in_interest_free && f.interest_free_until ? html`<p class="muted" style="margin:0">Pay off the balance by ${fmtDate(f.interest_free_until)} to pay no interest. After that, interest of 7% a year is added monthly on the amount still owed.</p>` : ''}
    ${f.balance_cents > 0 && !f.in_interest_free && f.next_interest_date ? html`<p class="muted" style="margin:0">Interest of 7% a year is added monthly on the amount still owed. Next: ${fmtDate(f.next_interest_date)} (about ${money(f.next_interest_cents)}).</p>` : ''}
    ${p.canTransfer ? html`<p style="margin:14px 0 0"><a class="btn btn-outline" style="width:100%" href="/portal/r/${r.code}/transfer">Change to a different trip</a></p><p class="muted" style="margin:6px 0 0;font-size:14px">Available until ${fmtDate(p.canTransfer)}.</p>` : ''}
    ${payForm}
    ${autopayBox(r.code, p.autopay)}` : ''}
  </aside>
</div>`);
}

export function receiptPage(r: Reservation, trip: Trip, pay: any): Response {
  const res = page({ title: `Receipt ${r.code} — Global Trade Travel`, noindex: true }, html`
<section class="detail"><div class="wrap" style="max-width:760px">
  <p class="no-print"><a href="/portal/r/${r.code}" style="color:#8a6420">← Back to my trip</a> · <a href="#" onclick="window.print();return false" style="color:#8a6420">Print</a></p>
  <div class="card">
    <div style="display:flex;justify-content:space-between;gap:16px;flex-wrap:wrap"><div><div class="serif" style="font-size:24px;color:#0b1d35">Global Trade Travel</div><div class="muted">business@globaltradetravel.com · +1 941-467-9063</div></div>
    <div style="text-align:right"><div class="eyebrow">Receipt</div><div style="font-weight:700">#${String(pay.id).padStart(6, '0')}</div><div class="muted">${fmtDate((pay.paid_at || pay.created_at).slice(0, 10))}</div></div></div>
    <hr style="border:0;border-top:1px solid #ece6da;margin:20px 0">
    <div class="sumrow"><span>Received from</span><span>${r.lead_name}</span></div>
    <div class="sumrow"><span>Reservation</span><span>${r.code}</span></div>
    <div class="sumrow"><span>Trip</span><span>${trip.title}${trip.start_date ? ' · ' + dateRange(trip.start_date, trip.end_date) : ''}</span></div>
    <div class="sumrow"><span>Payment</span><span>${pay.kind === 'initial' ? (r.pay_option === 'full' ? 'Payment in full' : 'Deposit') : pay.kind === 'installment' ? 'Installment' : 'Payment'}${pay.method && pay.method !== 'stripe' ? ` (${pay.method})` : ' (card)'}</span></div>
    <div class="sumrow total"><span>Amount paid</span><span>${money(pay.amount_cents)}</span></div>
    ${pay.refunded_cents ? html`<div class="sumrow"><span>Refunded</span><span>−${money(pay.refunded_cents)}</span></div>` : ''}
    <div class="sumrow"><span>Paid to date on this reservation</span><span>${money(r.paid_cents)}</span></div>
    <div class="sumrow"><span>Remaining balance</span><span>${money(Math.max(0, r.total_cents + r.finance_charge_cents - r.paid_cents - (r.refunded_cents || 0)))}</span></div>
  </div>
</div></section>
<style>@media print{.gtt-hdr,.footer,.no-print{display:none!important}.detail{background:#fff}}</style>`);
  res.headers.set('Cache-Control', 'no-store');
  return res;
}

export function transferPage(r: Reservation, trip: Trip, deadline: string, options: TransferOption[], cutoffDays: number, error?: string): Response {
  const received = r.paid_cents + (r.refunded_cents || 0);
  return portalPage('Change to a different trip', html`
<p style="margin:0 0 14px"><a href="/portal/r/${r.code}" style="color:#8a6420">← Back to my trip</a></p>
${error ? html`<div class="alert err" role="alert" style="margin-bottom:18px">${error}</div>` : ''}
<div class="card" style="margin-bottom:18px">
  <h2 style="font-size:22px">Your current trip</h2>
  <div class="sumrow"><span>Trip</span><strong>${trip.title}</strong></div>
  <div class="sumrow"><span>Dates</span><span>${trip.start_date ? dateRange(trip.start_date, trip.end_date) : 'To be announced'}</span></div>
  <div class="sumrow"><span>Travelers</span><span>${r.travelers_count}</span></div>
  <div class="sumrow"><span>Current total</span><span>${money(r.total_cents)}</span></div>
  <div class="sumrow"><span>Paid so far</span><span>${money(r.paid_cents)}</span></div>
  <p class="muted" style="margin:12px 0 0">You can move your booking to another trip until <strong>${fmtDate(deadline)}</strong> (${cutoffDays} days before your trip starts). Your travelers, documents, add-ons and payments move with you.
  If the new trip costs more, you pay the difference. If it costs less, there is no refund of money already paid.</p>
</div>
${options.length ? html`
<form method="post" action="/portal/r/${r.code}/transfer" class="card" style="display:flex;flex-direction:column;gap:12px">
  <h2 style="font-size:22px">Choose your new trip</h2>
  ${options.map((o, i) => {
    const newBalance = Math.max(0, o.newTotal + r.finance_charge_cents - received);
    return html`<label class="choice"><input type="radio" name="package_id" value="${o.pkg.id}" ${i === 0 ? raw('checked') : ''} required>
      <span style="flex:1"><strong style="color:#0b1d35">${o.trip.title}</strong><br>
        <span class="muted">${o.trip.start_date ? dateRange(o.trip.start_date, o.trip.end_date) : 'Dates to be announced'} · ${o.pkg.name}${o.left !== null && o.left <= 5 ? ` · ${o.left} seat${o.left === 1 ? '' : 's'} left` : ''}</span><br>
        <span class="muted">New total ${money(o.newTotal)} · ${o.difference > 0 ? `${money(o.difference)} more` : o.difference < 0 ? `${money(-o.difference)} less` : 'same price'} · balance after change ${money(newBalance)}</span>
        ${o.keptForNoRefund ? html`<br><span class="muted" style="color:#8a1f11">This trip costs ${money(o.quote.total_cents)}, less than you've already paid. No refund is given; your total stays at ${money(o.newTotal)}.</span>` : ''}
      </span></label>`;
  })}
  <label class="check"><input type="checkbox" name="agree" value="1" required> <span>I understand that payments are non-refundable and that this changes the trip for everyone on this booking.</span></label>
  <div><button class="btn btn-gold" type="submit">Move my booking ${ICON.arrow}</button></div>
</form>` : html`<div class="card"><p>There are no other trips open for booking with ${r.travelers_count} seat${r.travelers_count === 1 ? '' : 's'} right now. Please contact us at <a href="mailto:business@globaltradetravel.com" style="color:#8a6420">business@globaltradetravel.com</a>.</p></div>`}`);
}
