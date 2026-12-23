import { Hono } from 'hono';
import { verifyWebhook } from './stripe';
import { quote, validAirports } from './pricing';
import { DEPOSIT_OPTIONS } from './finance';
import * as db from './db';
import { homePage, tripsPage, tripDetailPage, textPage, notFound, type TripCard } from './views/public';
import { bookPage, confirmationPage, cancelledCheckoutPage, type BookForm } from './views/book';
import { travelerCookie } from './auth';
import { sniff } from './docs';
import { escape } from './views/html';
import { cancellationPolicy, terms, privacy } from './policies';
import { type Bindings, type Env, type C, taxBp, feeBp, stripe, site, EMAIL_RE, clean, afterPaid, startCheckout } from './lib';
import portal from './routes/portal';
import adminRoutes from './routes/admin';
import { runDaily } from './cron';
import { completeSetup } from './autopay';

const app = new Hono<Env>();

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

// www → main address (keeps one canonical site for search engines and sign-in cookies).
app.use('*', async (c, next) => {
  const u = new URL(c.req.url);
  if (u.hostname === 'www.globaltradetravel.com') { u.hostname = 'globaltradetravel.com'; return c.redirect(u.toString(), 301); }
  await next();
});

// Same-origin check for every form POST except the Stripe webhook.
app.use('*', async (c, next) => {
  if (c.req.method === 'POST' && !c.req.path.startsWith('/stripe/') && c.req.path !== '/_import-image') {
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
    return { trip, from, bookable: !trip.cancelled && trip.status === 'published' && pkgs.length > 0 && db.bookingWindowOpen(trip) };
  }));
}

const packagesWithSeats = (e: Bindings, tripId: number) => db.packagesWithSeats(e.DB, tripId);

app.get('/', async (c) => homePage(await cards(c.env)));
app.get('/trips', (c) => c.redirect('/trips/', 301));
app.get('/trips/', async (c) => tripsPage(await cards(c.env)));
app.get('/trips/:slug', (c) => c.redirect(`/trips/${c.req.param('slug')}/`, 301));
app.get('/trips/:slug/', async (c) => {
  const trip = await db.tripBySlug(c.env.DB, c.req.param('slug'));
  if (!trip || trip.status === 'draft') return notFound();
  return tripDetailPage(trip, await packagesWithSeats(c.env, trip.id), taxBp(c.env), feeBp(c.env));
});
app.get('/terms/', () => textPage('Terms & Conditions', terms));
app.get('/cancellation-policy/', () => textPage('Cancellation & Transfer Policy', cancellationPolicy));
app.get('/privacy/', () => textPage('Privacy Policy', privacy));
app.get('/robots.txt', (c) => c.text(`User-agent: *\nDisallow: /admin/\nDisallow: /book/\nSitemap: ${site(c)}/sitemap.xml\n`));
app.get('/sitemap.xml', async (c) => {
  const trips = await db.tripsPublished(c.env.DB);
  const urls = ['/', '/trips/', ...trips.map((t) => `/trips/${t.slug}/`), '/terms/', '/cancellation-policy/', '/privacy/'];
  return c.body(`<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${urls.map((u) => `<url><loc>${escape(site(c) + u)}</loc></url>`).join('')}</urlset>`, 200, { 'Content-Type': 'application/xml' });
});
// One-time photo import from the old WordPress site (enabled only while the IMPORT_TOKEN secret exists).
app.post('/_import-image', async (c) => {
  const token = c.env.IMPORT_TOKEN;
  if (!token || c.req.query('token') !== token) return c.text('Not found', 404);
  const name = (c.req.query('name') || '').replace(/[^A-Za-z0-9._-]/g, '');
  const bytes = new Uint8Array(await c.req.arrayBuffer());
  const mime = sniff(bytes);
  const cors = { 'Access-Control-Allow-Origin': '*' };
  if (!name || !mime || !mime.startsWith('image/') || bytes.length > 10 * 1024 * 1024) return c.text('Bad image', 400, cors);
  const CH = 900 * 1024; const parts: Uint8Array[] = [];
  for (let i = 0; i < bytes.length; i += CH) parts.push(bytes.slice(i, i + CH));
  await c.env.DB.batch([
    c.env.DB.prepare('DELETE FROM site_image_chunks WHERE name=?').bind(name),
    ...parts.map((p, i) => c.env.DB.prepare('INSERT INTO site_image_chunks (name, seq, data) VALUES (?,?,?)').bind(name, i, p)),
    c.env.DB.prepare("INSERT INTO site_images (name, mime, size_bytes, chunks, updated_at) VALUES (?,?,?,?,strftime('%Y-%m-%dT%H:%M:%SZ','now')) ON CONFLICT(name) DO UPDATE SET mime=excluded.mime, size_bytes=excluded.size_bytes, chunks=excluded.chunks, updated_at=excluded.updated_at").bind(name, mime, bytes.length, parts.length),
  ]);
  return c.text(`saved ${name} ${bytes.length}`, 200, cors);
});

