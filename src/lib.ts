import type { Context } from 'hono';
import { Stripe } from './stripe';
import * as db from './db';
import * as notify from './notify';

export interface Bindings {
  DB: D1Database;
  ASSETS: Fetcher;
  SITE_URL: string;
  TAX_RATE_BP?: string;
  SERVICE_FEE_BP?: string;
  LEGACY_IMAGE_BASE?: string;
  IMPORT_TOKEN?: string;
  STRIPE_SECRET_KEY?: string;
  STRIPE_WEBHOOK_SECRET?: string;
  STRIPE_API_BASE?: string;
  ADMIN_PASSWORD?: string;
  SESSION_SECRET?: string;
  RESEND_API_KEY?: string;
  RESEND_API_BASE?: string;
  MAIL_FROM?: string;
  STAFF_EMAIL?: string;
}
export type Env = { Bindings: Bindings };
export type C = Context<Env>;

/** Booking & Payment Service Fee, in basis points (300 = 3%). */
export const feeBp = (e: Bindings) => { const n = Number(e.SERVICE_FEE_BP ?? 0); return Number.isInteger(n) && n >= 0 && n <= 1000 ? n : 0; };
export const taxBp = (e: Bindings) => { const n = Number(e.TAX_RATE_BP ?? 1000); return Number.isInteger(n) && n >= 0 && n <= 5000 ? n : 1000; };
export const stripe = (e: Bindings) => (e.STRIPE_SECRET_KEY ? new Stripe(e.STRIPE_SECRET_KEY, e.STRIPE_API_BASE) : null);
// Links (Stripe return pages, emails, sitemap) follow the address the site is being used on.
export const site = (c: { req: { url: string } }) => new URL(c.req.url).origin;
export const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
export const clean = (v: unknown, max: number) => String(v ?? '').replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, max);
export const now = () => new Date().toISOString().replace(/\.\d+Z$/, 'Z');

/** Sends the right emails after a payment is confirmed (first payment = booking confirmation). */
export async function afterPaid(env: Bindings, origin: string, r: db.Reservation, pay: { kind: string; amount_cents: number }) {
  const trip = await env.DB.prepare('SELECT title FROM trips WHERE id=?').bind(r.trip_id).first<{ title: string }>();
  const title = trip?.title || 'your trip';
  if (pay.kind === 'initial') await notify.bookingConfirmed(env, origin, r, title);
  else await notify.paymentReceipt(env, origin, r, title, pay.amount_cents);
  await notify.staffNewPayment(env, origin, r, title, pay.amount_cents, pay.kind);
}

/** Creates a Stripe Checkout payment for an existing reservation (never creates a reservation). */
export async function startCheckout(c: C, r: db.Reservation, tripTitle: string, kind: 'initial' | 'installment', amount: number, returnPath: string, cancelPath: string) {
  const s = stripe(c.env)!;
  const n = await c.env.DB.prepare('SELECT COUNT(*) AS n FROM payments WHERE reservation_id=?').bind(r.id).first<{ n: number }>();
  const label = kind === 'initial' ? (r.pay_option === 'full' ? 'payment in full' : 'deposit') : 'installment';
  const session = await s.createCheckoutSession({
    amount_cents: amount,
    product: `${tripTitle} — ${label}`,
    description: `Reservation ${r.code} · ${r.travelers_count} traveler${r.travelers_count === 1 ? '' : 's'}`,
    email: r.lead_email,
    success_url: `${site(c)}${returnPath}${returnPath.includes('?') ? '&' : '?'}session_id={CHECKOUT_SESSION_ID}`,
    cancel_url: `${site(c)}${cancelPath}`,
    metadata: { reservation_code: r.code, kind, site: 'globaltradetravel' },
    idempotencyKey: `${r.code}-${kind}-${n?.n ?? 0}-${amount}`,
  });
  await c.env.DB.prepare('INSERT OR IGNORE INTO payments (reservation_id, kind, amount_cents, environment, stripe_session_id) VALUES (?,?,?,?,?)')
    .bind(r.id, kind, amount, s.environment, session.id).run();
  return session as { id: string; url: string };
}
