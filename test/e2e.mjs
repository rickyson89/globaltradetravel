// End-to-end checks against `wrangler dev` (port 8787) + test/fake-services.mjs (port 8788).
import { execSync } from 'node:child_process';
import crypto from 'node:crypto';
const B = 'http://127.0.0.1:8787', F = 'http://127.0.0.1:8788', SECRET = 'whsec_localtest';
let pass = 0, fail = 0;
const ok = (c, m) => { if (c) { pass++; } else { fail++; console.log('FAIL:', m); } };
const sql = (q) => JSON.parse(execSync(`npx wrangler d1 execute globaltradetravel --local --json --command ${JSON.stringify(q)}`, { stdio: ['ignore', 'pipe', 'ignore'] }).toString())[0].results;
const form = (o) => new URLSearchParams(o).toString();
const post = (p, o, h = {}) => fetch(B + p, { method: 'POST', redirect: 'manual', headers: { 'Content-Type': 'application/x-www-form-urlencoded', Origin: B, ...h }, body: form(o) });
const sign = (payload, t = Math.floor(Date.now() / 1000), secret = SECRET) => `t=${t},v1=${crypto.createHmac('sha256', secret).update(`${t}.${payload}`).digest('hex')}`;
const hook = (ev, sig) => { const p = JSON.stringify(ev); return fetch(B + '/stripe/webhook', { method: 'POST', headers: { 'Stripe-Signature': sig ?? sign(p), 'Content-Type': 'application/json' }, body: p }); };
const state = async () => (await fetch(F + '/_state')).json();

// --- public pages
let r = await fetch(B + '/'); let h = await r.text();
ok(r.status === 200 && h.includes('Explore the World.') && h.includes('Spring Canton Fair') && h.includes('Fall Canton Fair'), 'home renders trips');
ok(!/\btest\b/i.test(h.replace(/<script[\s\S]*?<\/script>/g, '')), 'home has no "test" wording');
ok((await fetch(B + '/trips/')).status === 200, '/trips/ 200');
ok((await fetch(B + '/trips/nope/')).status === 404, 'unknown trip 404');
r = await fetch(B + '/book/spring-canton-fair-2027/', { redirect: 'manual' }); ok(r.status === 302, 'book redirects when no packages');
ok((await fetch(B + '/robots.txt')).status === 200 && (await (await fetch(B + '/sitemap.xml')).text()).includes('/trips/spring-canton-fair-2027/'), 'robots + sitemap');
for (const p of ['/terms/', '/cancellation-policy/', '/privacy/']) ok((await fetch(B + p)).status === 200, p);
r = await fetch(B + '/'); ok(r.headers.get('x-frame-options') === 'DENY' && r.headers.get('x-content-type-options') === 'nosniff', 'security headers');

