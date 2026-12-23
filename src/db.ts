import type { Quote } from './pricing';

export interface Trip {
  id: number; slug: string; title: string; season: string | null; location: string | null;
  start_date: string | null; end_date: string | null; summary: string | null; tags: string | null;
  overview: string | null; itinerary: string | null; included: string | null; excluded: string | null;
  hotel: string | null; transportation: string | null; policies: string | null; image: string | null;
  status: 'draft' | 'published' | 'closed'; sort: number;
  visa_service_cents: number | null; flight_cents: number | null; capacity: number | null; cancelled?: number;
}
export interface Package {
  id: number; trip_id: number; name: string; description: string | null; price_cents: number;
  discount_cents: number; services_cents: number; deposit_pct: number; capacity: number | null; active: number; sort: number;
}
export interface Reservation {
  id: number; code: string; trip_id: number; package_id: number; status: string; environment: 'test' | 'live';
  pay_option: 'deposit' | 'full'; lead_name: string; lead_email: string; lead_phone: string | null; travelers_count: number;
  unit_price_cents: number; unit_discount_cents: number; unit_services_cents: number; subtotal_cents: number;
  tax_rate_bp: number; tax_cents: number; total_cents: number; deposit_pct: number; deposit_cents: number;
  paid_cents: number; created_at: string; deposit_paid_at: string | null; finance_charge_cents: number;
  finance_assessed_at: string | null; cancelled_at: string | null; notes: string | null; refunded_cents: number;
  visa_unit_cents: number; flight_unit_cents: number; visa_count: number; flight_count: number; addons_cents: number;
  interest_months: number; transfers: number; service_fee_bp: number; service_fee_cents: number;
}
export interface Traveler {
  id: number; reservation_id: number; position: number; first_name: string; last_name: string; email: string | null; phone: string | null;
  visa_status: string; flight_status: string; flight_details: string | null; emergency_name: string | null; emergency_phone: string | null; emergency_relation: string | null;
  addon_visa: number; addon_flight: number; airports: string | null;
}

export const installmentsPaid = (db: D1Database, reservationId: number) =>
  db.prepare("SELECT COUNT(*) AS n FROM payments WHERE reservation_id=? AND kind='installment' AND status IN ('paid','partially_refunded','refunded')").bind(reservationId).first<{ n: number }>().then((r) => r?.n ?? 0);

export const json = <T>(s: string | null | undefined, fallback: T): T => { try { return s ? JSON.parse(s) : fallback; } catch { return fallback; } };

export const tripsPublished = (db: D1Database) =>
  db.prepare("SELECT * FROM trips WHERE status IN ('published','closed') AND deleted_at IS NULL ORDER BY cancelled, sort, COALESCE(start_date,'9999'), id").all<Trip>().then((r) => r.results);

export const tripBySlug = (db: D1Database, slug: string) =>
  db.prepare("SELECT * FROM trips WHERE slug = ? AND deleted_at IS NULL").bind(slug).first<Trip>();

export const packagesFor = (db: D1Database, tripId: number, activeOnly = true) =>
  db.prepare(`SELECT * FROM packages WHERE trip_id = ? AND deleted_at IS NULL ${activeOnly ? 'AND active = 1' : ''} ORDER BY sort, price_cents, id`).bind(tripId).all<Package>().then((r) => r.results);

/** Seats held: paid reservations plus unpaid ones started in the last hour (Stripe checkout lifetime). */
export async function seatsTaken(db: D1Database, packageId: number): Promise<number> {
  const r = await db.prepare(`SELECT COALESCE(SUM(travelers_count),0) AS n FROM reservations
    WHERE package_id = ? AND (status IN ('deposit_paid','paid_in_full')
      OR (status = 'pending_payment' AND created_at > strftime('%Y-%m-%dT%H:%M:%SZ','now','-60 minutes')))`).bind(packageId).first<{ n: number }>();
  return r?.n ?? 0;
}