// Old WordPress addresses → new pages
app.get('/customer-login/*', (c) => c.redirect('/portal/login', 301));
app.get('/traveler-portal/*', (c) => c.redirect('/portal/', 301));

// Images not yet copied into /public/images fall back to the old WordPress uploads (until cutover).
app.get('/images/:name', async (c) => {
  const name = c.req.param('name');
  const meta = await c.env.DB.prepare('SELECT mime, size_bytes, updated_at FROM site_images WHERE name=?').bind(name).first<{ mime: string; size_bytes: number; updated_at: string }>();
  if (meta) {
    const etag = `"${meta.size_bytes}-${meta.updated_at}"`;
    if (c.req.header('If-None-Match') === etag) return new Response(null, { status: 304, headers: { ETag: etag } });
    const rows = (await c.env.DB.prepare('SELECT data FROM site_image_chunks WHERE name=? ORDER BY seq').bind(name).all<{ data: ArrayBuffer | number[] }>()).results;
    const parts = rows.map((r) => (r.data instanceof ArrayBuffer ? new Uint8Array(r.data) : new Uint8Array(r.data as number[])));
    const out = new Uint8Array(parts.reduce((n, a) => n + a.length, 0)); let o = 0; for (const a of parts) { out.set(a, o); o += a.length; }
    return new Response(out, { headers: { 'Content-Type': meta.mime, 'Cache-Control': 'public, max-age=86400', ETag: etag, 'X-Content-Type-Options': 'nosniff' } });
  }
  const base = c.env.LEGACY_IMAGE_BASE;
  if (base) return c.redirect(base.replace(/\/$/, '') + '/' + encodeURIComponent(c.req.param('name')), 302);
  return c.notFound();
});

// ---------- booking ----------
async function loadBookable(c: C) {
  const trip = await db.tripBySlug(c.env.DB, c.req.param('slug')!);
  if (!trip || trip.status !== 'published' || trip.cancelled) return null;
  const pkgs = await packagesWithSeats(c.env, trip.id);
  if (!db.bookingWindowOpen(trip) || !pkgs.some((p) => p.left === null || p.left > 0)) return { trip, pkgs, open: false as const };
  return { trip, pkgs, open: true as const };
}

app.get('/book/:slug/', async (c) => {
  const b = await loadBookable(c);
  if (!b) return notFound();
  if (!b.open) return c.redirect(`/trips/${b.trip.slug}/`, 302);
  return bookPage(b.trip, b.pkgs, taxBp(c.env), feeBp(c.env), { package_id: c.req.query('package') });
});


