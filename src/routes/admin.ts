import { Hono } from 'hono';
import type { Context } from 'hono';
import type { Bindings } from '../lib';
import { stripe, site, clean, EMAIL_RE, now } from '../lib';
import * as db from '../db';
import * as v from '../views/admin';
import { staffSession, staffCookie, clearStaffCookie, passwordMatches, hashPassword, passwordProblem, randomToken, sha256Hex, type StaffSession } from '../auth';
import { stripeEnv } from '../stripe';
import { parseMoney } from '../pricing';
import { financeState, assessFinanceIfDue, isoDate } from '../finance';
import { DOC_TYPES, STANDARD_DOCS, VISA_STATUS, FLIGHT_STATUS, readFile } from '../docs';
import * as notify from '../notify';
import { timingSafeEqual } from '../stripe';

type AEnv = { Bindings: Bindings; Variables: { me: StaffSession } };
type AC = Context<AEnv>;
const admin = new Hono<AEnv>();

const MSG: Record<string, v.Flash> = {
  saved: { ok: 'Saved.' }, trip_created: { ok: 'Trip created. Now set the trip price.' }, pkg_saved: { ok: 'Price saved.' },
  pkg_deleted: { ok: 'Price deleted.' }, trip_deleted: { ok: 'Trip deleted.' },
  trip_hidden: { ok: 'Trip deleted. It had bookings, so those reservations keep it — it no longer shows on the website or in this list.' }, pkg_hidden: { ok: 'Price deleted. It already had bookings, so those bookings keep it — it no longer shows anywhere else.' },
  svc_removed: { ok: 'Service removed. Travelers can no longer add it to new bookings; existing bookings keep it.' },
  requested: { ok: 'Documents requested. The traveler was emailed.' }, requested_none: { ok: 'Everyone already has those documents requested.' },
  approved: { ok: 'Document approved.' }, rejected: { ok: 'The traveler was asked to upload it again.' }, withdrawn: { ok: 'Request withdrawn.' },
  visa: { ok: 'Visa status saved.' }, flight: { ok: 'Flight details saved.' }, note: { ok: 'Note added.' },
  payment: { ok: 'Payment recorded.' }, refund: { ok: 'Refund recorded.' }, cancelled: { ok: 'Reservation cancelled.' },
  link: { ok: 'Sign-in link emailed to the traveler.' }, staff_added: { ok: 'Team member added. Share the temporary password with them privately.' },
  password: { ok: 'Password updated.' },
  bad_amount: { err: 'Please enter a valid amount.' }, too_much: { err: 'That refund is more than what has been paid.' },
  bad_status: { err: 'That status is not valid.' }, closed: { err: 'This reservation is closed.' },
};
const flash = (c: AC) => MSG[c.req.query('m') || ''];
const go = (c: AC, path: string, m: string, anchor = '') => c.redirect(`${path}${path.includes('?') ? '&' : '?'}m=${m}${anchor}`, 303);
const isAdmin = (c: AC) => c.get('me').role === 'admin';

async function counts(c: AC): Promise<v.Counts> {
  const r = await c.env.DB.prepare(`SELECT
    (SELECT COUNT(*) FROM documents d JOIN reservations r ON r.id=d.reservation_id WHERE d.status='uploaded' AND r.status IN ('deposit_paid','paid_in_full')) AS review,
    (SELECT COUNT(*) FROM reservations r JOIN trips t ON t.id=r.trip_id WHERE r.status='deposit_paid' AND t.start_date IS NOT NULL
       AND date(t.start_date,'-60 days') <= date('now','+30 days')) AS due`).first<v.Counts>();
  return r || { review: 0, due: 0 };
}

// ---------- sign in ----------
admin.get('/login', (c) => v.loginPage());
admin.post('/login', async (c) => {
  const f = await c.req.parseBody();
  const email = clean(f.email, 120).toLowerCase();
  const password = String(f.password || '');
  const secret = c.env.SESSION_SECRET;
  const fail = async () => { await new Promise((r) => setTimeout(r, 700)); return v.loginPage('That email and password don\u2019t match.', email); };
  if (!secret) return fail();
  let session: Omit<StaffSession, 'exp'> | null = null;
  let mustChange = false;
  const owner = (c.env.STAFF_EMAIL || 'business@globaltradetravel.com').toLowerCase();
  if (email === owner && (await passwordMatches(password, c.env.ADMIN_PASSWORD))) {
    session = { sid: 0, role: 'admin', name: 'Owner', email };
  } else {
    const s = await c.env.DB.prepare('SELECT * FROM staff WHERE email=? AND active=1').bind(email).first<any>();
    if (s) {
      const { hash } = await hashPassword(password, s.pass_salt);
      if (timingSafeEqual(hash, s.pass_hash)) { session = { sid: s.id, role: s.role, name: s.name, email: s.email }; mustChange = !!s.must_change; }
    }
  }
  if (!session) return fail();
  if (session.sid) await c.env.DB.prepare('UPDATE staff SET last_login=? WHERE id=?').bind(now(), session.sid).run();
  await db.log(c.env.DB, 'staff', 'login', null, `${session.name} (${c.req.header('CF-Connecting-IP') || ''})`);
  return new Response(null, { status: 303, headers: { Location: mustChange ? '/admin/account?first=1' : '/admin/', 'Set-Cookie': await staffCookie(secret, session) } });
});
admin.post('/logout', () => new Response(null, { status: 303, headers: { Location: '/admin/login', 'Set-Cookie': clearStaffCookie } }));

admin.use('*', async (c, next) => {
  if (c.req.path === '/admin/login' || c.req.path === '/admin/logout') return next();
  const me = await staffSession(c.req.header('Cookie'), c.env.SESSION_SECRET);
  if (!me) return c.redirect('/admin/login', 302);
  if (me.sid) { // a deactivated or deleted staff member loses access immediately
    const s = await c.env.DB.prepare('SELECT active, role, must_change FROM staff WHERE id=?').bind(me.sid).first<any>();
    if (!s || !s.active) return new Response(null, { status: 303, headers: { Location: '/admin/login', 'Set-Cookie': clearStaffCookie } });
    me.role = s.role;
    if (s.must_change && c.req.path !== '/admin/account') return c.redirect('/admin/account?first=1', 302);
  }
  c.set('me', me);
  await next();
  c.res.headers.set('Cache-Control', 'no-store');
});
const adminOnly = async (c: AC, next: () => Promise<void>) => { if (!isAdmin(c)) return v.forbidden(c.get('me'), await counts(c)); await next(); };

