import { Hono } from 'hono';
import type { Context } from 'hono';
import { Stripe, verifyWebhook, stripeEnv } from './stripe';
import { quote, money, parseMoney } from './pricing';
import * as db from './db';
import { homePage, tripsPage, tripDetailPage, textPage, notFound, type TripCard } from './views/public';
import { bookPage, confirmationPage, cancelledCheckoutPage, type BookForm } from './views/book';
import * as admin from './views/admin';
import { isStaff, makeSessionCookie, clearSessionCookie, passwordMatches } from './auth';
import { sendMail, emailFrame } from './email';
import { escape } from './views/html';
import { cancellationPolicy, terms, privacy } from './policies';

export interface Bindings {
  DB: D1Database;
  ASSETS: Fetcher;
  SITE_URL: string;
  TAX_RATE_BP?: string;
  LEGACY_IMAGE_BASE?: string;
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
type C = Context<{ Bindings: Bindings }>;

const app = new Hono<{ Bindings: Bindings }>();
const taxBp = (e: Bindings) => { const n = Number(e.TAX_RATE_BP ?? 1000); return Number.isInteger(n) && n >= 0 && n <= 5000 ? n : 1000; };
const stripe = (e: Bindings) => (e.STRIPE_SECRET_KEY ? new Stripe(e.STRIPE_SECRET_KEY, e.STRIPE_API_BASE) : null);
// Links (Stripe return pages, emails, sitemap) follow the address the site is being used on:
// the workers.dev address now, globaltradetravel.com after the domain moves.
const site = (c: C) => new URL(c.req.url).origin;

// ---------- security headers ----------
app.use('*', async (c, next) => {
  await next();
  const h = c.res.headers;
  h.set('X-Content-Type-Options', 'nosniff');
  h.set('Referrer-Policy', 'strict-origin-when-cross-origin');
  h.set('X-Frame-Options', 'DENY');
  h.set('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  if (new URL(c.req.url).protocol === 'https:') h.set('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
});

// Same-origin check for every form POST except the Stripe webhook.
app.use('*', async (c, next) => {
  if (c.req.method === 'POST' && !c.req.path.startsWith('/stripe/')) {
    const origin = c.req.header('Origin');
    if (origin && origin !== new URL(c.req.url).origin) return c.text('Forbidden', 403);
  }
  await next();
});

// ---------- public pages ----------
async function cards(e: Bindings): Promise<TripCard[]> {
  const trips = await db.tripsPublished(e.DB);
  return Promise.all(trips.map(async (trip) => {
    const pkgs = await db.packagesFor(e.DB, trip.id);
    const from = pkgs.length ? Math.min(...pkgs.map((p) => p.price_cents - Math.min(p.discount_cents, p.price_cents))) : null;
    return { trip, from, bookable: trip.status === 'published' && pkgs.length > 0 };
  }));
}

async function packagesWithSeats(e: Bindings, tripId: number) {
  const pkgs = await db.packagesFor(e.DB, tripId);
  return Promise.all(pkgs.map(async (pkg) => ({ pkg, left: pkg.capacity == null ? null : Math.max(0, pkg.capacity - (await db.seatsTaken(e.DB, pkg.id))) })));
}

app.get('/', async (c) => homePage(await cards(c.env)));
app.get('/trips', (c) => c.redirect('/trips/', 301));
app.get('/trips/', async (c) => tripsPage(await cards(c.env)));
app.get('/trips/:slug', (c) => c.redirect(`/trips/${c.req.param('slug')}/`, 301));
app.get('/trips/:slug/', async (c) => {
  const trip = await db.tripBySlug(c.env.DB, c.req.param('slug'));
  if (!trip || trip.status === 'draft') return notFound();
  return tripDetailPage(trip, await packagesWithSeats(c.env, trip.id), taxBp(c.env));
});
app.get('/terms/', () => textPage('Terms & Conditions', terms));
app.get('/cancellation-policy/', () => textPage('Cancellation Policy', cancellationPolicy));
app.get('/privacy/', () => textPage('Privacy Policy', privacy));
app.get('/robots.txt', (c) => c.text(`User-agent: *\nDisallow: /admin/\nDisallow: /book/\nSitemap: ${site(c)}/sitemap.xml\n`));
app.get('/sitemap.xml', async (c) => {
  const trips = await db.tripsPublished(c.env.DB);
  const urls = ['/', '/trips/', ...trips.map((t) => `/trips/${t.slug}/`), '/terms/', '/cancellation-policy/', '/privacy/'];
  return c.body(`<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${urls.map((u) => `<url><loc>${escape(site(c) + u)}</loc></url>`).join('')}</urlset>`, 200, { 'Content-Type': 'application/xml' });
});
// Old WordPress addresses → new pages
app.get('/customer-login/*', (c) => c.redirect('/trips/', 302));
app.get('/traveler-portal/*', (c) => c.redirect('/trips/', 302));

// Images not yet copied into /public/images fall back to the old WordPress uploads (until cutover).
app.get('/images/:name', async (c) => {
  const base = c.env.LEGACY_IMAGE_BASE;
  if (base) return c.redirect(base.replace(/\/$/, '') + '/' + encodeURIComponent(c.req.param('name')), 302);
  return c.notFound();
});

// ---------- booking ----------
async function loadBookable(c: C) {
  const trip = await db.tripBySlug(c.env.DB, c.req.param('slug')!);
  if (!trip || trip.status !== 'published') return null;
  const pkgs = await packagesWithSeats(c.env, trip.id);
  if (!pkgs.some((p) => p.left === null || p.left > 0)) return { trip, pkgs, open: false as const };
  return { trip, pkgs, open: true as const };
}

app.get('/book/:slug/', async (c) => {
  const b = await loadBookable(c);
  if (!b) return notFound();
  if (!b.open) return c.redirect(`/trips/${b.trip.slug}/`, 302);
  return bookPage(b.trip, b.pkgs, taxBp(c.env), { package_id: c.req.query('package') });
});

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const clean = (v: unknown, max: number) => String(v ?? '').replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, max);

app.post('/book/:slug/', async (c) => {
  const b = await loadBookable(c);
  if (!b) return notFound();
  const f = await c.req.parseBody();
  const n = Number(f.travelers);
  const form: BookForm = {
    package_id: String(f.package_id || ''), travelers: String(f.travelers || '1'), pay_option: f.pay_option === 'full' ? 'full' : 'deposit',
    email: clean(f.email, 120).toLowerCase(), phone: clean(f.phone, 40),
    t: Array.from({ length: 9 }, (_, i) => ({ first_name: clean(f[`t${i}_first_name`], 60), last_name: clean(f[`t${i}_last_name`], 60), email: clean(f[`t${i}_email`], 120).toLowerCase(), phone: clean(f[`t${i}_phone`], 40) })),
  };
  const fail = (msg: string, status = 400) => { const r = bookPage(b.trip, b.pkgs, taxBp(c.env), form, msg); return new Response(r.body, { status, headers: r.headers }); };

  if (f.website) return c.text('Bad request', 400); // spam trap
  if (!b.open) return fail('This trip is fully booked.', 409);
  const chosen = b.pkgs.find((p) => String(p.pkg.id) === form.package_id);
  if (!chosen) return fail('Please choose a package.');
  if (!Number.isInteger(n) || n < 1 || n > 9) return fail('Please choose between 1 and 9 travelers.');
  if (chosen.left !== null && n > chosen.left) return fail(`Only ${chosen.left} seat${chosen.left === 1 ? '' : 's'} left in this package.`, 409);
  const travelers = form.t!.slice(0, n) as db.TravelerInput[];
  if (travelers.some((t) => !t.first_name || !t.last_name)) return fail('Please enter the first and last name of every traveler, as on their passport.');
  if (travelers.some((t) => t.email && !EMAIL_RE.test(t.email))) return fail('One of the traveler email addresses is not valid.');
  if (!EMAIL_RE.test(form.email!)) return fail('Please enter a valid email address.');
  if (form.phone!.replace(/\D/g, '').length < 7) return fail('Please enter a phone or WhatsApp number.');
  if (f.agree !== '1') return fail('Please agree to the Terms and the Cancellation Policy.');

  const s = stripe(c.env);
  if (!s) return fail('Online payment is not available right now. Please contact us to book.', 503);
  const env = s.environment;
  const q = quote(chosen.pkg, n, taxBp(c.env));
  const lead = { name: `${travelers[0].first_name} ${travelers[0].last_name}`, email: form.email!, phone: form.phone };
  const res = await db.createReservation(c.env.DB, { trip: b.trip, pkg: chosen.pkg, quote: q, env, payOption: form.pay_option as 'deposit' | 'full', lead, travelers });
  const amount = form.pay_option === 'full' ? q.total_cents : q.deposit_cents;
  try {
    const session = await s.createCheckoutSession({
      amount_cents: amount,
      product: `${b.trip.title} — ${form.pay_option === 'full' ? 'payment in full' : 'deposit'}`,
      description: `Reservation ${res.code} · ${chosen.pkg.name} · ${n} traveler${n === 1 ? '' : 's'}`,
      email: lead.email,
      success_url: `${site(c)}/book/done?session_id={CHECKOUT_SESSION_ID}`,
      cancel_url: `${site(c)}/book/cancelled?code=${res.code}`,
      metadata: { reservation_code: res.code, kind: 'initial', site: 'globaltradetravel' },
      idempotencyKey: `${res.code}-initial`,
    });
    await c.env.DB.prepare('INSERT INTO payments (reservation_id, kind, amount_cents, environment, stripe_session_id) VALUES (?,?,?,?,?)')
      .bind(res.id, 'initial', amount, env, session.id).run();
    return c.redirect(session.url, 303);
  } catch (err) {
    await c.env.DB.prepare("UPDATE reservations SET status='expired', notes='Stripe checkout could not start' WHERE id=?").bind(res.id).run();
    await db.log(c.env.DB, 'system', 'checkout_failed', res.code, String(err).slice(0, 300));
    return fail('We could not start the secure payment. Please try again in a minute, or contact us.', 502);
  }
});

async function afterPaid(c: C, r: db.Reservation) {
  const trip = await c.env.DB.prepare('SELECT * FROM trips WHERE id=?').bind(r.trip_id).first<db.Trip>();
  const title = trip?.title || 'your trip';
  const rows = [
    ['Reservation', r.code], ['Trip', title], ['Travelers', String(r.travelers_count)],
    ['Total', money(r.total_cents)], ['Paid', money(r.paid_cents)], ['Remaining balance', money(r.total_cents - r.paid_cents)],
  ].map(([k, v]) => `<tr><td style="padding:6px 0;color:#5a6475">${escape(k)}</td><td style="padding:6px 0;text-align:right;font-weight:700">${escape(v)}</td></tr>`).join('');
  const body = `<p>Hi ${escape(r.lead_name.split(' ')[0])},</p><p>Thank you for booking with Global Trade Travel. We received your payment and your seat is reserved.</p>
<table role="presentation" width="100%" style="border-collapse:collapse;margin:14px 0">${rows}</table>
<p>Our team will contact you within one business day with your next steps, including which travel documents we need.</p>`;
  await sendMail(c.env, r.lead_email, `Booking confirmed — ${title} (${r.code})`, emailFrame(c.env, 'Your booking is confirmed', body, trip ? { label: 'View your trip', url: `${site(c)}/trips/${trip.slug}/` } : undefined));
  if (c.env.STAFF_EMAIL) await sendMail(c.env, c.env.STAFF_EMAIL, `${r.environment === 'test' ? '[TEST] ' : ''}New booking ${r.code} — ${title}`,
    emailFrame(c.env, 'New booking', `<p>${escape(r.lead_name)} (${escape(r.lead_email)}) booked ${escape(title)}.</p><table role="presentation" width="100%">${rows}</table>`, { label: 'Open in GTT Manager', url: `${site(c)}/admin/reservations/${r.code}` }), r.lead_email);
}

app.get('/book/done', async (c) => {
  const id = c.req.query('session_id') || '';
  const s = stripe(c.env);
  if (!/^cs_(test|live)_[A-Za-z0-9]+$/.test(id) || !s) return notFound();
  const pay = await c.env.DB.prepare('SELECT reservation_id FROM payments WHERE stripe_session_id=?').bind(id).first<{ reservation_id: number }>();
  if (!pay) return notFound();
  let session: any;
  try { session = await s.retrieveSession(id); } catch { session = null; }
  if (session) {
    const out = await db.settleSession(c.env.DB, session, s.environment);
    if (out.newlyPaid && out.reservation) c.executionCtx.waitUntil(afterPaid(c, out.reservation));
  }
  const r = await c.env.DB.prepare('SELECT * FROM reservations WHERE id=?').bind(pay.reservation_id).first<db.Reservation>();
  const trip = await c.env.DB.prepare('SELECT * FROM trips WHERE id=?').bind(r!.trip_id).first<db.Trip>();
  const resp = confirmationPage(r!, trip!, r!.paid_cents > 0 ? 'paid' : 'processing');
  resp.headers.set('Cache-Control', 'no-store');
  return resp;
});

app.get('/book/cancelled', async (c) => {
  const code = c.req.query('code') || '';
  const r = await c.env.DB.prepare('SELECT * FROM reservations WHERE code=?').bind(code).first<db.Reservation>();
  if (!r) return c.redirect('/trips/', 302);
  const trip = await c.env.DB.prepare('SELECT * FROM trips WHERE id=?').bind(r.trip_id).first<db.Trip>();
  return cancelledCheckoutPage(trip!, r.code);
});

// ---------- Stripe webhook ----------
app.post('/stripe/webhook', async (c) => {
  const s = stripe(c.env);
  if (!s || !c.env.STRIPE_WEBHOOK_SECRET) return c.text('Not configured', 503);
  const payload = await c.req.text();
  let event: any;
  try { event = await verifyWebhook(payload, c.req.header('Stripe-Signature') ?? null, c.env.STRIPE_WEBHOOK_SECRET); }
  catch (e) { return c.text(String((e as Error).message), 400); }

  const env = s.environment;
  if ((event.livemode ? 'live' : 'test') !== env) {
    // A test event reaching live keys (or the reverse) is never applied.
    await db.log(c.env.DB, 'stripe', 'event_ignored_env', event.id, `${event.type} livemode=${event.livemode}`);
    return c.json({ ignored: 'environment' });
  }
  const seen = await c.env.DB.prepare('SELECT 1 FROM stripe_events WHERE id=?').bind(event.id).first();
  if (seen) return c.json({ duplicate: true });

  const obj = event.data?.object || {};
  switch (event.type) {
    case 'checkout.session.completed':
    case 'checkout.session.async_payment_succeeded': {
      // Re-read the session from Stripe rather than trusting the event body.
      const session = await s.retrieveSession(obj.id);
      const out = await db.settleSession(c.env.DB, session, env);
      if (out.newlyPaid && out.reservation) c.executionCtx.waitUntil(afterPaid(c, out.reservation));
      if (!out.ok && out.reason !== 'not paid yet' && out.reason !== 'unknown session') await db.log(c.env.DB, 'stripe', 'settle_rejected', obj.id, out.reason || null);
      break;
    }
    case 'checkout.session.async_payment_failed':
      await c.env.DB.prepare("UPDATE payments SET status='failed' WHERE stripe_session_id=? AND status='pending'").bind(obj.id).run();
      break;
    case 'checkout.session.expired': {
      const pay = await c.env.DB.prepare("SELECT reservation_id FROM payments WHERE stripe_session_id=?").bind(obj.id).first<{ reservation_id: number }>();
      if (pay) await c.env.DB.batch([
        c.env.DB.prepare("UPDATE payments SET status='expired' WHERE stripe_session_id=? AND status='pending'").bind(obj.id),
        c.env.DB.prepare("UPDATE reservations SET status='expired', updated_at=strftime('%Y-%m-%dT%H:%M:%SZ','now') WHERE id=? AND status='pending_payment' AND paid_cents=0").bind(pay.reservation_id),
      ]);
      break;
    }
    case 'charge.refunded': {
      const pi = typeof obj.payment_intent === 'string' ? obj.payment_intent : obj.payment_intent?.id;
      const pay = pi ? await c.env.DB.prepare('SELECT * FROM payments WHERE stripe_payment_intent=?').bind(pi).first<any>() : null;
      if (pay) {
        const refunded = Math.min(Number(obj.amount_refunded) || 0, pay.amount_cents);
        await c.env.DB.batch([
          c.env.DB.prepare('UPDATE payments SET refunded_cents=?, status=? WHERE id=?').bind(refunded, refunded >= pay.amount_cents ? 'refunded' : 'partially_refunded', pay.id),
          db.recomputeStmt(c.env.DB, pay.reservation_id),
        ]);
        const r = await c.env.DB.prepare('SELECT code FROM reservations WHERE id=?').bind(pay.reservation_id).first<{ code: string }>();
        await db.log(c.env.DB, 'stripe', 'refund_recorded', r?.code ?? null, `${refunded} cents on ${pi}`);
      }
      break;
    }
  }
  await c.env.DB.prepare('INSERT OR IGNORE INTO stripe_events (id, type, environment) VALUES (?,?,?)').bind(event.id, event.type, env).run();
  return c.json({ received: true });
});

// ---------- staff admin ----------
app.get('/admin/login', (c) => admin.loginPage());
app.post('/admin/login', async (c) => {
  const f = await c.req.parseBody();
  if (!c.env.SESSION_SECRET || !(await passwordMatches(String(f.password || ''), c.env.ADMIN_PASSWORD))) {
    await new Promise((r) => setTimeout(r, 600));
    return admin.loginPage('That password is not correct.');
  }
  await db.log(c.env.DB, 'staff', 'login', null, c.req.header('CF-Connecting-IP') || null);
  return new Response(null, { status: 303, headers: { Location: '/admin/', 'Set-Cookie': await makeSessionCookie(c.env.SESSION_SECRET) } });
});
app.post('/admin/logout', () => new Response(null, { status: 303, headers: { Location: '/admin/login', 'Set-Cookie': clearSessionCookie } }));

app.use('/admin/*', async (c, next) => {
  if (c.req.path === '/admin/login') return next();
  if (!(await isStaff(c.req.header('Cookie'), c.env.SESSION_SECRET))) return c.redirect('/admin/login', 302);
  await next();
  c.res.headers.set('Cache-Control', 'no-store');
});
app.get('/admin', (c) => c.redirect('/admin/', 301));

type ResRow = db.Reservation & { trip_title: string };
app.get('/admin/', async (c) => {
  const k = await c.env.DB.prepare(`SELECT
      COALESCE(SUM(CASE WHEN environment='live' THEN paid_cents END),0) AS live_collected,
      COALESCE(SUM(CASE WHEN environment='live' AND status IN ('deposit_paid','paid_in_full') THEN total_cents - paid_cents END),0) AS live_outstanding,
      COALESCE(SUM(CASE WHEN environment='live' AND status IN ('deposit_paid','paid_in_full') THEN 1 END),0) AS active,
      COALESCE(SUM(CASE WHEN status='pending_payment' AND created_at > strftime('%Y-%m-%dT%H:%M:%SZ','now','-1 day') THEN 1 END),0) AS pending
    FROM reservations`).first<any>();
  const recent = (await c.env.DB.prepare(`SELECT r.*, t.title AS trip_title FROM reservations r JOIN trips t ON t.id=r.trip_id ORDER BY r.id DESC LIMIT 15`).all<ResRow>()).results;
  let envNow = '';
  try { envNow = c.env.STRIPE_SECRET_KEY ? stripeEnv(c.env.STRIPE_SECRET_KEY) : ''; } catch { envNow = ''; }
  return admin.dashboard(k, recent, envNow, c.req.query('msg'));
});

app.get('/admin/reservations', async (c) => {
  const env = c.req.query('env') === 'test' ? 'test' : 'live';
  const status = c.req.query('status') || '';
  const rows = (await c.env.DB.prepare(`SELECT r.*, t.title AS trip_title FROM reservations r JOIN trips t ON t.id=r.trip_id
      WHERE r.environment=? ${status ? 'AND r.status=?' : ''} ORDER BY r.id DESC LIMIT 500`).bind(...(status ? [env, status] : [env])).all<ResRow>()).results;
  return admin.reservationsPage(rows, { env, status });
});

app.get('/admin/reservations/:code', async (c) => {
  const r = await c.env.DB.prepare('SELECT * FROM reservations WHERE code=?').bind(c.req.param('code')).first<db.Reservation>();
  if (!r) return c.notFound();
  const [trip, pkg, tr, pays, audit] = await Promise.all([
    c.env.DB.prepare('SELECT * FROM trips WHERE id=?').bind(r.trip_id).first<db.Trip>(),
    c.env.DB.prepare('SELECT * FROM packages WHERE id=?').bind(r.package_id).first<db.Package>(),
    c.env.DB.prepare('SELECT * FROM travelers WHERE reservation_id=? ORDER BY position').bind(r.id).all(),
    c.env.DB.prepare('SELECT * FROM payments WHERE reservation_id=? ORDER BY id').bind(r.id).all(),
    c.env.DB.prepare('SELECT * FROM audit_log WHERE ref=? ORDER BY id DESC LIMIT 100').bind(r.code).all(),
  ]);
  return admin.reservationDetail(r, trip!, pkg, tr.results, pays.results, audit.results, c.req.query('msg'));
});

app.post('/admin/reservations/:code/cancel', async (c) => {
  const code = c.req.param('code');
  await c.env.DB.prepare("UPDATE reservations SET status='cancelled', updated_at=strftime('%Y-%m-%dT%H:%M:%SZ','now') WHERE code=?").bind(code).run();
  await db.log(c.env.DB, 'staff', 'reservation_cancelled', code, null);
  return c.redirect(`/admin/reservations/${code}?msg=${encodeURIComponent('Reservation marked as cancelled.')}`, 303);
});

app.get('/admin/trips', async (c) => {
  const trips = (await c.env.DB.prepare('SELECT t.*, (SELECT COUNT(*) FROM packages p WHERE p.trip_id=t.id) AS pkgs FROM trips t ORDER BY sort, id').all<db.Trip & { pkgs: number }>()).results;
  return admin.tripsAdmin(trips, c.req.query('msg'));
});
app.get('/admin/trips/new', () => admin.tripForm(null, []));

function tripFields(f: Record<string, any>) {
  const lines = (s: unknown) => String(s ?? '').split(/\r?\n/).map((x) => x.trim()).filter(Boolean);
  const itinerary = lines(f.itinerary).map((l) => { const [day, title, ...rest] = l.split('|').map((x) => x.trim()); return { day: day || '', title: title || '', body: rest.join(' | ') }; });
  const date = (s: unknown) => (/^\d{4}-\d{2}-\d{2}$/.test(String(s)) ? String(s) : null);
  return {
    title: clean(f.title, 120), slug: clean(f.slug, 80).toLowerCase(), season: clean(f.season, 40) || null, location: clean(f.location, 80) || null,
    start_date: date(f.start_date), end_date: date(f.end_date), summary: clean(f.summary, 300) || null, tags: clean(f.tags, 120) || null,
    overview: String(f.overview ?? '').trim() || null, itinerary: JSON.stringify(itinerary), included: JSON.stringify(lines(f.included)), excluded: JSON.stringify(lines(f.excluded)),
    hotel: String(f.hotel ?? '').trim() || null, transportation: String(f.transportation ?? '').trim() || null, policies: String(f.policies ?? '').trim() || null,
    image: clean(f.image, 120).replace(/[^A-Za-z0-9._-]/g, '') || null, status: ['draft', 'published', 'closed'].includes(String(f.status)) ? String(f.status) : 'draft',
    sort: Number.parseInt(String(f.sort), 10) || 0,
  };
}
function tripError(t: ReturnType<typeof tripFields>): string | null {
  if (!t.title) return 'Please enter a title.';
  if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(t.slug)) return 'The web address may only use lowercase letters, numbers and dashes.';
  if (t.start_date && t.end_date && t.end_date < t.start_date) return 'The end date is before the start date.';
  return null;
}

