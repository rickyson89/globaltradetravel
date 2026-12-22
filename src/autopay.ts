// Automatic monthly payments with a saved card.
//  - The traveler picks how many monthly payments (up to 18 installments in total, the last one no later
//    than 60 days before the trip) and saves a card on a Stripe-hosted page.
//  - Each month the daily job charges: what's still owed ÷ payments left (so extra payments lower the rest;
//    every charge is at least $50 unless it clears the balance).
//  - A declined charge: email the traveler, retry in 3 days, up to 2 retries; then stop and tell staff.
import type { Bindings } from './lib';
import { stripe, afterPaid } from './lib';
import * as db from './db';
import { financeState, assessFinanceIfDue, MIN_INSTALLMENT_CENTS, type FinanceState } from './finance';
import * as notify from './notify';

export const RETRY_DAYS = 3;
export const MAX_RETRIES = 2;

export interface Plan {
  reservation_id: number; status: 'pending' | 'active' | 'off' | 'failed' | 'done'; payments_planned: number; payments_made: number;
  next_date: string | null; day_of_month: number; environment: 'test' | 'live'; customer_id: string | null; payment_method: string | null;
  card_label: string | null; setup_session: string | null; fail_count: number; last_error: string | null;
}

const iso = (d: Date) => d.toISOString().slice(0, 10);
export const todayIso = (now = Date.now()) => iso(new Date(now));

/** Same day next month (capped at 28 so every month has it). */
export function addMonths(dateIso: string, months: number, day: number): string {
  const d = new Date(dateIso + 'T00:00:00Z');
  return iso(new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + months, Math.min(day, 28))));
}
export const addDays = (dateIso: string, n: number) => iso(new Date(Date.parse(dateIso + 'T00:00:00Z') + n * 86400000));

/** When the first automatic payment would be, and the most payments that fit before the balance is due. */
export function planLimits(f: FinanceState, now = Date.now()): { first: string; day: number; max: number } | null {
  if (f.balance_cents <= 0 || !f.balance_due_date) return null;
  const today = todayIso(now);
  const day = Math.min(new Date(now).getUTCDate(), 28);
  const first = addMonths(today, 1, day);
  if (first > f.balance_due_date) return null; // less than a month left: pay in the portal instead
  let fits = 0;
  while (fits < 24 && addMonths(first, fits, day) <= f.balance_due_date) fits++;
  const byMinimum = Math.max(1, Math.floor(f.balance_cents / MIN_INSTALLMENT_CENTS));
  const max = Math.max(1, Math.min(fits, f.installments_left, byMinimum));
  return { first, day, max };
}

/** The amount of the next automatic charge. */
export function nextAmount(plan: Pick<Plan, 'payments_planned' | 'payments_made'>, f: FinanceState): number {
  const left = Math.max(1, plan.payments_planned - plan.payments_made);
  if (left <= 1 || f.last_installment || f.balance_cents <= MIN_INSTALLMENT_CENTS) return f.balance_cents;
  const even = Math.round(f.balance_cents / left);
  return Math.min(f.balance_cents, Math.max(MIN_INSTALLMENT_CENTS, even));
}

export const getPlan = (d1: D1Database, reservationId: number) =>
  d1.prepare('SELECT * FROM payment_plans WHERE reservation_id=?').bind(reservationId).first<Plan>();

async function stateOf(d1: D1Database, reservationId: number, now = Date.now()) {
  await assessFinanceIfDue(d1, reservationId, now);
  const r = (await d1.prepare('SELECT * FROM reservations WHERE id=?').bind(reservationId).first<db.Reservation>())!;
  const trip = (await d1.prepare('SELECT * FROM trips WHERE id=?').bind(r.trip_id).first<db.Trip>())!;
  const f = financeState({ ...r, start_date: trip.start_date, installments_paid: await db.installmentsPaid(d1, r.id) }, now);
  return { r, trip, f };
}

/**
 * Starts (or restarts, to change the card) the card-saving step. `count` = how many automatic payments from now on.
 * Returns the Stripe page to send the traveler to.
 */
