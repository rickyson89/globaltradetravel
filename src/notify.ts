// All traveler/staff emails. Every traveler email has a button back to the Traveler Portal.
import { sendMail, emailFrame, type MailEnv } from './email';
import { escape } from './views/html';
import { money } from './pricing';
import { DOC_TYPES, VISA_STATUS, FLIGHT_STATUS } from './docs';
import type { Reservation } from './db';

const rows = (pairs: [string, string][]) =>
  `<table role="presentation" width="100%" style="border-collapse:collapse;margin:14px 0">${pairs.map(([k, v]) => `<tr><td style="padding:6px 0;color:#5a6475">${escape(k)}</td><td style="padding:6px 0;text-align:right;font-weight:700">${escape(v)}</td></tr>`).join('')}</table>`;
const hi = (name: string) => `<p>Hi ${escape(name.split(' ')[0])},</p>`;
const portal = (origin: string, code?: string) => ({ label: 'Open your Traveler Portal', url: `${origin}/portal/${code ? 'r/' + code : ''}` });

export async function bookingConfirmed(env: MailEnv, origin: string, r: Reservation, tripTitle: string) {
  const body = `${hi(r.lead_name)}<p>Thank you for booking with Global Trade Travel. We received your payment and your seat is reserved.</p>
${rows([['Reservation', r.code], ['Trip', tripTitle], ['Travelers', String(r.travelers_count)], ['Total', money(r.total_cents)], ['Paid', money(r.paid_cents)], ['Remaining balance', money(r.total_cents - r.paid_cents)]])}
<p>Your Traveler Portal is where you pay your balance, upload travel documents when we ask for them, and follow your visa and flight status. Sign in with this email address and your reservation code <strong>${escape(r.code)}</strong>.</p>`;
  return sendMail(env, r.lead_email, `Booking confirmed — ${tripTitle} (${r.code})`, emailFrame(env, 'Your booking is confirmed', body, portal(origin, r.code)));
}

export async function paymentReceipt(env: MailEnv, origin: string, r: Reservation, tripTitle: string, amount: number) {
  const due = r.total_cents + r.finance_charge_cents;
  const body = `${hi(r.lead_name)}<p>We received your payment. Thank you!</p>
${rows([['Reservation', r.code], ['Trip', tripTitle], ['This payment', money(amount)], ['Paid so far', money(r.paid_cents)], ['Remaining balance', money(Math.max(0, due - r.paid_cents - (r.refunded_cents || 0)))]])}`;
  return sendMail(env, r.lead_email, `Payment received — ${r.code}`, emailFrame(env, 'Payment received', body, { label: 'View receipt', url: `${origin}/portal/r/${r.code}` }));
}

export async function staffNewPayment(env: MailEnv, origin: string, r: Reservation, tripTitle: string, amount: number, kind: string) {
  if (!env.STAFF_EMAIL) return false;
  const body = `<p>${escape(r.lead_name)} (${escape(r.lead_email)}) paid ${escape(money(amount))} (${escape(kind)}) for ${escape(tripTitle)}.</p>
${rows([['Reservation', r.code], ['Travelers', String(r.travelers_count)], ['Total', money(r.total_cents + r.finance_charge_cents)], ['Paid', money(r.paid_cents)]])}`;
  return sendMail(env, env.STAFF_EMAIL, `${r.environment === 'test' ? '[TEST] ' : ''}${kind === 'initial' ? 'New booking' : 'Payment'} ${r.code} — ${tripTitle}`,
    emailFrame(env, kind === 'initial' ? 'New booking' : 'Payment received', body, { label: 'Open in GTT Manager', url: `${origin}/admin/reservations/${r.code}` }), r.lead_email);
}

export async function signInLink(env: MailEnv, email: string, url: string) {
  const body = `<p>Use the button below to sign in to your Global Trade Travel Traveler Portal. The link works once and expires in 30 minutes.</p><p style="color:#5a6475;font-size:13px">If you didn't ask for this, you can ignore this email.</p>`;
  return sendMail(env, email, 'Your sign-in link — Global Trade Travel', emailFrame(env, 'Sign in to your Traveler Portal', body, { label: 'Sign in', url }));
}

export async function docsRequested(env: MailEnv, origin: string, r: Reservation, items: { traveler: string; doc_type: string }[]) {
  if (!items.length) return false;
  const list = items.map((i) => `<li style="margin:4px 0"><strong>${escape(i.traveler)}</strong>: ${escape(DOC_TYPES[i.doc_type]?.label || i.doc_type)}</li>`).join('');
  const body = `${hi(r.lead_name)}<p>To prepare your trip, please upload the following in your Traveler Portal:</p><ul style="padding-left:18px">${list}</ul><p>Photos taken with your phone are fine as long as every corner is visible and the text is readable.</p>`;
  return sendMail(env, r.lead_email, `Documents needed for your trip (${r.code})`, emailFrame(env, 'Documents needed', body, portal(origin, r.code)));
}

export async function docRejected(env: MailEnv, origin: string, r: Reservation, traveler: string, docType: string, note: string) {
  const body = `${hi(r.lead_name)}<p>We need a new copy of <strong>${escape(DOC_TYPES[docType]?.label || docType)}</strong> for <strong>${escape(traveler)}</strong>.</p>${note ? `<p style="background:#fff8e6;padding:12px 14px;border-radius:8px">${escape(note)}</p>` : ''}<p>Please upload it again in your Traveler Portal.</p>`;
  return sendMail(env, r.lead_email, `Please re-upload a document (${r.code})`, emailFrame(env, 'Please upload again', body, portal(origin, r.code)));
}