/** Seats held on the whole trip (all its prices), counted the same way as seatsTaken. */
export async function tripSeatsTaken(db: D1Database, tripId: number): Promise<number> {
  const r = await db.prepare(`SELECT COALESCE(SUM(travelers_count),0) AS n FROM reservations
    WHERE trip_id = ? AND (status IN ('deposit_paid','paid_in_full')
      OR (status = 'pending_payment' AND created_at > strftime('%Y-%m-%dT%H:%M:%SZ','now','-60 minutes')))`).bind(tripId).first<{ n: number }>();
  return r?.n ?? 0;
}

/** Bookable prices for a trip with seats left (the smaller of the price's own limit and the trip-wide limit; null = no limit). */
export async function packagesWithSeats(db: D1Database, tripId: number): Promise<{ pkg: Package; left: number | null }[]> {
  const pkgs = await packagesFor(db, tripId);
  const trip = await db.prepare('SELECT capacity FROM trips WHERE id=?').bind(tripId).first<{ capacity: number | null }>();
  const tripLeft = trip?.capacity == null ? null : Math.max(0, trip.capacity - (await tripSeatsTaken(db, tripId)));
  return Promise.all(pkgs.map(async (pkg) => {
    const own = pkg.capacity == null ? null : Math.max(0, pkg.capacity - (await seatsTaken(db, pkg.id)));
    const left = own === null ? tripLeft : tripLeft === null ? own : Math.min(own, tripLeft);
    return { pkg, left };
  }));
}

/** Online booking closes this many days before departure. */
export const BOOKING_CLOSES_DAYS = 60;
/** Last day a trip can be booked (YYYY-MM-DD), or null when it has no start date yet. */
export function bookByDate(trip: Pick<Trip, 'start_date'>): string | null {
  if (!trip.start_date) return null;
  const d = new Date(trip.start_date + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() - BOOKING_CLOSES_DAYS - 1);
  return d.toISOString().slice(0, 10);
}
export function bookingWindowOpen(trip: Pick<Trip, 'start_date'>, today = new Date().toISOString().slice(0, 10)): boolean {
  const last = bookByDate(trip);
  return last === null || today <= last;
}

export function newCode(): string {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const bytes = crypto.getRandomValues(new Uint8Array(6));
  return 'GTT-' + [...bytes].map((b) => alphabet[b % alphabet.length]).join('');
}

export interface TravelerInput { first_name: string; last_name: string; email?: string; phone?: string; visa?: boolean; flight?: boolean; airports?: string[] }

export async function createReservation(db: D1Database, p: {
  trip: Trip; pkg: Package; quote: Quote; env: 'test' | 'live'; payOption: 'deposit' | 'full';
  lead: { name: string; email: string; phone?: string }; travelers: TravelerInput[];
}): Promise<Reservation> {
  const code = newCode();
  const q = p.quote;
  const ins = await db.prepare(`INSERT INTO reservations (code, trip_id, package_id, environment, pay_option, lead_name, lead_email, lead_phone,
      travelers_count, unit_price_cents, unit_discount_cents, unit_services_cents, subtotal_cents, tax_rate_bp, tax_cents, total_cents, deposit_pct, deposit_cents,
      visa_unit_cents, flight_unit_cents, visa_count, flight_count, addons_cents, service_fee_bp, service_fee_cents)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?) RETURNING *`)
    .bind(code, p.trip.id, p.pkg.id, p.env, p.payOption, p.lead.name, p.lead.email, p.lead.phone || null, q.travelers,
      q.unit_price_cents, q.unit_discount_cents, q.unit_services_cents, q.subtotal_cents, q.tax_rate_bp, q.tax_cents, q.total_cents, q.deposit_pct, q.deposit_cents,
      q.visa_unit_cents, q.flight_unit_cents, q.visa_count, q.flight_count, q.addons_cents, q.service_fee_bp, q.service_fee_cents)
    .first<Reservation>();
  if (!ins) throw new Error('Could not create reservation');
  await db.batch(p.travelers.map((t, i) => db.prepare('INSERT INTO travelers (reservation_id, position, first_name, last_name, email, phone, addon_visa, addon_flight, airports) VALUES (?,?,?,?,?,?,?,?,?)')
    .bind(ins.id, i + 1, t.first_name, t.last_name, t.email || null, t.phone || null, t.visa ? 1 : 0, t.flight ? 1 : 0, t.flight && t.airports ? JSON.stringify(t.airports) : null)));
  await log(db, 'system', 'reservation_created', code, `${q.travelers} traveler(s), total ${q.total_cents}`);
  return ins;
}