export async function startSetup(env: Bindings, origin: string, r: db.Reservation, count: number | null): Promise<{ url: string } | { error: string }> {
  const s = stripe(env);
  if (!s) return { error: 'Automatic payments are not available right now.' };
  const { f } = await stateOf(env.DB, r.id);
  const lim = planLimits(f);
  if (!lim) return { error: 'Automatic payments need at least one month before your balance is due. Please pay in the portal instead.' };
  const existing = await getPlan(env.DB, r.id);
  const sameEnv = existing && existing.environment === s.environment;
  if (count === null) count = existing ? Math.max(1, existing.payments_planned - existing.payments_made) : 1;
  if (!Number.isInteger(count) || count < 1 || count > lim.max) return { error: `Please choose between 1 and ${lim.max} payments.` };

  let customer = sameEnv ? existing!.customer_id : null;
  if (!customer) {
    const cus = await s.createCustomer({ email: r.lead_email, name: r.lead_name, metadata: { reservation_code: r.code }, idempotencyKey: `cus-${r.code}-${s.environment}` });
    customer = cus.id as string;
  }
  const n = existing ? existing.payments_made : 0;
  const session = await s.createSetupSession({
    customer, metadata: { reservation_code: r.code, kind: 'autopay_setup', site: 'globaltradetravel' },
    success_url: `${origin}/portal/r/${r.code}/autopay/done?session_id={CHECKOUT_SESSION_ID}`, cancel_url: `${origin}/portal/r/${r.code}`,
    idempotencyKey: `setup-${r.code}-${Date.now()}`,
  });
  const keepActive = existing && existing.status === 'active' && sameEnv; // changing the card: keep the schedule running until the new card is saved
  await env.DB.prepare(`INSERT INTO payment_plans (reservation_id, status, payments_planned, payments_made, next_date, day_of_month, environment, customer_id, setup_session)
      VALUES (?,?,?,?,?,?,?,?,?)
    ON CONFLICT(reservation_id) DO UPDATE SET status=?, payments_planned=?, next_date=COALESCE(CASE WHEN payment_plans.status='active' THEN payment_plans.next_date END, excluded.next_date),
      day_of_month=CASE WHEN payment_plans.status='active' THEN payment_plans.day_of_month ELSE excluded.day_of_month END,
      environment=excluded.environment, customer_id=excluded.customer_id, setup_session=excluded.setup_session, updated_at=strftime('%Y-%m-%dT%H:%M:%SZ','now')`)
    .bind(r.id, 'pending', n + count, n, lim.first, lim.day, s.environment, customer, session.id,
      keepActive ? 'active' : 'pending', n + count).run();
  return { url: session.url as string };
}

/** Called when the traveler comes back from Stripe, and from the webhook. Saves the card and turns the plan on. Safe to run twice. */
export async function completeSetup(env: Bindings, origin: string, sessionId: string): Promise<{ ok: boolean; code?: string; reason?: string }> {
  const s = stripe(env);
  if (!s) return { ok: false, reason: 'no stripe' };
  const plan = await env.DB.prepare('SELECT * FROM payment_plans WHERE setup_session=?').bind(sessionId).first<Plan>();
  if (!plan) return { ok: false, reason: 'unknown setup session' };
  const r = (await env.DB.prepare('SELECT * FROM reservations WHERE id=?').bind(plan.reservation_id).first<db.Reservation>())!;
  const session = await s.retrieveSession(sessionId);
  if (session.mode !== 'setup' || session.status !== 'complete' || (session.livemode ? 'live' : 'test') !== plan.environment) return { ok: false, code: r.code, reason: 'not complete' };
  const siId = typeof session.setup_intent === 'string' ? session.setup_intent : session.setup_intent?.id;
  const si = await s.retrieveSetupIntent(siId);
  const pmId = typeof si.payment_method === 'string' ? si.payment_method : si.payment_method?.id;
  if (si.status !== 'succeeded' || !pmId) return { ok: false, code: r.code, reason: 'card not saved' };
  let label = 'Saved card';
  try { const pm = await s.retrievePaymentMethod(pmId); if (pm.card) label = `${String(pm.card.brand || 'Card').replace(/^\w/, (x: string) => x.toUpperCase())} •••• ${pm.card.last4}`; } catch { /* label stays generic */ }
  const wasActive = plan.status === 'active' && plan.payment_method === pmId;
  const today = todayIso();
  const res = await env.DB.prepare(`UPDATE payment_plans SET status='active', payment_method=?, card_label=?, fail_count=0, last_error=NULL,
      next_date=CASE WHEN next_date IS NULL OR next_date < ? THEN ? ELSE next_date END, updated_at=strftime('%Y-%m-%dT%H:%M:%SZ','now')
    WHERE reservation_id=? AND setup_session=?`).bind(pmId, label, today, addDays(today, 1), plan.reservation_id, sessionId).run();
  if (!wasActive && (res.meta?.changes ?? 0) > 0) {
    await db.log(env.DB, 'traveler', 'autopay_on', r.code, `${label}, ${plan.payments_planned - plan.payments_made} payment(s), next ${plan.next_date}`);
    const fresh = (await getPlan(env.DB, r.id))!;
    const { f } = await stateOf(env.DB, r.id);
    await notify.autopayOn(env, origin, r, fresh.card_label || label, fresh.payments_planned - fresh.payments_made, fresh.next_date!, nextAmount(fresh, f));
  }
  return { ok: true, code: r.code };
}

export async function changeCount(env: Bindings, r: db.Reservation, count: number): Promise<string | null> {
  const plan = await getPlan(env.DB, r.id);
  if (!plan || plan.status !== 'active') return 'Automatic payments are not on.';
  const { f } = await stateOf(env.DB, r.id);
  const lim = planLimits(f);
  const max = lim ? lim.max : 1;
  if (!Number.isInteger(count) || count < 1 || count > max) return `Please choose between 1 and ${max} payments.`;
  await env.DB.prepare("UPDATE payment_plans SET payments_planned=payments_made+?, updated_at=strftime('%Y-%m-%dT%H:%M:%SZ','now') WHERE reservation_id=?").bind(count, r.id).run();
  await db.log(env.DB, 'traveler', 'autopay_changed', r.code, `${count} payment(s) left`);
  return null;
}