app.post('/book/:slug/', async (c) => {
  const b = await loadBookable(c);
  if (!b) return notFound();
  const f = await c.req.parseBody();
  const n = Number(f.travelers);
  const form: BookForm = {
    package_id: String(f.package_id || ''), travelers: String(f.travelers || '1'), pay_option: f.pay_option === 'full' ? 'full' : 'deposit',
    deposit_pct: String(f.deposit_pct || '25'),
    email: clean(f.email, 120).toLowerCase(), phone: clean(f.phone, 40),
    t: Array.from({ length: 9 }, (_, i) => ({
      first_name: clean(f[`t${i}_first_name`], 60), last_name: clean(f[`t${i}_last_name`], 60), email: clean(f[`t${i}_email`], 120).toLowerCase(), phone: clean(f[`t${i}_phone`], 40),
      visa: b.trip.visa_service_cents != null && f[`t${i}_visa`] === '1',
      flight: b.trip.flight_cents != null && f[`t${i}_flight`] === '1',
      airports: [1, 2, 3].map((k) => clean(f[`t${i}_airport${k}`], 8).toUpperCase()).filter(Boolean),
    })),
  };
  const fail = (msg: string, status = 400) => { const r = bookPage(b.trip, b.pkgs, taxBp(c.env), feeBp(c.env), form, msg); return new Response(r.body, { status, headers: r.headers }); };

  if (f.website) return c.text('Bad request', 400); // spam trap
  if (!b.open) return fail(db.bookingWindowOpen(b.trip) ? 'This trip is fully booked.' : `Online booking for this trip closed ${db.BOOKING_CLOSES_DAYS} days before departure. Please contact us.`, 409);
  const chosen = b.pkgs.find((p) => String(p.pkg.id) === form.package_id);
  if (!chosen) return fail('Please choose a package.');
  if (!Number.isInteger(n) || n < 1 || n > 9) return fail('Please choose between 1 and 9 travelers.');
  if (chosen.left !== null && n > chosen.left) return fail(`Only ${chosen.left} seat${chosen.left === 1 ? '' : 's'} left in this package.`, 409);
  const travelers = form.t!.slice(0, n) as db.TravelerInput[];
  if (travelers.some((t) => !t.first_name || !t.last_name)) return fail('Please enter the first and last name of every traveler, as on their passport.');
  if (travelers.some((t) => t.email && !EMAIL_RE.test(t.email))) return fail('One of the traveler email addresses is not valid.');
  const noAirports = travelers.findIndex((t) => t.flight && !validAirports(t.airports || []));
  if (noAirports >= 0) return fail(`Please choose 3 different preferred airports for ${travelers[noAirports].first_name || 'traveler ' + (noAirports + 1)}'s flight.`);
  if (!EMAIL_RE.test(form.email!)) return fail('Please enter a valid email address.');
  if (form.phone!.replace(/\D/g, '').length < 7) return fail('Please enter a phone or WhatsApp number.');
  if (f.agree !== '1') return fail('Please agree to the Terms and the Cancellation Policy.');

  const s = stripe(c.env);
  if (!s) return fail('Online payment is not available right now. Please contact us to book.', 503);
  const env = s.environment;
  const depositPct = Number(form.deposit_pct);
  if (form.pay_option === 'deposit' && !(DEPOSIT_OPTIONS as readonly number[]).includes(depositPct)) return fail('Please choose a deposit of 10%, 15%, 25% or 50%.');
  const q = quote({ ...chosen.pkg, deposit_pct: form.pay_option === 'deposit' ? depositPct : 25 }, n, taxBp(c.env), {
    visa_unit_cents: b.trip.visa_service_cents ?? 0, visa_count: travelers.filter((t) => t.visa).length,
    flight_unit_cents: b.trip.flight_cents ?? 0, flight_count: travelers.filter((t) => t.flight).length,
  }, feeBp(c.env));
  const lead = { name: `${travelers[0].first_name} ${travelers[0].last_name}`, email: form.email!, phone: form.phone };
  const res = await db.createReservation(c.env.DB, { trip: b.trip, pkg: chosen.pkg, quote: q, env, payOption: form.pay_option as 'deposit' | 'full', lead, travelers });
  const amount = form.pay_option === 'full' ? q.total_cents : q.deposit_cents;
  try {
    const session = await startCheckout(c, res, b.trip.title, 'initial', amount, '/book/done', `/book/cancelled?code=${res.code}`);
    return c.redirect(session.url, 303);
  } catch (err) {
    await c.env.DB.prepare("UPDATE reservations SET status='expired', notes='Stripe checkout could not start' WHERE id=?").bind(res.id).run();
    await db.log(c.env.DB, 'system', 'checkout_failed', res.code, String(err).slice(0, 300));
    return fail('We could not start the secure payment. Please try again in a minute, or contact us.', 502);
  }
});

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
    if (out.newlyPaid && out.reservation && out.payment) c.executionCtx.waitUntil(afterPaid(c.env, site(c), out.reservation, out.payment));
  }
  const r = (await c.env.DB.prepare('SELECT * FROM reservations WHERE id=?').bind(pay.reservation_id).first<db.Reservation>())!;
  const trip = (await c.env.DB.prepare('SELECT * FROM trips WHERE id=?').bind(r.trip_id).first<db.Trip>())!;
  const resp = confirmationPage(r, trip, r.paid_cents > 0 ? 'paid' : 'processing');
  resp.headers.set('Cache-Control', 'no-store');
  // Just paid on this device: sign the traveler straight into their portal (only shortly after booking).
  if (c.env.SESSION_SECRET && Date.now() - Date.parse(r.created_at) < 24 * 3600 * 1000) resp.headers.append('Set-Cookie', await travelerCookie(c.env.SESSION_SECRET, r.lead_email.toLowerCase()));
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
      if (obj.mode === 'setup') { await completeSetup(c.env, site(c), obj.id); break; } // card saved for automatic payments
      // Re-read the session from Stripe rather than trusting the event body.
      const session = await s.retrieveSession(obj.id);
      const out = await db.settleSession(c.env.DB, session, env);
      if (out.newlyPaid && out.reservation && out.payment) c.executionCtx.waitUntil(afterPaid(c.env, site(c), out.reservation, out.payment));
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
        const delta = refunded - pay.refunded_cents; // Stripe sends the running total; record only what's new
        if (delta > 0) {
          await c.env.DB.batch([
            c.env.DB.prepare('UPDATE payments SET refunded_cents=?, status=? WHERE id=?').bind(refunded, refunded >= pay.amount_cents ? 'refunded' : 'partially_refunded', pay.id),
            c.env.DB.prepare("INSERT INTO refunds (reservation_id, payment_id, amount_cents, method, environment, reference, recorded_by) VALUES (?,?,?,'stripe',?,?,'stripe')").bind(pay.reservation_id, pay.id, delta, env, String(obj.id || pi)),
            db.recomputeStmt(c.env.DB, pay.reservation_id),
          ]);
          const r = await c.env.DB.prepare('SELECT code FROM reservations WHERE id=?').bind(pay.reservation_id).first<{ code: string }>();
          await db.log(c.env.DB, 'stripe', 'refund_recorded', r?.code ?? null, `${delta} cents on ${pi}`);
        }
      }
      break;
    }
  }
  await c.env.DB.prepare('INSERT OR IGNORE INTO stripe_events (id, type, environment) VALUES (?,?,?)').bind(event.id, event.type, env).run();
  return c.json({ received: true });
});

// ---------- Traveler Portal and staff area ----------
// "/portal/" and "/admin/" are the home pages of the two areas (sub-apps serve them at "/portal" and "/admin").
app.on(['GET', 'POST'], ['/portal/', '/admin/'], (c) => app.fetch(new Request(new URL(c.req.path.slice(0, -1) + new URL(c.req.url).search, c.req.url), c.req.raw), c.env, c.executionCtx));
app.route('/portal', portal);
app.route('/admin', adminRoutes);

app.notFound(() => notFound());
app.onError((err, c) => {
  console.error(err);
  return c.text('Something went wrong. Please try again, or email business@globaltradetravel.com.', 500);
});

export default {
  fetch: app.fetch,
  scheduled: (_e: ScheduledController, env: Bindings, ctx: ExecutionContext) => ctx.waitUntil(runDaily(env)),
};
export { app };
