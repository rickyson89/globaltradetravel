import { Hono } from 'hono';
import type { Env, C } from '../lib';
import { stripe, site, clean, EMAIL_RE, afterPaid, startCheckout } from '../lib';
import * as db from '../db';
import * as views from '../views/portal';
import { travelerSession, travelerCookie, clearTravelerCookie, randomToken, sha256Hex } from '../auth';
import { financeState, assessFinanceIfDue, MIN_INSTALLMENT_CENTS } from '../finance';
import { parseMoney } from '../pricing';
import { ALLOWED_MIME, MAX_FILE_BYTES, sniff, storeFile, readFile, safeFileName } from '../docs';
import * as notify from '../notify';
import { transferDeadline, transferOptions, applyTransfer, TRANSFER_CUTOFF_DAYS } from '../transfer';
import * as autopay from '../autopay';

const portal = new Hono<Env>();

const MESSAGES: Record<string, { ok?: string; err?: string }> = {
  paid: { ok: 'Thank you — your payment was received.' },
  processing: { ok: 'Thank you — Stripe is confirming your payment. It will appear here shortly.' },
  uploaded: { ok: 'Document uploaded. We\u2019ll review it and let you know.' },
  contact: { ok: 'Emergency contact saved.' },
  welcome: { ok: 'Welcome to your Traveler Portal.' },
  toolarge: { err: 'That file is larger than 10 MB. Please upload a smaller file or a photo.' },
  badfile: { err: 'Please upload a PDF or a photo (JPG, PNG, WEBP or HEIC).' },
  nofile: { err: 'Please choose a file to upload.' },
  locked: { err: 'This can no longer be changed online. Please contact us.' },
  amount: { err: 'Please enter an amount of at least $50 and no more than your balance. A balance of $50 or less must be paid in full.' },
  nopay: { err: 'Online payment is not available right now. Please contact us.' },
  payfail: { err: 'We could not start the secure payment. Please try again in a minute.' },
  contactmissing: { err: 'Please enter a name and phone number for the emergency contact.' },
  transferred: { ok: 'Your booking was moved to the new trip.' },
  autopay_on: { ok: 'Automatic payments are on. We emailed you the schedule.' },
  autopay_pending: { ok: 'Stripe is still confirming your card. Refresh in a moment.' },
  autopay_changed: { ok: 'Your automatic payments were updated.' },
  autopay_off: { ok: 'Automatic payments are off. You can pay in the portal anytime.' },
  autopay_err: { err: 'We could not set up automatic payments. Please try again or contact us.' },
};

async function signedInEmail(c: C): Promise<string | null> {
  const s = await travelerSession(c.req.header('Cookie'), c.env.SESSION_SECRET);
  return s?.email ?? null;
}

const toLogin = (c: C) => c.redirect(`/portal/login?next=${encodeURIComponent(c.req.path)}`, 302);
const safeNext = (n: unknown) => (typeof n === 'string' && /^\/portal\/[A-Za-z0-9/_-]*$/.test(n) ? n : '/portal/');

/** Loads a reservation only if it belongs to the signed-in traveler. */
async function ownReservation(c: C): Promise<{ email: string; r: db.Reservation } | Response> {
  const email = await signedInEmail(c);
  if (!email) return toLogin(c);
  const r = await c.env.DB.prepare('SELECT * FROM reservations WHERE code=? AND lower(lead_email)=?').bind(String(c.req.param('code')).toUpperCase(), email).first<db.Reservation>();
  if (!r) return c.redirect('/portal/', 302);
  return { email, r };
}

async function stateFor(c: C, r: db.Reservation, start: string | null) {
  return financeState({ ...r, start_date: start, installments_paid: await db.installmentsPaid(c.env.DB, r.id) });
}

portal.get('/', async (c) => {
  const email = await signedInEmail(c);
  if (!email) return toLogin(c);
  const rows = (await c.env.DB.prepare(`SELECT r.* FROM reservations r WHERE lower(r.lead_email)=? AND NOT (r.status IN ('pending_payment','expired') AND r.paid_cents=0 AND r.created_at < strftime('%Y-%m-%dT%H:%M:%SZ','now','-1 day'))
      ORDER BY r.id DESC`).bind(email).all<db.Reservation>()).results;
  const list = await Promise.all(rows.map(async (r) => {
    await assessFinanceIfDue(c.env.DB, r.id);
    const fresh = (await c.env.DB.prepare('SELECT * FROM reservations WHERE id=?').bind(r.id).first<db.Reservation>())!;
    const trip = (await c.env.DB.prepare('SELECT * FROM trips WHERE id=?').bind(r.trip_id).first<db.Trip>())!;
    const todo = (await c.env.DB.prepare("SELECT COUNT(*) AS n FROM documents WHERE reservation_id=? AND status IN ('requested','rejected')").bind(r.id).first<{ n: number }>())?.n ?? 0;
    return { r: fresh, trip, f: await stateFor(c, fresh, trip.start_date), todo };
  }));
  if (list.length === 1) return c.redirect(`/portal/r/${list[0].r.code}`, 302);
  return views.homePage(email, list);
});