export async function turnOff(env: Bindings, r: db.Reservation, actor: string) {
  await env.DB.prepare("UPDATE payment_plans SET status='off', updated_at=strftime('%Y-%m-%dT%H:%M:%SZ','now') WHERE reservation_id=? AND status IN ('active','pending','failed')").bind(r.id).run();
  await db.log(env.DB, actor, 'autopay_off', r.code, null);
}

/** Daily job: charge every plan whose date has come. */
export async function runAutopay(env: Bindings, origin: string, now = Date.now()) {
  const s = stripe(env);
  if (!s) return;
  const today = todayIso(now);
  const due = (await env.DB.prepare("SELECT * FROM payment_plans WHERE status='active' AND next_date <= ? AND environment=?").bind(today, s.environment).all<Plan>()).results;
  for (const plan of due) {
    const { r, trip, f } = await stateOf(env.DB, plan.reservation_id, now);
    if (!['deposit_paid'].includes(r.status) || f.balance_cents <= 0) {
      await env.DB.prepare("UPDATE payment_plans SET status=? WHERE reservation_id=?").bind(f.balance_cents <= 0 ? 'done' : 'off', r.id).run();
      continue;
    }
    if (!plan.customer_id || !plan.payment_method) continue;
    const amount = nextAmount(plan, f);
    const seq = plan.payments_made + 1;
    try {
      const pi = await s.chargeSavedCard({
        amount_cents: amount, customer: plan.customer_id, payment_method: plan.payment_method,
        description: `${trip.title} — automatic payment ${seq} · Reservation ${r.code}`,
        metadata: { reservation_code: r.code, kind: 'installment', autopay: String(seq), site: 'globaltradetravel' },
        idempotencyKey: `autopay-${r.code}-${seq}-${plan.fail_count}`,
      });
      if (pi.status !== 'succeeded') throw new Error(pi.status === 'requires_action' ? 'Your bank asked for extra verification, which we can\u2019t do automatically.' : `Payment ${pi.status}`);
      await env.DB.batch([
        env.DB.prepare(`INSERT OR IGNORE INTO payments (reservation_id, kind, amount_cents, environment, stripe_session_id, stripe_payment_intent, status, paid_at, method, note)
          VALUES (?, 'installment', ?, ?, ?, ?, 'paid', strftime('%Y-%m-%dT%H:%M:%SZ','now'), 'stripe', ?)`).bind(r.id, amount, plan.environment, `autopay:${pi.id}`, pi.id, `Automatic payment ${seq}`),
        db.recomputeStmt(env.DB, r.id),
        env.DB.prepare(`UPDATE payment_plans SET payments_made=payments_made+1, fail_count=0, last_error=NULL, next_date=?, updated_at=strftime('%Y-%m-%dT%H:%M:%SZ','now')
          WHERE reservation_id=? AND payments_made=?`).bind(addMonths(plan.next_date || today, 1, plan.day_of_month), r.id, plan.payments_made),
      ]);
      const after = (await env.DB.prepare('SELECT * FROM reservations WHERE id=?').bind(r.id).first<db.Reservation>())!;
      await db.log(env.DB, 'stripe', 'autopay_paid', r.code, `${amount} cents, payment ${seq}, ${pi.id}`);
      const st = (await stateOf(env.DB, r.id, now)).f;
      if (st.balance_cents <= 0) await env.DB.prepare("UPDATE payment_plans SET status='done' WHERE reservation_id=?").bind(r.id).run();
      await afterPaid(env, origin, after, { kind: 'installment', amount_cents: amount });
    } catch (e) {
      const msg = String((e as Error).message || e).replace(/^Error: /, '').replace(/^Stripe POST \/v1\/payment_intents failed: /, '').slice(0, 200);
      const fails = plan.fail_count + 1;
      if (fails <= MAX_RETRIES) {
        const retry = addDays(today, RETRY_DAYS);
        await env.DB.prepare("UPDATE payment_plans SET fail_count=?, last_error=?, next_date=?, updated_at=strftime('%Y-%m-%dT%H:%M:%SZ','now') WHERE reservation_id=?").bind(fails, msg, retry, r.id).run();
        await db.log(env.DB, 'stripe', 'autopay_failed', r.code, `${amount} cents, try ${fails}: ${msg}`);
        await notify.autopayFailed(env, origin, r, amount, msg, retry);
      } else {
        await env.DB.prepare("UPDATE payment_plans SET status='failed', fail_count=?, last_error=?, updated_at=strftime('%Y-%m-%dT%H:%M:%SZ','now') WHERE reservation_id=?").bind(fails, msg, r.id).run();
        await db.log(env.DB, 'stripe', 'autopay_stopped', r.code, `${amount} cents after ${fails} tries: ${msg}`);
        await notify.autopayStopped(env, origin, r, amount, msg, f.balance_cents);
      }
    }
  }
}