app.post('/admin/trips/new', async (c) => {
  const t = tripFields(await c.req.parseBody());
  const err = tripError(t);
  if (err) return admin.tripForm(t as any, [], err);
  try {
    const row = await c.env.DB.prepare(`INSERT INTO trips (title, slug, season, location, start_date, end_date, summary, tags, overview, itinerary, included, excluded, hotel, transportation, policies, image, status, sort)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?) RETURNING id`).bind(t.title, t.slug, t.season, t.location, t.start_date, t.end_date, t.summary, t.tags, t.overview, t.itinerary, t.included, t.excluded, t.hotel, t.transportation, t.policies, t.image, t.status, t.sort).first<{ id: number }>();
    await db.log(c.env.DB, 'staff', 'trip_created', t.slug, null);
    return c.redirect(`/admin/trips/${row!.id}?msg=${encodeURIComponent('Trip created. Now add a package with its price.')}`, 303);
  } catch (e) {
    return admin.tripForm(t as any, [], String(e).includes('UNIQUE') ? 'Another trip already uses that web address.' : 'Could not save the trip.');
  }
});

app.get('/admin/trips/:id', async (c) => {
  const trip = await c.env.DB.prepare('SELECT * FROM trips WHERE id=?').bind(Number(c.req.param('id'))).first<db.Trip>();
  if (!trip) return c.notFound();
  return admin.tripForm(trip, await db.packagesFor(c.env.DB, trip.id, false), undefined, c.req.query('msg'));
});