// --- admin auth
r = await fetch(B + '/admin/', { redirect: 'manual' }); ok(r.status === 302 && r.headers.get('location').includes('/admin/login'), 'admin requires login');
r = await post('/admin/login', { email: 'business@globaltradetravel.com', password: 'wrong' }); ok(r.status === 401, 'wrong password rejected');
r = await post('/admin/login', { email: 'business@globaltradetravel.com', password: 'local-admin-password' }); ok(r.status === 303, 'login ok');
const cookie = r.headers.get('set-cookie').split(';')[0]; ok(/HttpOnly/.test(r.headers.get('set-cookie')) && /SameSite=Strict/.test(r.headers.get('set-cookie')), 'cookie flags');
ok((await fetch(B + '/admin/', { headers: { Cookie: 'gtt_admin=9999999999.deadbeef' }, redirect: 'manual' })).status === 302, 'forged cookie rejected');
const A = { Cookie: cookie };
const spring = sql("SELECT id FROM trips WHERE slug='spring-canton-fair-2027'")[0].id;
const summer = sql("SELECT id FROM trips WHERE slug='summer-business-trip-2027'")[0].id;
r = await post(`/admin/trips/${spring}`, { title: 'Spring Canton Fair', slug: 'spring-canton-fair-2027', season: 'Spring 2027', location: 'Guangzhou, China', start_date: '2027-04-14', end_date: '2027-04-24', summary: 'Explore thousands of products.', tags: 'Trade fair • Sourcing', overview: 'Overview text', itinerary: 'Day 1 | Arrive | Welcome dinner\nDay 2 | Fair | Phase 1', included: 'Hotel\nVisa assistance', excluded: 'Flights', status: 'published', image: 'Canton-Fair-Entrance-in-Motion.png', sort: '1' }, A);
ok(r.status === 303, 'trip saved');
r = await post(`/admin/trips/${spring}`, { title: 'X', slug: 'Bad Slug!', status: 'published' }, A); ok(r.status === 200 && (await r.text()).includes('lowercase letters'), 'bad slug rejected');
r = await post(`/admin/trips/${spring}/packages`, { name: 'Standard', price: '10,000', discount: '1000', services: '1000', deposit_pct: '25', capacity: '3', active: '1' }, A); ok(r.status === 303, 'package added');
r = await post(`/admin/trips/${spring}/packages`, { name: 'Bad', price: '-5', active: '1' }, A); ok(r.status === 200 && (await r.text()).includes('valid price'), 'bad price rejected');
r = await post(`/admin/trips/${summer}/packages`, { name: 'Summer Std', price: '5000', discount: '0', services: '0', deposit_pct: '25', capacity: '', active: '1' }, A); ok(r.status === 303, 'summer package');
const pkg = sql(`SELECT id FROM packages WHERE trip_id=${spring}`)[0].id;
const spkg = sql(`SELECT id FROM packages WHERE trip_id=${summer}`)[0].id;

h = await (await fetch(B + '/trips/spring-canton-fair-2027/')).text();
ok(h.includes('$9,000') && h.includes('$10,000') && h.includes('deposit from $1,100') && h.includes('Apr 14, 2027'), 'trip page shows price $9,000, deposit from $1,100 (10%), dates');
h = await (await fetch(B + '/')).text(); ok(h.includes('From <strong>$9,000</strong>'), 'home card shows from price');

// --- booking validation
const base = { package_id: String(pkg), travelers: '2', email: 'lead@example.com', phone: '+1 555 123 4567', pay_option: 'deposit', agree: '1',
  t0_first_name: 'Ana', t0_last_name: '<script>alert(1)</script>', t1_first_name: 'Ben', t1_last_name: 'Lee' };
r = await post('/book/spring-canton-fair-2027/', { ...base, agree: '' }); ok(r.status === 400, 'needs agreement');
r = await post('/book/spring-canton-fair-2027/', { ...base, t1_first_name: '' }); ok(r.status === 400, 'needs all traveler names');
r = await post('/book/spring-canton-fair-2027/', { ...base, email: 'nope' }); ok(r.status === 400, 'bad email');
r = await post('/book/spring-canton-fair-2027/', { ...base, travelers: '4', t2_first_name: 'C', t2_last_name: 'D', t3_first_name: 'E', t3_last_name: 'F' }); ok(r.status === 409, 'capacity enforced');
r = await post('/book/spring-canton-fair-2027/', { ...base, package_id: String(spkg) }); ok(r.status === 400, 'package from another trip refused');
r = await post('/book/spring-canton-fair-2027/', { ...base, website: 'spam' }); ok(r.status === 400, 'honeypot');
r = await post('/book/spring-canton-fair-2027/', base, { Origin: 'https://evil.example' }); ok(r.status === 403, 'cross-origin POST refused');
ok(sql('SELECT COUNT(*) n FROM reservations')[0].n === 0, 'no reservation from invalid posts');

// --- booking 1: 2 travelers, deposit
r = await post('/book/spring-canton-fair-2027/', base);
ok(r.status === 303 && r.headers.get('location').startsWith('https://checkout.stripe.test/cs_test_'), 'redirects to Stripe checkout');
let res1 = sql('SELECT * FROM reservations ORDER BY id DESC LIMIT 1')[0];
ok(res1.total_cents === 2200000 && res1.deposit_cents === 550000 && res1.tax_cents === 200000 && res1.subtotal_cents === 2000000, 'pricing 2×($10k−$1k+$1k)+10% = $22,000, deposit $5,500');
ok(res1.status === 'pending_payment' && res1.environment === 'test', 'pending, test env');
let pay1 = sql(`SELECT * FROM payments WHERE reservation_id=${res1.id}`)[0]; ok(pay1.amount_cents === 550000 && pay1.status === 'pending', 'payment row = deposit');
const st0 = await state(); ok(st0.sessions[pay1.stripe_session_id].amount_total === 550000, 'Stripe charged the deposit amount');