portal.get('/login', async (c) => {
  if (await signedInEmail(c)) return c.redirect(safeNext(c.req.query('next')), 302);
  return views.loginPage({ next: c.req.query('next'), error: c.req.query('e') === 'link' ? 'That sign-in link has expired or was already used. Please sign in again.' : undefined });
});

portal.post('/login', async (c) => {
  const f = await c.req.parseBody();
  const email = clean(f.email, 120).toLowerCase();
  const code = clean(f.code, 20).toUpperCase().replace(/\s/g, '');
  const r = EMAIL_RE.test(email) && /^GTT-[A-Z0-9]{6}$/.test(code)
    ? await c.env.DB.prepare('SELECT code FROM reservations WHERE code=? AND lower(lead_email)=?').bind(code, email).first<{ code: string }>() : null;
  if (!r || !c.env.SESSION_SECRET) {
    await new Promise((res) => setTimeout(res, 700));
    const resp = views.loginPage({ error: 'We couldn\u2019t match that email and reservation code. Check your confirmation email, or get a sign-in link below.', email, code, next: String(f.next || '') });
    return new Response(resp.body, { status: 401, headers: resp.headers });
  }
  await db.log(c.env.DB, 'traveler', 'portal_login', r.code, 'code');
  const next = f.next ? safeNext(f.next) : `/portal/r/${r.code}`;
  return new Response(null, { status: 303, headers: { Location: next, 'Set-Cookie': await travelerCookie(c.env.SESSION_SECRET, email) } });
});

portal.post('/link', async (c) => {
  const f = await c.req.parseBody();
  const email = clean(f.email, 120).toLowerCase();
  if (EMAIL_RE.test(email)) {
    const has = await c.env.DB.prepare('SELECT 1 FROM reservations WHERE lower(lead_email)=? LIMIT 1').bind(email).first();
    if (has) {
      const token = randomToken();
      await c.env.DB.prepare(`INSERT INTO login_tokens (token_hash, email, expires_at) VALUES (?,?,strftime('%Y-%m-%dT%H:%M:%SZ','now','+30 minutes'))`).bind(await sha256Hex(token), email).run();
      c.executionCtx.waitUntil(notify.signInLink(c.env, email, `${site(c)}/portal/auth?t=${token}`));
    }
  }
  return views.loginPage({ sent: true, email }); // same answer either way, so emails can't be probed
});

portal.get('/auth', async (c) => {
  const t = c.req.query('t') || '';
  if (!c.env.SESSION_SECRET || t.length < 20) return c.redirect('/portal/login?e=link', 302);
  const hash = await sha256Hex(t);
  const row = await c.env.DB.prepare(`UPDATE login_tokens SET used_at=strftime('%Y-%m-%dT%H:%M:%SZ','now')
     WHERE token_hash=? AND used_at IS NULL AND expires_at > strftime('%Y-%m-%dT%H:%M:%SZ','now') RETURNING email`).bind(hash).first<{ email: string }>();
  if (!row) return c.redirect('/portal/login?e=link', 302);
  return new Response(null, { status: 303, headers: { Location: '/portal/', 'Set-Cookie': await travelerCookie(c.env.SESSION_SECRET, row.email) } });
});

portal.post('/logout', () => new Response(null, { status: 303, headers: { Location: '/portal/login', 'Set-Cookie': clearTravelerCookie } }));