export const log = (db: D1Database, actor: string, action: string, ref: string | null, detail: string | null) =>
  db.prepare('INSERT INTO audit_log (actor, action, ref, detail) VALUES (?,?,?,?)').bind(actor, action, ref, detail).run();

/**
 * Recalculates what has been paid from the payments and refunds tables, so running it twice changes nothing.
 * paid_cents = money received − money refunded. Status follows money received (a refund never un-confirms a seat;
 * staff cancel the reservation for that).
 */
export function recomputeStmt(db: D1Database, reservationId: number) {
  const gross = `(SELECT COALESCE(SUM(amount_cents),0) FROM payments WHERE reservation_id = ?1 AND status IN ('paid','partially_refunded','refunded'))`;
  const refunded = `(SELECT COALESCE(SUM(amount_cents),0) FROM refunds WHERE reservation_id = ?1)`;
  return db.prepare(`UPDATE reservations SET
      paid_cents = ${gross} - ${refunded},
      refunded_cents = ${refunded},
      deposit_paid_at = COALESCE(deposit_paid_at, CASE WHEN ${gross} >= deposit_cents THEN strftime('%Y-%m-%dT%H:%M:%SZ','now') END),
      status = CASE
        WHEN status = 'cancelled' THEN status
        WHEN ${gross} >= total_cents + finance_charge_cents THEN 'paid_in_full'
        WHEN ${gross} >= deposit_cents THEN 'deposit_paid'
        ELSE status END,
      updated_at = strftime('%Y-%m-%dT%H:%M:%SZ','now')
    WHERE id = ?1`).bind(reservationId);
}

export interface SettleResult { ok: boolean; newlyPaid: boolean; reason?: string; reservation?: Reservation; payment?: { kind: string; amount_cents: number } }

/**
 * Marks a Checkout Session as paid after checking it against what we created:
 * same session id, same amount, USD, same environment, payment_status "paid".
 * Safe to call any number of times (webhook retries, success page refresh).
 */
export async function settleSession(db: D1Database, session: any, env: 'test' | 'live'): Promise<SettleResult> {
  const pay = await db.prepare('SELECT * FROM payments WHERE stripe_session_id = ?').bind(session.id).first<any>();
  if (!pay) return { ok: false, newlyPaid: false, reason: 'unknown session' };
  if (pay.environment !== env) return { ok: false, newlyPaid: false, reason: 'environment mismatch' };
  if ((session.livemode ? 'live' : 'test') !== env) return { ok: false, newlyPaid: false, reason: 'livemode mismatch' };
  if (session.payment_status !== 'paid') return { ok: false, newlyPaid: false, reason: 'not paid yet' };
  if (Number(session.amount_total) !== pay.amount_cents || String(session.currency).toLowerCase() !== 'usd')
    return { ok: false, newlyPaid: false, reason: 'amount mismatch' };
  const pi = typeof session.payment_intent === 'string' ? session.payment_intent : session.payment_intent?.id || null;
  const [upd] = await db.batch([
    db.prepare(`UPDATE payments SET status = 'paid', paid_at = strftime('%Y-%m-%dT%H:%M:%SZ','now'), stripe_payment_intent = COALESCE(stripe_payment_intent, ?)
      WHERE stripe_session_id = ? AND status IN ('pending','expired','failed')`).bind(pi, session.id),
    recomputeStmt(db, pay.reservation_id),
  ]);
  const newlyPaid = (upd.meta?.changes ?? 0) > 0;
  const reservation = await db.prepare('SELECT * FROM reservations WHERE id = ?').bind(pay.reservation_id).first<Reservation>();
  if (newlyPaid) await log(db, 'stripe', 'payment_paid', reservation?.code ?? null, `${pay.kind} ${pay.amount_cents} ${session.id}`);
  return { ok: true, newlyPaid, reservation: reservation ?? undefined, payment: { kind: pay.kind, amount_cents: pay.amount_cents } };
}