const actor = (c: AC) => c.get('me').name;
const log = (c: AC, action: string, ref: string | null, detail: string | null = null) => db.log(c.env.DB, 'staff', action, ref, `${detail ? detail + ' · ' : ''}by ${actor(c)}`);

// ---------- dashboard ----------
admin.get('/', async (c) => {
  const DB = c.env.DB;
  const kpi = await DB.prepare(`SELECT
      COALESCE(SUM(CASE WHEN environment='live' THEN paid_cents END),0) AS collected,
      COALESCE(SUM(CASE WHEN environment='live' AND status IN ('deposit_paid','paid_in_full') THEN MAX(0, total_cents + finance_charge_cents - paid_cents - refunded_cents) END),0) AS outstanding,
      COALESCE(SUM(CASE WHEN environment='live' AND status IN ('deposit_paid','paid_in_full') THEN 1 END),0) AS confirmed,
      COALESCE(SUM(CASE WHEN environment='live' AND status IN ('deposit_paid','paid_in_full') THEN travelers_count END),0) AS travelers,
      COALESCE(SUM(CASE WHEN status='pending_payment' AND created_at > strftime('%Y-%m-%dT%H:%M:%SZ','now','-1 day') THEN 1 END),0) AS pending
    FROM reservations`).first<any>();
  const [review, due, noDocs, recent, upcoming] = await Promise.all([
    DB.prepare(`SELECT d.traveler_id, d.doc_type, t.first_name, t.last_name, r.code, r.environment FROM documents d JOIN travelers t ON t.id=d.traveler_id JOIN reservations r ON r.id=d.reservation_id
      WHERE d.status='uploaded' AND r.status IN ('deposit_paid','paid_in_full') ORDER BY d.uploaded_at`).all(),
    DB.prepare(`SELECT r.code, r.lead_name, r.environment, MAX(0, r.total_cents + r.finance_charge_cents - r.paid_cents - r.refunded_cents) AS balance, date(t.start_date,'-60 days') AS due_date,
        date(t.start_date,'-60 days') < date('now') AS overdue
      FROM reservations r JOIN trips t ON t.id=r.trip_id WHERE r.status='deposit_paid' AND t.start_date IS NOT NULL AND date(t.start_date,'-60 days') <= date('now','+30 days') ORDER BY due_date`).all(),
    DB.prepare(`SELECT r.code, r.lead_name, r.environment, t.title AS trip_title FROM reservations r JOIN trips t ON t.id=r.trip_id
      WHERE r.status IN ('deposit_paid','paid_in_full') AND NOT EXISTS (SELECT 1 FROM documents d WHERE d.reservation_id=r.id) ORDER BY r.id`).all(),
    DB.prepare(`SELECT r.*, t.title AS trip_title FROM reservations r JOIN trips t ON t.id=r.trip_id ORDER BY r.id DESC LIMIT 10`).all<any>(),
    DB.prepare(`SELECT t.id, t.title, t.start_date, t.end_date, (SELECT COALESCE(SUM(travelers_count),0) FROM reservations r WHERE r.trip_id=t.id AND r.status IN ('deposit_paid','paid_in_full') AND r.environment='live') AS travelers
      FROM trips t WHERE t.status='published' AND (t.start_date IS NULL OR t.start_date >= date('now')) ORDER BY COALESCE(t.start_date,'9999'), t.sort`).all(),
  ]);
  let env = '';
  try { env = c.env.STRIPE_SECRET_KEY ? stripeEnv(c.env.STRIPE_SECRET_KEY) : ''; } catch { env = ''; }
  return v.dashboard(c.get('me'), { kpi, review: review.results, due: due.results, noDocs: noDocs.results, recent: recent.results, upcoming: upcoming.results, stripeEnv: env }, flash(c), await counts(c));
});

// ---------- reservations ----------
admin.get('/reservations', async (c) => {
  const f = { env: c.req.query('env') === 'test' ? 'test' : 'live', status: c.req.query('status') || '', trip: c.req.query('trip') || '', q: clean(c.req.query('q'), 80) };
  const where = ['r.environment=?']; const args: unknown[] = [f.env];
  if (f.status) { where.push('r.status=?'); args.push(f.status); }
  if (f.trip) { where.push('r.trip_id=?'); args.push(Number(f.trip)); }
  if (f.q) {
    where.push(`(r.code LIKE ? OR lower(r.lead_name) LIKE ? OR lower(r.lead_email) LIKE ? OR EXISTS (SELECT 1 FROM travelers tv WHERE tv.reservation_id=r.id AND lower(tv.first_name || ' ' || tv.last_name) LIKE ?))`);
    const like = `%${f.q.toLowerCase()}%`;
    args.push(like.toUpperCase(), like, like, like);
  }
  const rows = (await c.env.DB.prepare(`SELECT r.*, t.title AS trip_title FROM reservations r JOIN trips t ON t.id=r.trip_id WHERE ${where.join(' AND ')} ORDER BY r.id DESC LIMIT 500`).bind(...args).all<any>()).results;
  const trips = (await c.env.DB.prepare('SELECT * FROM trips ORDER BY sort, id').all<db.Trip>()).results;
  return v.reservationsPage(c.get('me'), rows, f, trips, await counts(c));
});

async function loadRes(c: AC): Promise<db.Reservation | null> {
  return c.env.DB.prepare('SELECT * FROM reservations WHERE code=?').bind(String(c.req.param('code')).toUpperCase()).first<db.Reservation>();
}