portal.get('/r/:code', async (c) => {
  const own = await ownReservation(c);
  if (own instanceof Response) return own;
  await assessFinanceIfDue(c.env.DB, own.r.id);
  const r = (await c.env.DB.prepare('SELECT * FROM reservations WHERE id=?').bind(own.r.id).first<db.Reservation>())!;
  const [trip, pkg, travelers, docs, payments, refunds] = await Promise.all([
    c.env.DB.prepare('SELECT * FROM trips WHERE id=?').bind(r.trip_id).first<db.Trip>(),
    c.env.DB.prepare('SELECT name FROM packages WHERE id=?').bind(r.package_id).first<{ name: string }>(),
    c.env.DB.prepare('SELECT * FROM travelers WHERE reservation_id=? ORDER BY position').bind(r.id).all<db.Traveler>(),
    c.env.DB.prepare('SELECT id, traveler_id, doc_type, status, note, file_name FROM documents WHERE reservation_id=? ORDER BY id').bind(r.id).all<any>(),
    c.env.DB.prepare("SELECT * FROM payments WHERE reservation_id=? AND status IN ('paid','partially_refunded','refunded') ORDER BY COALESCE(paid_at, created_at)").bind(r.id).all<any>(),
    c.env.DB.prepare('SELECT * FROM refunds WHERE reservation_id=? ORDER BY id').bind(r.id).all<any>(),
  ]);
  return views.reservationPage({
    r, trip: trip!, pkgName: pkg?.name || '', f: await stateFor(c, r, trip!.start_date),
    travelers: travelers.results.map((t) => ({ ...t, docs: docs.results.filter((d) => d.traveler_id === t.id) })),
    payments: payments.results, refunds: refunds.results, canPayOnline: !!stripe(c.env), flash: MESSAGES[c.req.query('m') || ''],
    canTransfer: transferDeadline(r, trip!),
    autopay: await autopayView(c, r),
  });
});

async function autopayView(c: C, r: db.Reservation): Promise<views.AutopayView | null> {
  if (r.status !== 'deposit_paid' && r.status !== 'paid_in_full') return null;
  const plan = await autopay.getPlan(c.env.DB, r.id);
  const trip = (await c.env.DB.prepare('SELECT start_date FROM trips WHERE id=?').bind(r.trip_id).first<{ start_date: string | null }>())!;
  const f = await stateFor(c, r, trip.start_date);
  const lim = autopay.planLimits(f);
  const left = plan ? Math.max(1, plan.payments_planned - plan.payments_made) : 0;
  return { plan, limits: lim, balance: f.balance_cents, nextAmount: plan ? autopay.nextAmount(plan, f) : 0, left, available: !!stripe(c.env) };
}

// ---------- automatic payments ----------
portal.post('/r/:code/autopay', async (c) => {
  const own = await ownReservation(c);
  if (own instanceof Response) return own;
  if (!['deposit_paid'].includes(own.r.status)) return c.redirect(`/portal/r/${own.r.code}?m=locked`, 303);
  const f = await c.req.parseBody();
  const count = f.count === undefined || f.count === '' ? null : Number(f.count);
  try {
    const out = await autopay.startSetup(c.env, site(c), own.r, count);
    if ('error' in out) return c.redirect(`/portal/r/${own.r.code}?m=autopay_err`, 303);
    return c.redirect(out.url, 303);
  } catch (e) {
    await db.log(c.env.DB, 'system', 'autopay_setup_failed', own.r.code, String(e).slice(0, 300));
    return c.redirect(`/portal/r/${own.r.code}?m=autopay_err`, 303);
  }
});

portal.get('/r/:code/autopay/done', async (c) => {
  const own = await ownReservation(c);
  if (own instanceof Response) return own;
  const id = c.req.query('session_id') || '';
  const plan = await autopay.getPlan(c.env.DB, own.r.id);
  if (!plan || plan.setup_session !== id) return c.redirect(`/portal/r/${own.r.code}`, 303);
  try {
    const out = await autopay.completeSetup(c.env, site(c), id);
    return c.redirect(`/portal/r/${own.r.code}?m=${out.ok ? 'autopay_on' : 'autopay_pending'}`, 303);
  } catch {
    return c.redirect(`/portal/r/${own.r.code}?m=autopay_pending`, 303);
  }
});

portal.post('/r/:code/autopay/count', async (c) => {
  const own = await ownReservation(c);
  if (own instanceof Response) return own;
  const err = await autopay.changeCount(c.env, own.r, Number((await c.req.parseBody()).count));
  return c.redirect(`/portal/r/${own.r.code}?m=${err ? 'autopay_err' : 'autopay_changed'}`, 303);
});

portal.post('/r/:code/autopay/off', async (c) => {
  const own = await ownReservation(c);
  if (own instanceof Response) return own;
  await autopay.turnOff(c.env, own.r, `traveler ${own.email}`);
  return c.redirect(`/portal/r/${own.r.code}?m=autopay_off`, 303);
});