export async function travelStatusChanged(env: MailEnv, origin: string, r: Reservation, traveler: string, kind: 'visa' | 'flight', status: string) {
  const label = kind === 'visa' ? VISA_STATUS[status] : FLIGHT_STATUS[status];
  const body = `${hi(r.lead_name)}<p>${kind === 'visa' ? 'Visa' : 'Flight'} update for <strong>${escape(traveler)}</strong>: <strong>${escape(label || status)}</strong>.</p>`;
  return sendMail(env, r.lead_email, `${kind === 'visa' ? 'Visa' : 'Flight'} update — ${label} (${r.code})`, emailFrame(env, `${kind === 'visa' ? 'Visa' : 'Flight'} update`, body, portal(origin, r.code)));
}

export async function reminder(env: MailEnv, origin: string, r: Reservation, subject: string, title: string, message: string) {
  return sendMail(env, r.lead_email, `${subject} (${r.code})`, emailFrame(env, title, `${hi(r.lead_name)}<p>${escape(message)}</p>`, portal(origin, r.code)));
}

export async function tripTransferred(env: MailEnv, origin: string, r: Reservation, fromTitle: string, toTitle: string, balance: number) {
  const body = `${hi(r.lead_name)}<p>Your booking has been moved to a different trip.</p>
${rows([['Reservation', r.code], ['From', fromTitle], ['To', toTitle], ['New total', money(r.total_cents + r.finance_charge_cents)], ['Paid so far', money(r.paid_cents)], ['Remaining balance', money(balance)]])}
<p>Your travelers, documents and payments stay with your reservation. Payments are non-refundable.</p>`;
  const sent = await sendMail(env, r.lead_email, `Trip changed — ${toTitle} (${r.code})`, emailFrame(env, 'Your trip was changed', body, portal(origin, r.code)));
  if (env.STAFF_EMAIL) await sendMail(env, env.STAFF_EMAIL, `${r.environment === 'test' ? '[TEST] ' : ''}Trip transfer ${r.code}: ${fromTitle} → ${toTitle}`,
    emailFrame(env, 'Trip transfer', `<p>${escape(r.lead_name)} (${escape(r.lead_email)}) moved ${escape(r.code)} from ${escape(fromTitle)} to ${escape(toTitle)}.</p>${rows([['Travelers', String(r.travelers_count)], ['New total', money(r.total_cents + r.finance_charge_cents)], ['Remaining balance', money(balance)]])}`,
      { label: 'Open in GTT Manager', url: `${origin}/admin/reservations/${r.code}` }), r.lead_email);
  return sent;
}

export async function autopayOn(env: MailEnv, origin: string, r: Reservation, card: string, payments: number, nextDate: string, nextAmount: number) {
  const body = `${hi(r.lead_name)}<p>Automatic payments are on for your reservation. We'll charge your saved card each month until your balance is paid.</p>
${rows([['Reservation', r.code], ['Card', card], ['Payments left', String(payments)], ['Next payment', `${money(nextAmount)} on ${nextDate}`]])}
<p>Extra payments you make in your Traveler Portal lower the remaining automatic payments. You can change your card or turn automatic payments off at any time in the portal.</p>`;
  return sendMail(env, r.lead_email, `Automatic payments are on (${r.code})`, emailFrame(env, 'Automatic payments are on', body, portal(origin, r.code)));
}

export async function autopayFailed(env: MailEnv, origin: string, r: Reservation, amount: number, reason: string, retryDate: string) {
  const body = `${hi(r.lead_name)}<p>Your automatic payment of <strong>${escape(money(amount))}</strong> didn't go through.</p>
<p style="background:#fff8e6;padding:12px 14px;border-radius:8px">${escape(reason)}</p>
<p>We'll try again on <strong>${escape(retryDate)}</strong>. To avoid another failed payment, update your card in your Traveler Portal (Automatic payments → Change card) or make a payment there now.</p>`;
  return sendMail(env, r.lead_email, `Automatic payment didn't go through (${r.code})`, emailFrame(env, 'Payment didn\u2019t go through', body, portal(origin, r.code)));
}

export async function autopayStopped(env: MailEnv, origin: string, r: Reservation, amount: number, reason: string, balance: number) {
  const body = `${hi(r.lead_name)}<p>We tried your automatic payment of <strong>${escape(money(amount))}</strong> three times and it didn't go through, so automatic payments are now paused.</p>
<p style="background:#fff8e6;padding:12px 14px;border-radius:8px">${escape(reason)}</p>
<p>Your remaining balance is <strong>${escape(money(balance))}</strong>. Please update your card to turn automatic payments back on, or make a payment in your Traveler Portal.</p>`;
  const sent = await sendMail(env, r.lead_email, `Automatic payments paused (${r.code})`, emailFrame(env, 'Automatic payments paused', body, portal(origin, r.code)));
  if (env.STAFF_EMAIL) await sendMail(env, env.STAFF_EMAIL, `${r.environment === 'test' ? '[TEST] ' : ''}Autopay stopped after 3 failed tries — ${r.code}`,
    emailFrame(env, 'Automatic payments stopped', `<p>${escape(r.lead_name)} (${escape(r.lead_email)}): ${escape(money(amount))} failed 3 times (${escape(reason)}). Balance ${escape(money(balance))}. Consider reaching out.</p>`,
      { label: 'Open in GTT Manager', url: `${origin}/admin/reservations/${r.code}` }), r.lead_email);
  return sent;
}