app.post('/admin/trips/:id', async (c) => {
  const id = Number(c.req.param('id'));
  const t = tripFields(await c.req.parseBody());
  const err = tripError(t);
  if (err) return admin.tripForm({ ...(t as any), id }, await db.packagesFor(c.env.DB, id, false), err);
  try {
    await c.env.DB.prepare(`UPDATE trips SET title=?, slug=?, season=?, location=?, start_date=?, end_date=?, summary=?, tags=?, overview=?, itinerary=?, included=?, excluded=?, hotel=?, transportation=?, policies=?, image=?, status=?, sort=?, updated_at=strftime('%Y-%m-%dT%H:%M:%SZ','now') WHERE id=?`)
      .bind(t.title, t.slug, t.season, t.location, t.start_date, t.end_date, t.summary, t.tags, t.overview, t.itinerary, t.included, t.excluded, t.hotel, t.transportation, t.policies, t.image, t.status, t.sort, id).run();
  } catch (e) {
    return admin.tripForm({ ...(t as any), id }, await db.packagesFor(c.env.DB, id, false), String(e).includes('UNIQUE') ? 'Another trip already uses that web address.' : 'Could not save the trip.');
  }
  await db.log(c.env.DB, 'staff', 'trip_updated', t.slug, null);
  return c.redirect(`/admin/trips/${id}?msg=${encodeURIComponent('Trip saved.')}`, 303);
});