// ---------- change to a different trip ----------
portal.get('/r/:code/transfer', async (c) => {
  const own = await ownReservation(c);
  if (own instanceof Response) return own;
  const trip = (await c.env.DB.prepare('SELECT * FROM trips WHERE id=?').bind(own.r.trip_id).first<db.Trip>())!;
  const deadline = transferDeadline(own.r, trip);
  if (!deadline) return c.redirect(`/portal/r/${own.r.code}?m=locked`, 303);
  return views.transferPage(own.r, trip, deadline, await transferOptions(c.env.DB, own.r), TRANSFER_CUTOFF_DAYS);
});

portal.post('/r/:code/transfer', async (c) => {
  const own = await ownReservation(c);
  if (own instanceof Response) return own;
  const f = await c.req.parseBody();
  const fromTrip = (await c.env.DB.prepare('SELECT * FROM trips WHERE id=?').bind(own.r.trip_id).first<db.Trip>())!;
  const deadline = transferDeadline(own.r, fromTrip);
  if (!deadline) return c.redirect(`/portal/r/${own.r.code}?m=locked`, 303);
  const opts = await transferOptions(c.env.DB, own.r);
  if (f.agree !== '1') return views.transferPage(own.r, fromTrip, deadline, opts, TRANSFER_CUTOFF_DAYS, 'Please confirm that you understand payments are non-refundable.');
  const err = await applyTransfer(c.env.DB, own.r, fromTrip, Number(f.package_id), `traveler ${own.email}`);
  if (err) return views.transferPage(own.r, fromTrip, deadline, await transferOptions(c.env.DB, own.r), TRANSFER_CUTOFF_DAYS, err);
  const r = (await c.env.DB.prepare('SELECT * FROM reservations WHERE id=?').bind(own.r.id).first<db.Reservation>())!;
  const toTrip = (await c.env.DB.prepare('SELECT * FROM trips WHERE id=?').bind(r.trip_id).first<db.Trip>())!;
  const st = await stateFor(c, r, toTrip.start_date);
  c.executionCtx.waitUntil(notify.tripTransferred(c.env, site(c), r, fromTrip.title, toTrip.title, st.balance_cents));
  return c.redirect(`/portal/r/${r.code}?m=transferred`, 303);
});

portal.post('/r/:code/pay', async (c) => {
  const own = await ownReservation(c);
  if (own instanceof Response) return own;
  const back = (m: string) => c.redirect(`/portal/r/${own.r.code}?m=${m}`, 303);
  if (!stripe(c.env)) return back('nopay');
  await assessFinanceIfDue(c.env.DB, own.r.id);
  const r = (await c.env.DB.prepare('SELECT * FROM reservations WHERE id=?').bind(own.r.id).first<db.Reservation>())!;
  if (['cancelled', 'expired', 'pending_payment'].includes(r.status)) return back('locked');
  const trip = (await c.env.DB.prepare('SELECT * FROM trips WHERE id=?').bind(r.trip_id).first<db.Trip>())!;
  const f = await stateFor(c, r, trip.start_date);
  if (f.balance_cents <= 0) return back('paid');
  const fd = await c.req.parseBody();
  let amount = f.balance_cents;
  if (fd.mode === 'custom' && !f.last_installment && f.balance_cents > MIN_INSTALLMENT_CENTS) {
    const a = parseMoney(String(fd.amount ?? ''));
    if (a == null || a < Math.min(MIN_INSTALLMENT_CENTS, f.balance_cents) || a > f.balance_cents) return back('amount');
    amount = a;
  }
  try {
    const session = await startCheckout(c, r, trip.title, 'installment', amount, `/portal/r/${r.code}/paid`, `/portal/r/${r.code}`);
    return c.redirect(session.url, 303);
  } catch (e) {
    await db.log(c.env.DB, 'system', 'checkout_failed', r.code, String(e).slice(0, 300));
    return back('payfail');
  }
});

portal.get('/r/:code/paid', async (c) => {
  const own = await ownReservation(c);
  if (own instanceof Response) return own;
  const id = c.req.query('session_id') || '';
  const s = stripe(c.env);
  if (s && /^cs_(test|live)_[A-Za-z0-9]+$/.test(id)) {
    const pay = await c.env.DB.prepare('SELECT 1 FROM payments WHERE stripe_session_id=? AND reservation_id=?').bind(id, own.r.id).first();
    if (pay) {
      try {
        const out = await db.settleSession(c.env.DB, await s.retrieveSession(id), s.environment);
        if (out.newlyPaid && out.reservation && out.payment) c.executionCtx.waitUntil(afterPaid(c.env, site(c), out.reservation, out.payment));
        return c.redirect(`/portal/r/${own.r.code}?m=${out.ok ? 'paid' : 'processing'}`, 303);
      } catch { /* fall through */ }
    }
  }
  return c.redirect(`/portal/r/${own.r.code}?m=processing`, 303);
});