h = await (await fetch(B + `/book/done?session_id=${pay1.stripe_session_id}`)).text(); ok(h.includes('confirming your payment'), 'done page before payment = processing');
ok((await fetch(B + '/book/done?session_id=cs_test_unknown')).status === 404, 'unknown session 404');

// --- webhook
await fetch(F + `/_pay/${pay1.stripe_session_id}`, { method: 'POST' });
const ev = (id, type, obj, livemode = false) => ({ id, type, livemode, data: { object: obj } });
r = await hook(ev('evt_1', 'checkout.session.completed', { id: pay1.stripe_session_id }), 't=1,v1=bad'); ok(r.status === 400, 'bad signature 400');
const old = Math.floor(Date.now() / 1000) - 3600; const p0 = JSON.stringify(ev('evt_1', 'checkout.session.completed', { id: pay1.stripe_session_id }));
r = await fetch(B + '/stripe/webhook', { method: 'POST', headers: { 'Stripe-Signature': sign(p0, old) }, body: p0 }); ok(r.status === 400, 'old timestamp 400');
r = await hook(ev('evt_1', 'checkout.session.completed', { id: pay1.stripe_session_id, amount_total: 1 })); ok(r.status === 200, 'webhook ok');
res1 = sql(`SELECT * FROM reservations WHERE id=${res1.id}`)[0];
ok(res1.status === 'deposit_paid' && res1.paid_cents === 550000, 'deposit_paid, $5,500 (event body amount ignored, session re-read)');
await new Promise((x) => setTimeout(x, 500));
let st = await state(); ok(st.emails.length === 2, 'customer + staff emails sent once');
const cust = st.emails.find((e) => e.to[0] === 'lead@example.com'); ok(cust && !/test/i.test(cust.subject) && !/\btest\b/i.test(cust.html), 'customer email has no test wording');
const staff = st.emails.find((e) => e.to[0] === 'business@globaltradetravel.com'); ok(staff && staff.html.includes('&lt;script&gt;') && !staff.html.includes('<script>alert'), 'staff email escapes names');
r = await hook(ev('evt_1', 'checkout.session.completed', { id: pay1.stripe_session_id })); ok((await r.json()).duplicate === true, 'duplicate event ignored');
r = await hook(ev('evt_1b', 'checkout.session.completed', { id: pay1.stripe_session_id })); ok(r.status === 200, 'second event, same session');
h = await (await fetch(B + `/book/done?session_id=${pay1.stripe_session_id}`)).text();
res1 = sql(`SELECT * FROM reservations WHERE id=${res1.id}`)[0];
await new Promise((x) => setTimeout(x, 300)); st = await state();
ok(res1.paid_cents === 550000 && st.emails.length === 2, 'no double counting or double emails');
ok(h.includes('your seat is reserved') && h.includes('$5,500') && h.includes('$16,500'), 'done page shows paid + balance');
r = await hook(ev('evt_live', 'checkout.session.completed', { id: pay1.stripe_session_id }, true)); ok((await r.json()).ignored === 'environment', 'live event ignored with test keys');

// --- booking 2: tampered amount
r = await post('/book/spring-canton-fair-2027/', { ...base, travelers: '1', email: 'tamper@example.com' });
let res2 = sql('SELECT * FROM reservations ORDER BY id DESC LIMIT 1')[0]; let pay2 = sql(`SELECT * FROM payments WHERE reservation_id=${res2.id}`)[0];
await fetch(F + `/_pay/${pay2.stripe_session_id}`, { method: 'POST' }); await fetch(F + `/_tamper/${pay2.stripe_session_id}`, { method: 'POST' });
await hook(ev('evt_2', 'checkout.session.completed', { id: pay2.stripe_session_id }));
res2 = sql(`SELECT * FROM reservations WHERE id=${res2.id}`)[0]; ok(res2.paid_cents === 0 && res2.status === 'pending_payment', 'amount mismatch not credited');
ok(sql(`SELECT COUNT(*) n FROM audit_log WHERE action='settle_rejected'`)[0].n === 1, 'mismatch logged');

