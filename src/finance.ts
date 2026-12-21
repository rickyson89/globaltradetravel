// Installment financing rules (GTT):
//  - The traveler picks a 10%, 15%, 25% or 50% deposit; it reserves the seat.
//  - Interest-free for 90 days, counted from when the deposit was received.
//  - From day 90, interest at 7% a year is added once a month (7% ÷ 12 ≈ 0.583% of what is still owed).
//    The first charge is on day 90, then on the same day each month while a balance remains.
//  - Everything must be paid 60 days before the trip starts. At most 18 installment payments.
//  - Cancelled or expired reservations never get interest.

export const INTEREST_FREE_DAYS = 90;
export const INTEREST_APR_BP = 700; // 7.00% a year
export const BALANCE_DUE_DAYS_BEFORE = 60;
export const MAX_INSTALLMENTS = 18;
export const MIN_INSTALLMENT_CENTS = 5000; // $50
export const DEPOSIT_OPTIONS = [10, 15, 25, 50] as const;

const DAY = 86400000;

export interface FinanceInput {
  status: string; total_cents: number; deposit_cents: number; paid_cents: number; refunded_cents?: number;
  deposit_paid_at: string | null; finance_charge_cents: number; finance_assessed_at: string | null;
  interest_months?: number; start_date: string | null; installments_paid: number;
}

export interface FinanceState {
  amount_due_cents: number;        // total + interest so far
  balance_cents: number;           // still to pay
  principal_unpaid_cents: number;
  interest_free_until: string | null;   // ISO date (first interest day)
  in_interest_free: boolean;
  finance_charge_cents: number;    // interest added so far
  next_interest_date: string | null;    // when the next monthly interest would be added
  next_interest_cents: number;     // what it would be on today's balance
  balance_due_date: string | null; // ISO date (YYYY-MM-DD)
  overdue: boolean;
  installments_paid: number;
  installments_left: number;
  min_payment_cents: number;
  last_installment: boolean;       // the next payment must clear the balance
}

export const isoDate = (ms: number) => new Date(ms).toISOString().slice(0, 10);

/** Monthly interest on a balance (7% APR ÷ 12), rounded to the cent. */
export const monthlyInterest = (balance: number) => Math.round((Math.max(0, balance) * INTEREST_APR_BP) / 12 / 10000);

/** The n-th interest date (n = 0 is day 90 after the deposit, then +1 calendar month each). */
export function interestDate(depositPaidAt: string, n: number): number {
  const d = new Date(Date.parse(depositPaidAt) + INTEREST_FREE_DAYS * DAY);
  const day = d.getUTCDate();
  d.setUTCDate(1); d.setUTCMonth(d.getUTCMonth() + n);
  const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
  d.setUTCDate(Math.min(day, last));
  return d.getTime();
}

/** How many monthly interest dates have arrived by `now`. */
export function interestPeriodsDue(depositPaidAt: string, now: number): number {
  let n = 0;
  while (n < 240 && interestDate(depositPaidAt, n) <= now) n++;
  return n;
}

export function financeState(r: FinanceInput, now = Date.now()): FinanceState {
  // Refunds are money we chose to give back; they never put the amount back on the balance.
  const received = r.paid_cents + (r.refunded_cents || 0);
  const amountDue = r.total_cents + r.finance_charge_cents;
  const balance = Math.max(0, amountDue - received);
  const principalUnpaid = Math.max(0, r.total_cents - received);
  const firstInterest = r.deposit_paid_at ? interestDate(r.deposit_paid_at, 0) : null;
  const nextInterest = r.deposit_paid_at && balance > 0 && r.status !== 'cancelled' && r.status !== 'expired'
    ? interestDate(r.deposit_paid_at, r.interest_months || 0) : null;
  const dueDate = r.start_date ? isoDate(Date.parse(r.start_date + 'T00:00:00Z') - BALANCE_DUE_DAYS_BEFORE * DAY) : null;
  const left = Math.max(0, MAX_INSTALLMENTS - r.installments_paid);
  const lastOne = left <= 1;
  return {
    amount_due_cents: amountDue,
    balance_cents: balance,
    principal_unpaid_cents: principalUnpaid,
    interest_free_until: firstInterest ? isoDate(firstInterest) : null,
    in_interest_free: firstInterest ? now < firstInterest : true,
    finance_charge_cents: r.finance_charge_cents,
    next_interest_date: nextInterest ? isoDate(nextInterest) : null,
    next_interest_cents: nextInterest ? monthlyInterest(balance) : 0,
    balance_due_date: dueDate,
    overdue: !!dueDate && balance > 0 && isoDate(now) > dueDate,
    installments_paid: r.installments_paid,
    installments_left: left,
    min_payment_cents: lastOne ? balance : Math.min(balance, MIN_INSTALLMENT_CENTS),
    last_installment: lastOne,
  };
}

/** True when at least one monthly interest charge is due and not yet added. */
export function financeDue(r: FinanceInput, now = Date.now()): boolean {
  if (!r.deposit_paid_at) return false;
  if (r.status === 'cancelled' || r.status === 'expired') return false;
  if (r.paid_cents + (r.refunded_cents || 0) >= r.total_cents + r.finance_charge_cents) return false;
  return interestPeriodsDue(r.deposit_paid_at, now) > (r.interest_months || 0);
}

/**
 * Adds every monthly interest charge that has come due (catching up if the daily job missed days).
 * Each charge is 7%/12 of what is still owed at that point. The `interest_months = ?` check makes a
 * charge impossible to apply twice even if two requests race.
 */
export async function assessFinanceIfDue(db: D1Database, reservationId: number, now = Date.now()): Promise<boolean> {
  let added = false;
  for (let guard = 0; guard < 24; guard++) {
    const r = await db.prepare(`SELECT r.*, t.start_date FROM reservations r JOIN trips t ON t.id=r.trip_id WHERE r.id=?`).bind(reservationId).first<any>();
    if (!r || !financeDue({ ...r, installments_paid: 0 }, now)) break;
    const owed = r.total_cents + r.finance_charge_cents - r.paid_cents - (r.refunded_cents || 0);
    const charge = monthlyInterest(owed);
    const month = (r.interest_months || 0) + 1;
    const res = await db.prepare(`UPDATE reservations SET finance_charge_cents = finance_charge_cents + ?, interest_months = ?, finance_assessed_at = ?,
        updated_at = strftime('%Y-%m-%dT%H:%M:%SZ','now') WHERE id = ? AND interest_months = ?`)
      .bind(charge, month, isoDate(interestDate(r.deposit_paid_at, month - 1)), reservationId, month - 1).run();
    if ((res.meta?.changes ?? 0) === 0) break;
    await db.prepare('INSERT INTO audit_log (actor, action, ref, detail) VALUES (?,?,?,?)')
      .bind('system', 'interest_added', r.code, `month ${month}: ${charge} cents (7% APR on ${owed})`).run();
    added = true;
  }
  return added;
}
