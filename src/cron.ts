// Runs once a day (see "triggers" in wrangler.jsonc).
import type { Bindings } from './lib';
import type { Reservation } from './db';
import { assessFinanceIfDue, financeState, INTEREST_FREE_DAYS, isoDate } from './finance';
import { money } from './pricing';
import * as notify from './notify';
import { runAutopay } from './autopay';

const DAY = 86400000;

/** Sends a reminder once per key. */
async function once(env: Bindings, key: string, send: () => Promise<boolean>) {
  if (await env.DB.prepare('SELECT 1 FROM reminders_sent WHERE key=?').bind(key).first()) return;
  if (await send()) await env.DB.prepare('INSERT OR IGNORE INTO reminders_sent (key) VALUES (?)').bind(key).run();
}

export async function runDaily(env: Bindings, nowMs = Date.now()) {
  const origin = (env.SITE_URL || 'https://globaltradetravel.com').replace(/\/$/, '');
  const today = isoDate(nowMs);

  // Unpaid checkouts older than 2 hours release their seats.
  await env.DB.prepare(`UPDATE reservations SET status='expired', updated_at=strftime('%Y-%m-%dT%H:%M:%SZ','now')
    WHERE status='pending_payment' AND paid_cents=0 AND created_at < strftime('%Y-%m-%dT%H:%M:%SZ','now','-2 hours')`).run();

  // Automatic monthly payments (saved cards).
  await runAutopay(env, origin, nowMs);

  const rows = (await env.DB.prepare(`SELECT r.*, t.title AS trip_title, t.start_date FROM reservations r JOIN trips t ON t.id=r.trip_id
    WHERE r.status='deposit_paid'`).all<Reservation & { trip_title: string; start_date: string | null }>()).results;

  for (const r0 of rows) {
    await assessFinanceIfDue(env.DB, r0.id, nowMs);
    const r = (await env.DB.prepare('SELECT * FROM reservations WHERE id=?').bind(r0.id).first<Reservation>())!;
    const f = financeState({ ...r, start_date: r0.start_date, installments_paid: 0 }, nowMs);
    if (f.balance_cents <= 0) continue;

    // 14 days before the interest-free period ends
    if (r.deposit_paid_at && !r.interest_months) {
      const ends = Date.parse(r.deposit_paid_at) + INTEREST_FREE_DAYS * DAY;
      if (ends - nowMs <= 14 * DAY && ends > nowMs) await once(env, `if14:${r.code}`, () => notify.reminder(env, origin, r, 'Your interest-free period ends soon', 'Interest-free period ending',
        `Your interest-free period ends on ${isoDate(ends)}. Pay your remaining balance of ${money(f.balance_cents)} by then to avoid interest. After that date, interest of 7% a year is added monthly on the amount still owed.`));
    }
    if (f.balance_due_date) {
      const due = Date.parse(f.balance_due_date + 'T00:00:00Z');
      if (due - nowMs <= 14 * DAY && today < f.balance_due_date) await once(env, `due14:${r.code}`, () => notify.reminder(env, origin, r, 'Your balance is due soon', 'Balance due soon',
        `Your remaining balance of ${money(f.balance_cents)} for ${r0.trip_title} is due on ${f.balance_due_date}.`));
      if (today > f.balance_due_date) await once(env, `overdue:${r.code}`, () => notify.reminder(env, origin, r, 'Your balance is past due', 'Balance past due',
        `Your remaining balance of ${money(f.balance_cents)} for ${r0.trip_title} was due on ${f.balance_due_date}. Please pay it in your Traveler Portal or contact us.`));
    }
  }

  // Weekly nudge for documents still needed (requested more than 5 days ago)
  const week = Math.floor(nowMs / (7 * DAY));
  const docs = (await env.DB.prepare(`SELECT DISTINCT r.* FROM documents d JOIN reservations r ON r.id=d.reservation_id
    WHERE d.status IN ('requested','rejected') AND r.status IN ('deposit_paid','paid_in_full') AND d.requested_at < strftime('%Y-%m-%dT%H:%M:%SZ','now','-5 days')`).all<Reservation>()).results;
  for (const r of docs) await once(env, `docs:${r.code}:${week}`, () => notify.reminder(env, origin, r, 'Documents still needed', 'Documents still needed',
    'We are still waiting for some travel documents. Please upload them in your Traveler Portal so we can prepare your trip.'));
}
