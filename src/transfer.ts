// Trip transfers: a confirmed booking can move to a different trip until 90 days before its trip starts.
// No refunds: if the new trip costs more, the balance goes up; if it costs less, the total never drops below what was already paid.
import * as db from './db';
import { quote, type Quote } from './pricing';

export const TRANSFER_CUTOFF_DAYS = 90;
const DAY = 86400000;
const today = () => new Date().toISOString().slice(0, 10);

/** Last day this booking can change trips (YYYY-MM-DD), or null when it can't (status, no date yet, or too late). */
export function transferDeadline(r: Pick<db.Reservation, 'status'>, trip: Pick<db.Trip, 'start_date'>, now = today()): string | null {
  if (!['deposit_paid', 'paid_in_full'].includes(r.status) || !trip.start_date) return null;
  const last = new Date(Date.parse(trip.start_date + 'T00:00:00Z') - TRANSFER_CUTOFF_DAYS * DAY).toISOString().slice(0, 10);
  return now <= last ? last : null;
}

export interface TransferOption {
  trip: db.Trip; pkg: db.Package; left: number | null;
  quote: Quote; newTotal: number; difference: number; keptForNoRefund: number;
}

/** Re-prices the booking on another trip's room option, keeping travelers, deposit %, tax rate and add-ons (at the prices already locked in). */
export function priceOn(r: db.Reservation, pkg: db.Package): { q: Quote; newTotal: number; keptForNoRefund: number } {
  const q = quote({ ...pkg, deposit_pct: r.deposit_pct }, r.travelers_count, r.tax_rate_bp, {
    visa_unit_cents: r.visa_unit_cents, visa_count: r.visa_count, flight_unit_cents: r.flight_unit_cents, flight_count: r.flight_count,
  }, r.service_fee_bp);
  const received = r.paid_cents + (r.refunded_cents || 0);
  const newTotal = Math.max(q.total_cents, received);
  return { q, newTotal, keptForNoRefund: newTotal - q.total_cents };
}

export async function transferOptions(d1: D1Database, r: db.Reservation): Promise<TransferOption[]> {
  const trips = await db.tripsPublished(d1);
  const out: TransferOption[] = [];
  for (const trip of trips) {
    if (trip.id === r.trip_id || trip.status !== 'published' || !db.bookingWindowOpen(trip)) continue;
    for (const { pkg, left } of await db.packagesWithSeats(d1, trip.id)) {
      if (left !== null && left < r.travelers_count) continue;
      const { q, newTotal, keptForNoRefund } = priceOn(r, pkg);
      out.push({ trip, pkg, left, quote: q, newTotal, difference: newTotal - r.total_cents, keptForNoRefund });
    }
  }
  return out;
}

/** Moves the booking. Returns an error message, or null on success. */
export async function applyTransfer(d1: D1Database, r: db.Reservation, fromTrip: db.Trip, toPkgId: number, actor: string): Promise<string | null> {
  if (!transferDeadline(r, fromTrip)) return `Trip changes are only possible until ${TRANSFER_CUTOFF_DAYS} days before your trip starts.`;
  const opt = (await transferOptions(d1, r)).find((o) => o.pkg.id === toPkgId);
  if (!opt) return 'That trip is no longer available. Please choose another one.';
  const { quote: q, newTotal } = opt;
  const finance = r.finance_charge_cents;
  const res = await d1.prepare(`UPDATE reservations SET trip_id=?, package_id=?, unit_price_cents=?, unit_discount_cents=?, unit_services_cents=?,
      subtotal_cents=?, tax_cents=?, service_fee_cents=?, total_cents=?, deposit_cents=?, transfers=transfers+1,
      status = CASE WHEN paid_cents + refunded_cents >= ? THEN 'paid_in_full' ELSE 'deposit_paid' END,
      updated_at=strftime('%Y-%m-%dT%H:%M:%SZ','now')
    WHERE id=? AND trip_id=? AND status IN ('deposit_paid','paid_in_full')`)
    .bind(opt.trip.id, opt.pkg.id, q.unit_price_cents, q.unit_discount_cents, q.unit_services_cents, q.subtotal_cents, q.tax_cents, q.service_fee_cents, newTotal,
      Math.min(q.deposit_cents, newTotal), newTotal + finance, r.id, r.trip_id).run();
  if ((res.meta?.changes ?? 0) === 0) return 'This booking changed in the meantime. Please reload and try again.';
  const note = `Moved from "${fromTrip.title}" to "${opt.trip.title}" (${opt.pkg.name}). Total ${(r.total_cents / 100).toFixed(2)} → ${(newTotal / 100).toFixed(2)}`
    + (opt.keptForNoRefund ? ` (new trip price ${(q.total_cents / 100).toFixed(2)}; ${(opt.keptForNoRefund / 100).toFixed(2)} already paid is kept — no refunds)` : '') + `. By ${actor}.`;
  await d1.batch([
    d1.prepare('INSERT INTO notes (reservation_id, author, body) VALUES (?,?,?)').bind(r.id, 'System', note),
    d1.prepare('INSERT INTO audit_log (actor, action, ref, detail) VALUES (?,?,?,?)').bind(actor, 'trip_transferred', r.code, note),
  ]);
  return null;
}