app.post('/admin/trips/:id/packages/:pid?', async (c) => {
  const tripId = Number(c.req.param('id'));
  const pid = c.req.param('pid') ? Number(c.req.param('pid')) : null;
  const f = await c.req.parseBody();
  const price = parseMoney(String(f.price ?? '')), discount = parseMoney(String(f.discount ?? '0')), services = parseMoney(String(f.services ?? '0'));
  const dep = Number(f.deposit_pct), cap = String(f.capacity ?? '').trim() === '' ? null : Number(f.capacity);
  const name = clean(f.name, 80);
  const back = async (msg: string) => admin.tripForm(await c.env.DB.prepare('SELECT * FROM trips WHERE id=?').bind(tripId).first<db.Trip>(), await db.packagesFor(c.env.DB, tripId, false), msg);
  if (!name) return back('Please give the package a name.');
  if (price == null || price <= 0) return back('Please enter a valid price, for example 9500 or 9,500.00.');
  if (discount == null || discount > price) return back('The discount must be a valid amount no bigger than the price.');
  if (services == null) return back('Please enter a valid services amount.');
  if (!Number.isInteger(dep) || dep < 1 || dep > 100) return back('Deposit % must be between 1 and 100.');
  if (cap !== null && (!Number.isInteger(cap) || cap < 0)) return back('Seats must be a whole number, or blank for unlimited.');
  const vals = [name, clean(f.description, 200) || null, price, discount, services, dep, cap, f.active === '1' ? 1 : 0];
  if (pid) await c.env.DB.prepare('UPDATE packages SET name=?, description=?, price_cents=?, discount_cents=?, services_cents=?, deposit_pct=?, capacity=?, active=? WHERE id=? AND trip_id=?').bind(...vals, pid, tripId).run();
  else await c.env.DB.prepare('INSERT INTO packages (name, description, price_cents, discount_cents, services_cents, deposit_pct, capacity, active, trip_id) VALUES (?,?,?,?,?,?,?,?,?)').bind(...vals, tripId).run();
  await db.log(c.env.DB, 'staff', pid ? 'package_updated' : 'package_created', String(tripId), `${name} ${price}`);
  return c.redirect(`/admin/trips/${tripId}?msg=${encodeURIComponent('Package saved.')}`, 303);
});

app.notFound(() => notFound());
app.onError((err, c) => {
  console.error(err);
  return c.text('Something went wrong. Please try again, or email business@globaltradetravel.com.', 500);
});

export default app;