// capacity: 2 paid + 1 pending (held) = 3 → sold out
h = await (await fetch(B + '/trips/spring-canton-fair-2027/')).text(); ok(h.includes('Sold out') || !h.includes('Book This Trip'), 'sold out shown');
r = await fetch(B + '/book/spring-canton-fair-2027/', { redirect: 'manual' }); ok(r.status === 302, 'booking closed when full');
// expire the held one → seat freed
await hook(ev('evt_exp', 'checkout.session.expired', { id: pay2.stripe_session_id }));
res2 = sql(`SELECT * FROM reservations WHERE id=${res2.id}`)[0]; ok(res2.status === 'expired', 'expired session expires reservation');
r = await fetch(B + '/book/spring-canton-fair-2027/'); ok(r.status === 200, 'seat freed after expiry');

// --- booking 3: pay in full (summer)
r = await post('/book/summer-business-trip-2027/', { package_id: String(spkg), travelers: '1', email: 'full@example.com', phone: '5551234567', pay_option: 'full', agree: '1', t0_first_name: 'Cy', t0_last_name: 'Full' });
let res3 = sql('SELECT * FROM reservations ORDER BY id DESC LIMIT 1')[0]; let pay3 = sql(`SELECT * FROM payments WHERE reservation_id=${res3.id}`)[0];
ok(res3.total_cents === 550000 && pay3.amount_cents === 550000, 'pay in full charges total $5,500');
await fetch(F + `/_pay/${pay3.stripe_session_id}`, { method: 'POST' });
await hook(ev('evt_3', 'checkout.session.completed', { id: pay3.stripe_session_id }));
res3 = sql(`SELECT * FROM reservations WHERE id=${res3.id}`)[0]; ok(res3.status === 'paid_in_full' && res3.paid_cents === 550000, 'paid_in_full');

// --- refund on booking 1
await hook(ev('evt_ref', 'charge.refunded', { id: 'ch_1', payment_intent: 'pi_' + pay1.stripe_session_id, amount_refunded: 100000 }));
res1 = sql(`SELECT * FROM reservations WHERE id=${res1.id}`)[0]; pay1 = sql(`SELECT * FROM payments WHERE id=${pay1.id}`)[0];
ok(pay1.refunded_cents === 100000 && pay1.status === 'partially_refunded' && res1.paid_cents === 450000 && res1.status === 'deposit_paid', 'partial refund recorded');

// --- admin views
h = await (await fetch(B + '/admin/', { headers: A })).text();
ok(h.includes('test</strong> keys') && h.includes('Collected (live') && h.includes('>$0<'), 'dashboard: test notice, live totals exclude test');
h = await (await fetch(B + '/admin/reservations?env=test', { headers: A })).text(); ok(h.includes(res1.code) && h.includes(res3.code), 'test reservations listed');
h = await (await fetch(B + '/admin/reservations?env=live', { headers: A })).text(); ok(!h.includes(res1.code), 'live list excludes test');
h = await (await fetch(B + `/admin/reservations/${res1.code}`, { headers: A })).text(); ok(h.includes('&lt;script&gt;') && !h.includes('<script>alert'), 'admin escapes names');
ok(h.includes('payment paid') && h.includes('refund recorded'), 'history shows events');
r = await post(`/admin/reservations/${res1.code}/cancel`, {}, A); ok(sql(`SELECT status FROM reservations WHERE id=${res1.id}`)[0].status === 'cancelled', 'cancel');
await hook(ev('evt_ref2', 'charge.refunded', { id: 'ch_1', payment_intent: 'pi_' + pay1.stripe_session_id, amount_refunded: 550000 }));
ok(sql(`SELECT status, paid_cents FROM reservations WHERE id=${res1.id}`)[0].status === 'cancelled', 'cancelled stays cancelled after refund');
r = await post('/admin/logout', {}, A); ok(/Max-Age=0/.test(r.headers.get('set-cookie')), 'logout clears cookie');

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