admin.get('/reservations/:code', async (c) => {
  const r0 = await loadRes(c);
  if (!r0) return c.redirect('/admin/reservations', 302);
  await assessFinanceIfDue(c.env.DB, r0.id);
  const r = (await c.env.DB.prepare('SELECT * FROM reservations WHERE id=?').bind(r0.id).first<db.Reservation>())!;
  const DB = c.env.DB;
  const [trip, pkg, tr, docs, pays, refunds, notes, audit] = await Promise.all([
    DB.prepare('SELECT * FROM trips WHERE id=?').bind(r.trip_id).first<db.Trip>(),
    DB.prepare('SELECT * FROM packages WHERE id=?').bind(r.package_id).first<db.Package>(),
    DB.prepare('SELECT * FROM travelers WHERE reservation_id=? ORDER BY position').bind(r.id).all<db.Traveler>(),
    DB.prepare('SELECT id, traveler_id, doc_type, status, note, file_name FROM documents WHERE reservation_id=? ORDER BY id').bind(r.id).all<any>(),
    DB.prepare('SELECT * FROM payments WHERE reservation_id=? ORDER BY id').bind(r.id).all(),
    DB.prepare('SELECT * FROM refunds WHERE reservation_id=? ORDER BY id').bind(r.id).all(),
    DB.prepare('SELECT * FROM notes WHERE reservation_id=? ORDER BY id DESC').bind(r.id).all(),
    DB.prepare('SELECT * FROM audit_log WHERE ref=? ORDER BY id DESC LIMIT 200').bind(r.code).all(),
  ]);
  const f = financeState({ ...r, start_date: trip!.start_date, installments_paid: await db.installmentsPaid(DB, r.id) });
  return v.reservationDetail(c.get('me'), {
    r, trip: trip!, pkg, f, travelers: tr.results.map((t) => ({ ...t, docs: docs.results.filter((d) => d.traveler_id === t.id) })),
    payments: pays.results, refunds: refunds.results, notes: notes.results, audit: audit.results,
    plan: await DB.prepare('SELECT * FROM payment_plans WHERE reservation_id=?').bind(r.id).first<any>(),
  }, flash(c), await counts(c));
});

admin.post('/reservations/:code/autopay-off', async (c) => {
  const r = await loadRes(c);
  if (!r) return c.redirect('/admin/reservations', 302);
  await c.env.DB.prepare("UPDATE payment_plans SET status='off', updated_at=strftime('%Y-%m-%dT%H:%M:%SZ','now') WHERE reservation_id=? AND status IN ('active','pending','failed')").bind(r.id).run();
  await log(c, 'autopay_off', r.code);
  return go(c, `/admin/reservations/${r.code}`, 'saved');
});

/** Creates document requests (skipping any already requested) and emails the traveler once. */
async function requestDocs(c: AC, r: db.Reservation, items: { traveler: db.Traveler; doc_type: string }[]): Promise<number> {
  const valid = items.filter((i) => DOC_TYPES[i.doc_type]);
  if (!valid.length) return 0;
  const res = await c.env.DB.batch(valid.map((i) => c.env.DB.prepare('INSERT OR IGNORE INTO documents (reservation_id, traveler_id, doc_type) VALUES (?,?,?)').bind(r.id, i.traveler.id, i.doc_type)));
  const created = valid.filter((_, k) => (res[k].meta?.changes ?? 0) > 0);
  if (created.length) {
    await log(c, 'documents_requested', r.code, created.map((i) => `${i.traveler.first_name}: ${i.doc_type}`).join(', '));
    c.executionCtx.waitUntil(notify.docsRequested(c.env, site(c), r, created.map((i) => ({ traveler: `${i.traveler.first_name} ${i.traveler.last_name}`, doc_type: i.doc_type }))));
  }
  return created.length;
}

admin.post('/reservations/:code/travelers/:tid/request', async (c) => {
  const r = await loadRes(c); if (!r) return c.notFound();
  const t = await c.env.DB.prepare('SELECT * FROM travelers WHERE id=? AND reservation_id=?').bind(Number(c.req.param('tid')), r.id).first<db.Traveler>();
  if (!t || ['cancelled', 'expired'].includes(r.status)) return go(c, `/admin/reservations/${r.code}`, 'closed');
  const body = await c.req.parseBody({ all: true });
  const docs = ([] as unknown[]).concat(body.doc ?? []).map(String);
  const n = await requestDocs(c, r, docs.map((d) => ({ traveler: t, doc_type: d })));
  return go(c, `/admin/reservations/${r.code}`, n ? 'requested' : 'requested_none', `#t${t.id}`);
});

admin.post('/reservations/:code/request-standard', async (c) => {
  const r = await loadRes(c); if (!r) return c.notFound();
  if (['cancelled', 'expired'].includes(r.status)) return go(c, `/admin/reservations/${r.code}`, 'closed');
  const tr = (await c.env.DB.prepare('SELECT * FROM travelers WHERE reservation_id=?').bind(r.id).all<db.Traveler>()).results;
  const n = await requestDocs(c, r, tr.flatMap((t) => STANDARD_DOCS.map((d) => ({ traveler: t, doc_type: d }))));
  return go(c, `/admin/reservations/${r.code}`, n ? 'requested' : 'requested_none');
});

async function loadDoc(c: AC, r: db.Reservation) {
  return c.env.DB.prepare('SELECT d.*, t.first_name, t.last_name FROM documents d JOIN travelers t ON t.id=d.traveler_id WHERE d.id=? AND d.reservation_id=?').bind(Number(c.req.param('id')), r.id).first<any>();
}
admin.post('/reservations/:code/docs/:id/approve', async (c) => {
  const r = await loadRes(c); if (!r) return c.notFound();
  const d = await loadDoc(c, r);
  if (d && d.status === 'uploaded') {
    await c.env.DB.prepare(`UPDATE documents SET status='approved', note=NULL, reviewed_at=?, reviewed_by=? WHERE id=?`).bind(now(), actor(c), d.id).run();
    await log(c, 'document_approved', r.code, `${d.first_name}: ${d.doc_type}`);
  }
  return go(c, `/admin/reservations/${r.code}`, 'approved', d ? `#t${d.traveler_id}` : '');
});
admin.post('/reservations/:code/docs/:id/reject', async (c) => {
  const r = await loadRes(c); if (!r) return c.notFound();
  const d = await loadDoc(c, r);
  if (d && ['uploaded', 'approved'].includes(d.status)) {
    const note = clean((await c.req.parseBody()).note, 300);
    await c.env.DB.prepare(`UPDATE documents SET status='rejected', note=?, reviewed_at=?, reviewed_by=? WHERE id=?`).bind(note || null, now(), actor(c), d.id).run();
    await log(c, 'document_rejected', r.code, `${d.first_name}: ${d.doc_type}${note ? ' — ' + note : ''}`);
    c.executionCtx.waitUntil(notify.docRejected(c.env, site(c), r, `${d.first_name} ${d.last_name}`, d.doc_type, note));
  }
  return go(c, `/admin/reservations/${r.code}`, 'rejected', d ? `#t${d.traveler_id}` : '');
});
admin.post('/reservations/:code/docs/:id/withdraw', async (c) => {
  const r = await loadRes(c); if (!r) return c.notFound();
  const d = await loadDoc(c, r);
  if (d && d.status === 'requested') {
    await c.env.DB.prepare('DELETE FROM documents WHERE id=?').bind(d.id).run();
    await log(c, 'document_request_withdrawn', r.code, `${d.first_name}: ${d.doc_type}`);
  }
  return go(c, `/admin/reservations/${r.code}`, 'withdrawn', d ? `#t${d.traveler_id}` : '');
});