portal.get('/r/:code/receipt/:pid', async (c) => {
  const own = await ownReservation(c);
  if (own instanceof Response) return own;
  const pay = await c.env.DB.prepare("SELECT * FROM payments WHERE id=? AND reservation_id=? AND status IN ('paid','partially_refunded','refunded')").bind(Number(c.req.param('pid')), own.r.id).first<any>();
  if (!pay) return c.redirect(`/portal/r/${own.r.code}`, 302);
  const trip = (await c.env.DB.prepare('SELECT * FROM trips WHERE id=?').bind(own.r.trip_id).first<db.Trip>())!;
  return views.receiptPage(own.r, trip, pay);
});

portal.get('/r/:code/docs/:id', async (c) => {
  const own = await ownReservation(c);
  if (own instanceof Response) return own;
  const d = await c.env.DB.prepare('SELECT * FROM documents WHERE id=? AND reservation_id=?').bind(Number(c.req.param('id')), own.r.id).first<any>();
  const bytes = d ? await readFile(c.env.DB, d.id) : null;
  if (!d || !bytes) return c.redirect(`/portal/r/${own.r.code}`, 302);
  return new Response(bytes, { headers: { 'Content-Type': d.mime, 'Content-Disposition': `inline; filename="${d.file_name}"`, 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; sandbox" } });
});

portal.post('/r/:code/docs/:id', async (c) => {
  const own = await ownReservation(c);
  if (own instanceof Response) return own;
  const r = own.r;
  const back = (m: string, anchor = '') => c.redirect(`/portal/r/${r.code}?m=${m}${anchor}`, 303);
  const d = await c.env.DB.prepare('SELECT * FROM documents WHERE id=? AND reservation_id=?').bind(Number(c.req.param('id')), r.id).first<any>();
  // Uploads are only accepted for documents staff have requested (or asked to re-upload).
  if (!d || !['requested', 'rejected'].includes(d.status) || ['cancelled', 'expired'].includes(r.status)) return back('locked');
  const len = Number(c.req.header('Content-Length') || 0);
  if (len > MAX_FILE_BYTES + 64 * 1024) return back('toolarge', `#t${d.traveler_id}`);
  const fd = await c.req.parseBody();
  const file = fd.file;
  if (!(file instanceof File) || file.size === 0) return back('nofile', `#t${d.traveler_id}`);
  if (file.size > MAX_FILE_BYTES) return back('toolarge', `#t${d.traveler_id}`);
  const bytes = new Uint8Array(await file.arrayBuffer());
  const mime = sniff(bytes);
  if (!mime || !ALLOWED_MIME[mime]) return back('badfile', `#t${d.traveler_id}`);
  await storeFile(c.env.DB, d.id, bytes, safeFileName(file.name || 'document', mime), mime);
  await db.log(c.env.DB, 'traveler', 'document_uploaded', r.code, `${d.doc_type} (traveler ${d.traveler_id}, ${bytes.length} bytes)`);
  return back('uploaded', `#t${d.traveler_id}`);
});

portal.post('/r/:code/travelers/:tid/emergency', async (c) => {
  const own = await ownReservation(c);
  if (own instanceof Response) return own;
  const t = await c.env.DB.prepare('SELECT * FROM travelers WHERE id=? AND reservation_id=?').bind(Number(c.req.param('tid')), own.r.id).first<db.Traveler>();
  if (!t || t.flight_status === 'booked' || ['cancelled', 'expired'].includes(own.r.status)) return c.redirect(`/portal/r/${own.r.code}?m=locked`, 303);
  const f = await c.req.parseBody();
  const name = clean(f.name, 80), phone = clean(f.phone, 40), relation = clean(f.relation, 40);
  if (!name || phone.replace(/\D/g, '').length < 6) return c.redirect(`/portal/r/${own.r.code}?m=contactmissing#t${t.id}`, 303);
  await c.env.DB.prepare('UPDATE travelers SET emergency_name=?, emergency_phone=?, emergency_relation=? WHERE id=?').bind(name, phone, relation || null, t.id).run();
  await db.log(c.env.DB, 'traveler', 'emergency_contact_saved', own.r.code, `traveler ${t.id}`);
  return c.redirect(`/portal/r/${own.r.code}?m=contact#t${t.id}`, 303);
});

export default portal;
