// Installment financing rules (GTT spec):
//  - 25% deposit (per package) reserves the seat.
//  - Interest-free for 90 days, counted from when the deposit was received.
//  - After day 90, a ONE-TIME 5% finance charge on the principal still unpaid, stored once.
//  - Balance due 30 days before departure. At most 18 installment payments.
//  - Cancelled reservations never get a finance charge.

export const INTEREST_FREE_DAYS = 90;
export const FINANCE_RATE_BP = 500; // 5%
export const BALANCE_DUE_DAYS_BEFORE = 30;
export const MAX_INSTALLMENTS = 18;
export const MIN_INSTALLMENT_CENTS = 5000; // $50

const DAY = 86400000;

export interface FinanceInput {
  status: string; total_cents: number; deposit_cents: number; paid_cents: number; refunded_cents?: number;
  deposit_paid_at: string | null; finance_charge_cents: number; finance_assessed_at: string | null;
  start_date: string | null; installments_paid: number;
}

export interface FinanceState {
  amount_due_cents: number;        // total + finance charge
  balance_cents: number;           // still to pay
  principal_unpaid_cents: number;
  interest_free_until: string | null;   // ISO date
  in_interest_free: boolean;
  finance_charge_cents: number;
  finance_pending_cents: number;   // what the charge WOULD be if assessed now (preview)
  balance_due_date: string | null; // ISO date (YYYY-MM-DD)
  overdue: boolean;
  installments_paid: number;
  installments_left: number;
  min_payment_cents: number;
  last_installment: boolean;       // the next payment must clear the balance
}

export const isoDate = (ms: number) => new Date(ms).toISOString().slice(0, 10);

export function financeState(r: FinanceInput, now = Date.now()): FinanceState {
  // Refunds are money we chose to give back (goodwill, overpayment); they never put the amount back on the balance.
  const received = r.paid_cents + (r.refunded_cents || 0);
  const amountDue = r.total_cents + r.finance_charge_cents;
  const balance = Math.max(0, amountDue - received);
  const principalUnpaid = Math.max(0, r.total_cents - received);
  const depAt = r.deposit_paid_at ? Date.parse(r.deposit_paid_at) : null;
  const ifUntil = depAt ? depAt + INTEREST_FREE_DAYS * DAY : null;
  const dueDate = r.start_date ? isoDate(Date.parse(r.start_date + 'T00:00:00Z') - BALANCE_DUE_DAYS_BEFORE * DAY) : null;
  const left = Math.max(0, MAX_INSTALLMENTS - r.installments_paid);
  const lastOne = left <= 1;
  return {
    amount_due_cents: amountDue,
    balance_cents: balance,
    principal_unpaid_cents: principalUnpaid,
    interest_free_until: ifUntil ? isoDate(ifUntil) : null,
    in_interest_free: ifUntil ? now < ifUntil : true,
    finance_charge_cents: r.finance_charge_cents,
    finance_pending_cents: r.finance_assessed_at ? 0 : Math.round((principalUnpaid * FINANCE_RATE_BP) / 10000),
    balance_due_date: dueDate,
    overdue: !!dueDate && balance > 0 && isoDate(now) > dueDate,
    installments_paid: r.installments_paid,
    installments_left: left,
    min_payment_cents: lastOne ? balance : Math.min(balance, MIN_INSTALLMENT_CENTS),
    last_installment: lastOne,
  };
}

/** True when the one-time finance charge should be assessed now. */
export function financeDue(r: FinanceInput, now = Date.now()): boolean {
  if (r.finance_assessed_at || !r.deposit_paid_at) return false;
  if (r.status === 'cancelled' || r.status === 'expired') return false;
  if (r.paid_cents + (r.refunded_cents || 0) >= r.total_cents) return false;
  return now >= Date.parse(r.deposit_paid_at) + INTEREST_FREE_DAYS * DAY;
}

/**
 * Stores the one-time charge (5% of principal unpaid at day 90). The WHERE clause makes it
 * impossible to apply twice even if two requests race.
 */
export async function assessFinanceIfDue(db: D1Database, reservationId: number, now = Date.now()): Promise<boolean> {
  const r = await db.prepare(`SELECT r.*, t.start_date FROM reservations r JOIN trips t ON t.id=r.trip_id WHERE r.id=?`).bind(reservationId).first<any>();
  if (!r || !financeDue({ ...r, installments_paid: 0 }, now)) return false;
  const charge = Math.round((Math.max(0, r.total_cents - r.paid_cents - (r.refunded_cents || 0)) * FINANCE_RATE_BP) / 10000);
  const res = await db.prepare(`UPDATE reservations SET finance_charge_cents=?, finance_assessed_at=?, updated_at=strftime('%Y-%m-%dT%H:%M:%SZ','now')
     WHERE id=? AND finance_assessed_at IS NULL`).bind(charge, new Date(now).toISOString(), reservationId).run();
  if ((res.meta?.changes ?? 0) > 0) {
    await db.prepare('INSERT INTO audit_log (actor, action, ref, detail) VALUES (?,?,?,?)').bind('system', 'finance_charge_assessed', r.code, `${charge} cents (5% of ${r.total_cents - r.paid_cents})`).run();
    return true;
  }
  return false;
}