admin.get('/docs/:id', async (c) => {
  const d = await c.env.DB.prepare('SELECT d.*, r.code FROM documents d JOIN reservations r ON r.id=d.reservation_id WHERE d.id=?').bind(Number(c.req.param('id'))).first<any>();
  const bytes = d ? await readFile(c.env.DB, d.id) : null;
  if (!d || !bytes) return c.text('Not found', 404);
  await log(c, 'document_viewed', d.code, d.doc_type);
  return new Response(bytes, { headers: { 'Content-Type': d.mime, 'Content-Disposition': `inline; filename="${d.file_name}"`, 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; sandbox" } });
});

for (const kind of ['visa', 'flight'] as const) {
  admin.post(`/reservations/:code/travelers/:tid/${kind}`, async (c) => {
    const r = await loadRes(c); if (!r) return c.notFound();
    const t = await c.env.DB.prepare('SELECT * FROM travelers WHERE id=? AND reservation_id=?').bind(Number(c.req.param('tid')), r.id).first<db.Traveler>();
    if (!t) return c.notFound();
    const f = await c.req.parseBody();
    const status = String(f[`${kind}_status`] || '');
    if (!(kind === 'visa' ? VISA_STATUS : FLIGHT_STATUS)[status]) return go(c, `/admin/reservations/${r.code}`, 'bad_status');
    const old = kind === 'visa' ? t.visa_status : t.flight_status;
    if (kind === 'visa') await c.env.DB.prepare('UPDATE travelers SET visa_status=? WHERE id=?').bind(status, t.id).run();
    else await c.env.DB.prepare('UPDATE travelers SET flight_status=?, flight_details=? WHERE id=?').bind(status, clean(f.flight_details, 1000).replace(/ {2,}/g, ' ') || null, t.id).run();
    if (old !== status) {
      await log(c, `${kind}_status_changed`, r.code, `${t.first_name}: ${old} → ${status}`);
      if (f.notify === '1') c.executionCtx.waitUntil(notify.travelStatusChanged(c.env, site(c), r, `${t.first_name} ${t.last_name}`, kind, status));
    }
    return go(c, `/admin/reservations/${r.code}`, kind, `#t${t.id}`);
  });
}

admin.post('/reservations/:code/notes', async (c) => {
  const r = await loadRes(c); if (!r) return c.notFound();
  const body = String((await c.req.parseBody()).body || '').trim().slice(0, 2000);
  if (body) await c.env.DB.prepare('INSERT INTO notes (reservation_id, author, body) VALUES (?,?,?)').bind(r.id, actor(c), body).run();
  return go(c, `/admin/reservations/${r.code}`, 'note');
});

admin.post('/reservations/:code/portal-link', async (c) => {
  const r = await loadRes(c); if (!r) return c.notFound();
  const token = randomToken();
  await c.env.DB.prepare(`INSERT INTO login_tokens (token_hash, email, expires_at) VALUES (?,?,strftime('%Y-%m-%dT%H:%M:%SZ','now','+3 days'))`).bind(await sha256Hex(token), r.lead_email.toLowerCase()).run();
  c.executionCtx.waitUntil(notify.signInLink(c.env, r.lead_email, `${site(c)}/portal/auth?t=${token}`));
  await log(c, 'portal_link_sent', r.code);
  return go(c, `/admin/reservations/${r.code}`, 'link');
});

admin.post('/reservations/:code/payments', adminOnly, async (c) => {
  const r = await loadRes(c); if (!r) return c.notFound();
  if (['cancelled', 'expired'].includes(r.status)) return go(c, `/admin/reservations/${r.code}`, 'closed');
  const f = await c.req.parseBody();
  const amount = parseMoney(String(f.amount ?? ''));
  if (amount == null || amount <= 0 || amount > 10_000_000) return go(c, `/admin/reservations/${r.code}`, 'bad_amount');
  const method = ['zelle', 'cash', 'bank_transfer', 'check', 'other'].includes(String(f.method)) ? String(f.method) : 'other';
  const kind = f.kind === 'additional' ? 'additional' : 'installment';
  await c.env.DB.batch([
    c.env.DB.prepare(`INSERT INTO payments (reservation_id, kind, amount_cents, status, environment, stripe_session_id, method, note, recorded_by, paid_at) VALUES (?,?,?,'paid',?,?,?,?,?,?)`)
      .bind(r.id, kind, amount, r.environment, `manual_${crypto.randomUUID()}`, method, clean(f.note, 200) || null, actor(c), now()),
    db.recomputeStmt(c.env.DB, r.id),
  ]);
  await log(c, 'manual_payment_recorded', r.code, `${amount} cents via ${method}`);
  return go(c, `/admin/reservations/${r.code}`, 'payment');
});

admin.post('/reservations/:code/refunds', adminOnly, async (c) => {
  const r = await loadRes(c); if (!r) return c.notFound();
  const f = await c.req.parseBody();
  const amount = parseMoney(String(f.amount ?? ''));
  if (amount == null || amount <= 0) return go(c, `/admin/reservations/${r.code}`, 'bad_amount');
  if (amount > r.paid_cents) return go(c, `/admin/reservations/${r.code}`, 'too_much');
  await c.env.DB.batch([
    c.env.DB.prepare(`INSERT INTO refunds (reservation_id, amount_cents, method, environment, reference, recorded_by) VALUES (?,?,'manual',?,?,?)`).bind(r.id, amount, r.environment, clean(f.reference, 200) || null, actor(c)),
    db.recomputeStmt(c.env.DB, r.id),
  ]);
  await log(c, 'manual_refund_recorded', r.code, `${amount} cents`);
  return go(c, `/admin/reservations/${r.code}`, 'refund');
});

admin.post('/reservations/:code/cancel', adminOnly, async (c) => {
  const r = await loadRes(c); if (!r) return c.notFound();
  await c.env.DB.prepare("UPDATE reservations SET status='cancelled', cancelled_at=?, updated_at=? WHERE id=? AND status!='cancelled'").bind(now(), now(), r.id).run();
  await log(c, 'reservation_cancelled', r.code);
  return go(c, `/admin/reservations/${r.code}`, 'cancelled');
});

// ---------- travel preparation ----------
admin.get('/travelers', async (c) => {
  const f = { trip: c.req.query('trip') || '', q: clean(c.req.query('q'), 80), show: c.req.query('show') || '' };
  const where = ["r.status IN ('deposit_paid','paid_in_full')"]; const args: unknown[] = [];
  if (f.trip) { where.push('r.trip_id=?'); args.push(Number(f.trip)); }
  if (f.q) { where.push("(lower(tv.first_name || ' ' || tv.last_name) LIKE ? OR r.code LIKE ?)"); args.push(`%${f.q.toLowerCase()}%`, `%${f.q.toUpperCase()}%`); }
  const having: Record<string, string> = {
    review: 'docs_review > 0', missing: 'docs_needed > 0', visa: "visa_status NOT IN ('approved','not_required')",
    flight: "flight_status NOT IN ('booked','own')", emergency: 'emergency_name IS NULL',
    visa_service: 'addon_visa = 1', flight_service: "addon_flight = 1 AND flight_status <> 'booked'",
  };
  const rows = (await c.env.DB.prepare(`SELECT * FROM (SELECT tv.*, r.code, r.environment, t.title AS trip_title, t.start_date,
      (SELECT COUNT(*) FROM documents d WHERE d.traveler_id=tv.id) AS docs_total,
      (SELECT COUNT(*) FROM documents d WHERE d.traveler_id=tv.id AND d.status='approved') AS docs_approved,
      (SELECT COUNT(*) FROM documents d WHERE d.traveler_id=tv.id AND d.status='uploaded') AS docs_review,
      (SELECT COUNT(*) FROM documents d WHERE d.traveler_id=tv.id AND d.status IN ('requested','rejected')) AS docs_needed
    FROM travelers tv JOIN reservations r ON r.id=tv.reservation_id JOIN trips t ON t.id=r.trip_id WHERE ${where.join(' AND ')}) x
    ${having[f.show] ? 'WHERE ' + having[f.show] : ''} ORDER BY COALESCE(start_date,'9999'), code, position LIMIT 1000`).bind(...args).all()).results;
  const trips = (await c.env.DB.prepare('SELECT * FROM trips WHERE deleted_at IS NULL ORDER BY sort, id').all<db.Trip>()).results;
  return v.travelersPage(c.get('me'), rows, trips, f, await counts(c), flash(c));
});

admin.post('/travelers/request-standard', async (c) => {
  const trip = Number((await c.req.parseBody()).trip);
  const res = (await c.env.DB.prepare("SELECT * FROM reservations WHERE trip_id=? AND status IN ('deposit_paid','paid_in_full')").bind(trip).all<db.Reservation>()).results;
  let n = 0;
  for (const r of res) {
    const tr = (await c.env.DB.prepare('SELECT * FROM travelers WHERE reservation_id=?').bind(r.id).all<db.Traveler>()).results;
    n += await requestDocs(c, r, tr.flatMap((t) => STANDARD_DOCS.map((d) => ({ traveler: t, doc_type: d }))));
  }
  return go(c, `/admin/travelers?trip=${trip}`, n ? 'requested' : 'requested_none');
});

// ---------- reports (admin) ----------
function reportRange(c: AC) {
  const today = isoDate(Date.now());
  const d = (s: string | undefined, fb: string) => (/^\d{4}-\d{2}-\d{2}$/.test(s || '') ? s! : fb);
  return { env: c.req.query('env') === 'test' ? 'test' : 'live', from: d(c.req.query('from'), today.slice(0, 4) + '-01-01'), to: d(c.req.query('to'), today), trip: c.req.query('trip') || '' };
}
async function reportLines(c: AC, p: ReturnType<typeof reportRange>) {
  const tripCond = p.trip ? 'AND r.trip_id=?' : '';
  const a = (extra: unknown[]) => (p.trip ? [...extra, Number(p.trip)] : extra);
  const payments = (await c.env.DB.prepare(`SELECT p.paid_at AS date, r.code, r.lead_name, t.title AS trip_title, 'payment' AS type, p.kind, p.method, p.amount_cents
      FROM payments p JOIN reservations r ON r.id=p.reservation_id JOIN trips t ON t.id=r.trip_id
      WHERE p.environment=? AND p.status IN ('paid','partially_refunded','refunded') AND date(p.paid_at) BETWEEN ? AND ? ${tripCond}`).bind(...a([p.env, p.from, p.to])).all<any>()).results;
  const refunds = (await c.env.DB.prepare(`SELECT f.created_at AS date, r.code, r.lead_name, t.title AS trip_title, 'refund' AS type, 'refund' AS kind, f.method, f.amount_cents
      FROM refunds f JOIN reservations r ON r.id=f.reservation_id JOIN trips t ON t.id=r.trip_id
      WHERE f.environment=? AND date(f.created_at) BETWEEN ? AND ? ${tripCond}`).bind(...a([p.env, p.from, p.to])).all<any>()).results;
  return [...payments, ...refunds].sort((x, y) => (x.date < y.date ? -1 : 1));
}
admin.get('/reports', adminOnly, async (c) => {
  const p = reportRange(c);
  const lines = await reportLines(c, p);
  const byTripMap = new Map<string, { title: string; received: number; refunded: number; count: number }>();
  const byMethodMap = new Map<string, number>();
  for (const l of lines) {
    const t = byTripMap.get(l.trip_title) || { title: l.trip_title, received: 0, refunded: 0, count: 0 };
    if (l.type === 'refund') t.refunded += l.amount_cents; else { t.received += l.amount_cents; t.count++; byMethodMap.set(l.method, (byMethodMap.get(l.method) || 0) + l.amount_cents); }
    byTripMap.set(l.trip_title, t);
  }
  const out = await c.env.DB.prepare(`SELECT COALESCE(SUM(MAX(0, total_cents + finance_charge_cents - paid_cents - refunded_cents)),0) AS o, COALESCE(SUM(finance_charge_cents),0) AS fc
      FROM reservations WHERE environment=? AND status IN ('deposit_paid','paid_in_full') ${p.trip ? 'AND trip_id=?' : ''}`).bind(...(p.trip ? [p.env, Number(p.trip)] : [p.env])).first<any>();
  const trips = (await c.env.DB.prepare('SELECT * FROM trips ORDER BY sort, id').all<db.Trip>()).results;
  return v.reportsPage(c.get('me'), {
    ...p, trips, lines, received: lines.filter((l) => l.type !== 'refund').reduce((s, l) => s + l.amount_cents, 0),
    refunded: lines.filter((l) => l.type === 'refund').reduce((s, l) => s + l.amount_cents, 0),
    byTrip: [...byTripMap.values()], byMethod: [...byMethodMap.entries()].map(([method, amount]) => ({ method, amount })),
    outstanding: out?.o || 0, financeCharges: out?.fc || 0,
  }, await counts(c));
});
admin.get('/reports.csv', adminOnly, async (c) => {
  const p = reportRange(c);
  const lines = await reportLines(c, p);
  const q = (s: unknown) => { const t = String(s ?? ''); const safe = /^[=+\-@\t\r]/.test(t) ? "'" + t : t; return `"${safe.replace(/"/g, '""')}"`; };
  const csv = ['date,environment,reservation,lead_traveler,trip,type,kind,method,amount_usd',
    ...lines.map((l) => [...[l.date.slice(0, 10), p.env, l.code, l.lead_name, l.trip_title, l.type, l.kind, l.method].map(q), ((l.type === 'refund' ? -1 : 1) * l.amount_cents / 100).toFixed(2)].join(','))].join('\r\n');
  await log(c, 'report_exported', null, `${p.env} ${p.from}..${p.to}`);
  return new Response('\ufeff' + csv, { headers: { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="gtt-${p.env}-payments-${p.from}-to-${p.to}.csv"` } });
});

// ---------- staff (admin) ----------
admin.get('/staff', adminOnly, async (c) => {
  const rows = (await c.env.DB.prepare('SELECT id, email, name, role, active, last_login FROM staff ORDER BY active DESC, name').all()).results;
  return v.staffPage(c.get('me'), rows, c.env.STAFF_EMAIL || 'business@globaltradetravel.com', await counts(c), flash(c));
});
admin.post('/staff', adminOnly, async (c) => {
  const f = await c.req.parseBody();
  const email = clean(f.email, 120).toLowerCase(), name = clean(f.name, 80), pw = String(f.password || '');
  const err = !name ? 'Please enter a name.' : !EMAIL_RE.test(email) ? 'Please enter a valid email.' : passwordProblem(pw);
  const page = async (e: string) => v.staffPage(c.get('me'), (await c.env.DB.prepare('SELECT id, email, name, role, active, last_login FROM staff ORDER BY name').all()).results, c.env.STAFF_EMAIL || '', await counts(c), { err: e });
  if (err) return page(err);
  if (email === (c.env.STAFF_EMAIL || '').toLowerCase()) return page('That email is the owner sign-in.');
  const { hash, salt } = await hashPassword(pw);
  try {
    await c.env.DB.prepare('INSERT INTO staff (email, name, role, pass_hash, pass_salt) VALUES (?,?,?,?,?)').bind(email, name, f.role === 'admin' ? 'admin' : 'staff', hash, salt).run();
  } catch { return page('Someone already uses that email.'); }
  await log(c, 'staff_added', null, `${name} <${email}>`);
  return go(c, '/admin/staff', 'staff_added');
});
admin.post('/staff/:id', adminOnly, async (c) => {
  const id = Number(c.req.param('id'));
  const f = await c.req.parseBody();
  await c.env.DB.prepare('UPDATE staff SET role=?, active=? WHERE id=?').bind(f.role === 'admin' ? 'admin' : 'staff', f.active === '0' ? 0 : 1, id).run();
  const pw = String(f.password || '');
  if (pw) {
    const err = passwordProblem(pw);
    if (err) return go(c, '/admin/staff', 'bad_status');
    const { hash, salt } = await hashPassword(pw);
    await c.env.DB.prepare('UPDATE staff SET pass_hash=?, pass_salt=?, must_change=1 WHERE id=?').bind(hash, salt, id).run();
  }
  await log(c, 'staff_updated', null, `staff #${id}`);
  return go(c, '/admin/staff', 'saved');
});

admin.get('/account', async (c) => v.accountPage(c.get('me'), c.req.query('first') === '1', await counts(c), flash(c)));
admin.post('/account', async (c) => {
  const me = c.get('me');
  if (!me.sid) return c.redirect('/admin/account', 303);
  const f = await c.req.parseBody();
  const s = await c.env.DB.prepare('SELECT * FROM staff WHERE id=?').bind(me.sid).first<any>();
  const first = !!s?.must_change;
  const pw = String(f.password || ''), pw2 = String(f.password2 || '');
  const fail = async (e: string) => v.accountPage(me, first, await counts(c), { err: e });
  if (!first) { const { hash } = await hashPassword(String(f.current || ''), s.pass_salt); if (!timingSafeEqual(hash, s.pass_hash)) return fail('Your current password is not correct.'); }
  if (pw !== pw2) return fail('The two new passwords don\u2019t match.');
  const err = passwordProblem(pw); if (err) return fail(err);
  const { hash, salt } = await hashPassword(pw);
  await c.env.DB.prepare('UPDATE staff SET pass_hash=?, pass_salt=?, must_change=0 WHERE id=?').bind(hash, salt, me.sid).run();
  await log(c, 'password_changed', null);
  return go(c, first ? '/admin/' : '/admin/account', 'password');
});

// ---------- trips & prices (admin) ----------
admin.get('/trips', adminOnly, async (c) => {
  const trips = (await c.env.DB.prepare(`SELECT t.*, (SELECT COUNT(*) FROM packages p WHERE p.trip_id=t.id AND p.active=1 AND p.deleted_at IS NULL) AS pkgs,
     (SELECT COALESCE(SUM(travelers_count),0) FROM reservations r WHERE r.trip_id=t.id AND r.status IN ('deposit_paid','paid_in_full') AND r.environment='live') AS booked FROM trips t WHERE t.deleted_at IS NULL ORDER BY sort, id`).all<any>()).results;
  return v.tripsAdmin(c.get('me'), trips, await counts(c), flash(c));
});
admin.get('/trips/new', adminOnly, async (c) => v.tripForm(c.get('me'), null, [], await counts(c), undefined));

/** Blank = service not offered (null); otherwise a price in cents. Invalid input → NaN, caught by tripError. */
const optPrice = (x: unknown): number | null => { const s = String(x ?? '').trim(); if (s === '') return null; const v = parseMoney(s); return v == null ? NaN : v; };
function tripFields(f: Record<string, any>) {
  const lines = (s: unknown) => String(s ?? '').split(/\r?\n/).map((x) => x.trim()).filter(Boolean);
  const itinerary = lines(f.itinerary).map((l) => { const [day, title, ...rest] = l.split('|').map((x) => x.trim()); return { day: day || '', title: title || '', body: rest.join(' | ') }; });
  const date = (s: unknown) => (/^\d{4}-\d{2}-\d{2}$/.test(String(s)) ? String(s) : null);
  return {
    title: clean(f.title, 120), slug: clean(f.slug, 80).toLowerCase(), season: clean(f.season, 40) || null, location: clean(f.location, 80) || null,
    start_date: date(f.start_date), end_date: date(f.end_date), summary: clean(f.summary, 300) || null, tags: clean(f.tags, 120) || null,
    overview: String(f.overview ?? '').trim() || null, itinerary: JSON.stringify(itinerary), included: JSON.stringify(lines(f.included)), excluded: JSON.stringify(lines(f.excluded)),
    hotel: String(f.hotel ?? '').trim() || null, transportation: String(f.transportation ?? '').trim() || null, policies: String(f.policies ?? '').trim() || null,
    image: clean(f.image, 120).replace(/[^A-Za-z0-9._-]/g, '') || null, status: f.status === 'cancelled' ? 'closed' : ['draft', 'published', 'closed'].includes(String(f.status)) ? String(f.status) : 'draft',
    cancelled: f.status === 'cancelled' ? 1 : 0,
    sort: Number.parseInt(String(f.sort), 10) || 0,
    visa_service_cents: optPrice(f.visa_service), flight_cents: optPrice(f.flight_price),
    capacity: String(f.capacity ?? '').trim() === '' ? null : Number(f.capacity),
  };
}
function tripError(t: ReturnType<typeof tripFields>): string | null {
  if (!t.title) return 'Please enter a title.';
  if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(t.slug)) return 'The web address may only use lowercase letters, numbers and dashes.';
  if (t.start_date && t.end_date && t.end_date < t.start_date) return 'The end date is before the start date.';
  if (t.capacity !== null && (!Number.isInteger(t.capacity) || t.capacity < 0)) return 'Seats must be a whole number, or blank for no limit.';
  if (Number.isNaN(t.visa_service_cents) || Number.isNaN(t.flight_cents)) return 'Please enter additional service prices as amounts, for example 250 or 1,450.00 — or leave blank if not offered.';
  return null;
}
const TRIP_COLS = 'title, slug, season, location, start_date, end_date, summary, tags, overview, itinerary, included, excluded, hotel, transportation, policies, image, status, sort, visa_service_cents, flight_cents, capacity, cancelled';
const tripVals = (t: ReturnType<typeof tripFields>) => [t.title, t.slug, t.season, t.location, t.start_date, t.end_date, t.summary, t.tags, t.overview, t.itinerary, t.included, t.excluded, t.hotel, t.transportation, t.policies, t.image, t.status, t.sort, t.visa_service_cents, t.flight_cents, t.capacity, t.cancelled];

admin.post('/trips/new', adminOnly, async (c) => {
  const t = tripFields(await c.req.parseBody());
  const err = tripError(t);
  if (err) return v.tripForm(c.get('me'), t as any, [], await counts(c), { err });
  try {
    const row = await c.env.DB.prepare(`INSERT INTO trips (${TRIP_COLS}) VALUES (${TRIP_COLS.split(',').map(() => '?').join(',')}) RETURNING id`).bind(...tripVals(t)).first<{ id: number }>();
    await log(c, 'trip_created', t.slug);
    return go(c, `/admin/trips/${row!.id}`, 'trip_created');
  } catch (e) {
    return v.tripForm(c.get('me'), t as any, [], await counts(c), { err: String(e).includes('UNIQUE') ? 'Another trip already uses that web address.' : 'Could not save the trip.' });
  }
});
admin.get('/trips/:id', adminOnly, async (c) => {
  const trip = await c.env.DB.prepare('SELECT * FROM trips WHERE id=? AND deleted_at IS NULL').bind(Number(c.req.param('id'))).first<db.Trip>();
  if (!trip) return c.redirect('/admin/trips', 302);
  return v.tripForm(c.get('me'), trip, await db.packagesFor(c.env.DB, trip.id, false), await counts(c), flash(c));
});
admin.post('/trips/:id', adminOnly, async (c) => {
  const id = Number(c.req.param('id'));
  const t = tripFields(await c.req.parseBody());
  const err = tripError(t);
  if (err) return v.tripForm(c.get('me'), { ...(t as any), id }, await db.packagesFor(c.env.DB, id, false), await counts(c), { err });
  try {
    await c.env.DB.prepare(`UPDATE trips SET ${TRIP_COLS.split(',').map((k) => `${k.trim()}=?`).join(', ')}, updated_at=? WHERE id=?`).bind(...tripVals(t), now(), id).run();
  } catch (e) {
    return v.tripForm(c.get('me'), { ...(t as any), id }, await db.packagesFor(c.env.DB, id, false), await counts(c), { err: String(e).includes('UNIQUE') ? 'Another trip already uses that web address.' : 'Could not save the trip.' });
  }
  await log(c, 'trip_updated', t.slug);
  return go(c, `/admin/trips/${id}`, 'saved');
});
admin.post('/trips/:id/delete', adminOnly, async (c) => {
  const id = Number(c.req.param('id'));
  const trip = await c.env.DB.prepare('SELECT * FROM trips WHERE id=? AND deleted_at IS NULL').bind(id).first<db.Trip>();
  if (!trip) return c.redirect('/admin/trips', 303);
  const used = await c.env.DB.prepare('SELECT COUNT(*) AS n FROM reservations WHERE trip_id=?').bind(id).first<{ n: number }>();
  if (used?.n) {
    // Bookings point to this trip: keep it for their records, hide it everywhere else, and free its web address.
    await c.env.DB.prepare("UPDATE trips SET deleted_at=?, status='draft', slug=slug || '-deleted-' || id, updated_at=? WHERE id=?").bind(now(), now(), id).run();
    await c.env.DB.prepare('UPDATE packages SET deleted_at=COALESCE(deleted_at, ?), active=0 WHERE trip_id=?').bind(now(), id).run();
  } else {
    await c.env.DB.batch([c.env.DB.prepare('DELETE FROM packages WHERE trip_id=?').bind(id), c.env.DB.prepare('DELETE FROM trips WHERE id=?').bind(id)]);
  }
  await log(c, 'trip_deleted', trip.slug, used?.n ? `hidden; ${used.n} booking(s) kept` : 'removed');
  return go(c, '/admin/trips', used?.n ? 'trip_hidden' : 'trip_deleted');
});
admin.post('/trips/:id/packages/:pid/delete', adminOnly, async (c) => {
  const tripId = Number(c.req.param('id')), pid = Number(c.req.param('pid'));
  const p = await c.env.DB.prepare('SELECT * FROM packages WHERE id=? AND trip_id=? AND deleted_at IS NULL').bind(pid, tripId).first<db.Package>();
  if (!p) return c.redirect(`/admin/trips/${tripId}`, 303);
  const used = await c.env.DB.prepare('SELECT COUNT(*) AS n FROM reservations WHERE package_id=?').bind(pid).first<{ n: number }>();
  if (used?.n) await c.env.DB.prepare('UPDATE packages SET deleted_at=?, active=0 WHERE id=?').bind(now(), pid).run();
  else await c.env.DB.prepare('DELETE FROM packages WHERE id=?').bind(pid).run();
  await log(c, 'package_deleted', String(tripId), `${p.name} ${p.price_cents}${used?.n ? ' (hidden; has bookings)' : ''}`);
  return go(c, `/admin/trips/${tripId}`, used?.n ? 'pkg_hidden' : 'pkg_deleted');
});
admin.post('/trips/:id/services/:kind/remove', adminOnly, async (c) => {
  const tripId = Number(c.req.param('id')), kind = c.req.param('kind');
  const col = kind === 'visa' ? 'visa_service_cents' : kind === 'flight' ? 'flight_cents' : null;
  if (!col) return c.redirect(`/admin/trips/${tripId}`, 303);
  await c.env.DB.prepare(`UPDATE trips SET ${col}=NULL, updated_at=? WHERE id=?`).bind(now(), tripId).run();
  await log(c, 'service_removed', String(tripId), kind);
  return go(c, `/admin/trips/${tripId}`, 'svc_removed');
});
admin.post('/trips/:id/packages/:pid?', adminOnly, async (c) => {
  const tripId = Number(c.req.param('id'));
  const pid = c.req.param('pid') ? Number(c.req.param('pid')) : null;
  const f = await c.req.parseBody();
  const price = parseMoney(String(f.price ?? '')), discount = parseMoney(String(f.discount ?? '0')), services = parseMoney(String(f.services ?? '0'));
  const dep = f.deposit_pct === undefined || f.deposit_pct === '' ? 25 : Number(f.deposit_pct), cap = String(f.capacity ?? '').trim() === '' ? null : Number(f.capacity);
  const name = clean(f.name, 80);
  const back = async (e: string) => v.tripForm(c.get('me'), await c.env.DB.prepare('SELECT * FROM trips WHERE id=?').bind(tripId).first<db.Trip>(), await db.packagesFor(c.env.DB, tripId, false), await counts(c), { err: e });
  if (!name) return back('Please give the package a name.');
  if (price == null || price <= 0) return back('Please enter a valid price, for example 9500 or 9,500.00.');
  if (discount == null || discount > price) return back('The discount must be a valid amount no bigger than the price.');
  if (services == null) return back('Please enter a valid services amount.');
  if (!Number.isInteger(dep) || dep < 1 || dep > 100) return back('Deposit % must be between 1 and 100.');
  if (cap !== null && (!Number.isInteger(cap) || cap < 0)) return back('Seats must be a whole number, or blank for unlimited.');
  const vals = [name, clean(f.description, 200) || null, price, discount, services, dep, cap, f.active === '1' ? 1 : 0];
  if (pid) await c.env.DB.prepare('UPDATE packages SET name=?, description=?, price_cents=?, discount_cents=?, services_cents=?, deposit_pct=?, capacity=?, active=? WHERE id=? AND trip_id=? AND deleted_at IS NULL').bind(...vals, pid, tripId).run();
  else await c.env.DB.prepare('INSERT INTO packages (name, description, price_cents, discount_cents, services_cents, deposit_pct, capacity, active, trip_id) VALUES (?,?,?,?,?,?,?,?,?)').bind(...vals, tripId).run();
  await log(c, pid ? 'package_updated' : 'package_created', String(tripId), `${name} ${price}`);
  return go(c, `/admin/trips/${tripId}`, 'pkg_saved');
});

export default admin;
