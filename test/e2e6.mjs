// Booking & Payment Service Fee (3%), the $50 minimum note, and automatic monthly payments.
// Needs wrangler dev started with SERVICE_FEE_BP=300 (see README) and --test-scheduled; run after ./test/reset.sh.
import { execSync } from 'node:child_process';
import crypto from 'node:crypto';
const B = 'http://127.0.0.1:8787', F = 'http://127.0.0.1:8788', SECRET = 'whsec_localtest';
let pass = 0, fail = 0;
const ok = (c, m) => { if (c) pass++; else { fail++; console.log('FAIL:', m); } };
const sql = (q) => JSON.parse(execSync(`npx wrangler d1 execute globaltradetravel --local --json --command ${JSON.stringify(q)}`, { stdio: ['ignore', 'pipe', 'ignore'] }).toString())[0].results;
const post = (p, o, h = {}) => fetch(B + p, { method: 'POST', redirect: 'manual', headers: { 'Content-Type': 'application/x-www-form-urlencoded', Origin: B, ...h }, body: new URLSearchParams(o).toString() });
const get = async (p, h = {}) => (await fetch(B + p, { headers: h })).text();
const day = (n) => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);
const state = async () => { for (let i = 0; ; i++) { try { return await (await fetch(F + '/_state')).json(); } catch (e) { if (i > 2) throw e; } } };
const wait = (ms) => new Promise((x) => setTimeout(x, ms));
const cron = async () => { await fetch(B + '/cdn-cgi/handler/scheduled?cron=0+15+*+*+*'); await wait(800); };
const sign = (payload) => { const t = Math.floor(Date.now() / 1000); return `t=${t},v1=${crypto.createHmac('sha256', SECRET).update(`${t}.${payload}`).digest('hex')}`; };

let r = await post('/admin/login', { email: 'business@globaltradetravel.com', password: 'local-admin-password' });
const A = { Cookie: r.headers.get('set-cookie').split(';')[0] };
const id = (slug) => sql(`SELECT id FROM trips WHERE slug='${slug}'`)[0].id;
const sp = id('spring-canton-fair-2027'), su = id('summer-business-trip-2027');
await post(`/admin/trips/${sp}`, { title: 'Spring Canton Fair', slug: 'spring-canton-fair-2027', status: 'published', sort: '1', start_date: day(200), end_date: '' }, A);
await post(`/admin/trips/${su}`, { title: 'Summer Business Trip', slug: 'summer-business-trip-2027', status: 'published', sort: '2', start_date: day(200), end_date: '' }, A);
await post(`/admin/trips/${sp}/packages`, { name: 'Shared room', price: '1000', discount: '0', services: '0', capacity: '', active: '1' }, A);
await post(`/admin/trips/${su}/packages`, { name: 'Shared room', price: '40', discount: '0', services: '0', capacity: '', active: '1' }, A);
const pk = (tid) => sql(`SELECT id FROM packages WHERE trip_id=${tid}`)[0].id;

// --- service fee shown and charged
let h = await get('/trips/spring-canton-fair-2027/');
ok(h.includes('10% tax + 3% service fee'), 'trip page mentions the 3% service fee');
h = await get('/book/spring-canton-fair-2027/');
ok(h.includes('Booking &amp; Payment Service Fee (3%)') && h.includes('applies to every booking, however you pay'), 'booking summary shows the fee and explains it');
h = await get('/terms/'); ok(h.includes('Booking &amp; Payment Service Fee of 3%') && h.includes('automatic payments'), 'terms explain the fee and autopay');
const base = { package_id: String(pk(sp)), travelers: '1', email: 'auto@example.com', phone: '+1 555 222 0000', pay_option: 'deposit', deposit_pct: '10', agree: '1', t0_first_name: 'Ava', t0_last_name: 'Auto' };
r = await post('/book/spring-canton-fair-2027/', base); ok(r.status === 303, 'booked');
let res = sql("SELECT * FROM reservations WHERE lead_email='auto@example.com'")[0];
ok(res.service_fee_bp === 300 && res.service_fee_cents === 3300 && res.total_cents === 113300 && res.deposit_cents === 11330, 'fee 3% of $1,100 = $33; total $1,133; 10% deposit $113.30');
let pay = sql(`SELECT * FROM payments WHERE reservation_id=${res.id}`)[0];
await fetch(F + `/_pay/${pay.stripe_session_id}`, { method: 'POST' });
r = await fetch(B + `/book/done?session_id=${pay.stripe_session_id}`, { redirect: 'manual' });
const TR = { Cookie: (r.headers.get('set-cookie') || '').split(';')[0] };
h = await get(`/portal/r/${res.code}`, TR);
ok(h.includes('Booking &amp; Payment Service Fee') && h.includes('$33'), 'portal shows the fee');
h = await get(`/admin/reservations/${res.code}`, A); ok(h.includes('Booking &amp; Payment Service Fee (3%)'), 'staff sees the fee');

// --- $50 minimum note
r = await post('/book/summer-business-trip-2027/', { ...base, package_id: String(pk(su)), email: 'small@example.com', deposit_pct: '25' });
const small = sql("SELECT * FROM reservations WHERE lead_email='small@example.com'")[0];
const sp2 = sql(`SELECT * FROM payments WHERE reservation_id=${small.id}`)[0];
await fetch(F + `/_pay/${sp2.stripe_session_id}`, { method: 'POST' });
r = await fetch(B + `/book/done?session_id=${sp2.stripe_session_id}`, { redirect: 'manual' });
const TS = { Cookie: (r.headers.get('set-cookie') || '').split(';')[0] };
h = await get(`/portal/r/${small.code}`, TS);
ok(h.includes('Balances of $50 or less must be paid in full') && !h.includes('Pay another amount'), 'small balance: must pay in full, no custom amount');
r = await post(`/portal/r/${small.code}/pay`, { mode: 'custom', amount: '5' }, TS);
const st0 = await state(); const last = Object.values(st0.sessions).filter((x) => x.metadata?.reservation_code === small.code && x.mode === 'payment').pop();
ok(last && last.amount_total === small.total_cents - small.deposit_cents, 'custom amount ignored: charges the full small balance');
h = await get(`/portal/r/${res.code}`, TR); ok(h.includes('Minimum $50. A balance of $50 or less must be paid in full.'), 'normal balance shows the $50 rule');

// --- autopay: offer, save card, schedule
ok(h.includes('Automatic payments') && h.includes('Save a card and turn on') && h.includes('3 payments of about $339.90'), 'portal offers autopay with amounts');
r = await post(`/portal/r/${res.code}/autopay`, { count: '99' }, TR); ok(r.headers.get('location').includes('autopay_err'), 'too many payments refused');
r = await post(`/portal/r/${res.code}/autopay`, { count: '3' }, TR);
ok(r.status === 303 && r.headers.get('location').startsWith('https://checkout.stripe.test/setup/'), 'sent to Stripe to save a card');
let plan = sql(`SELECT * FROM payment_plans WHERE reservation_id=${res.id}`)[0];
ok(plan.status === 'pending' && plan.payments_planned === 3 && plan.customer_id?.startsWith('cus_'), 'plan pending with a Stripe customer');
r = await fetch(B + `/portal/r/${res.code}/autopay/done?session_id=${plan.setup_session}`, { headers: TR, redirect: 'manual' });
ok(r.headers.get('location').includes('autopay_pending'), 'not on before the card is saved');
await fetch(F + `/_setup/${plan.setup_session}`, { method: 'POST' });
r = await fetch(B + `/portal/r/${res.code}/autopay/done?session_id=${plan.setup_session}`, { headers: TR, redirect: 'manual' });
ok(r.headers.get('location').includes('autopay_on'), 'card saved → on');
plan = sql(`SELECT * FROM payment_plans WHERE reservation_id=${res.id}`)[0];
ok(plan.status === 'active' && plan.card_label === 'Visa •••• 4242' && plan.payment_method?.startsWith('pm_') && plan.next_date > day(25), 'active, card label, first charge in a month');
await wait(400); let st = await state(); ok(st.emails.some((e) => e.to[0] === 'auto@example.com' && /Automatic payments are on/.test(e.subject)), 'confirmation email');
h = await get(`/portal/r/${res.code}`, TR); ok(h.includes('Visa •••• 4242') && h.includes('$339.90') && h.includes('3 payments left'), 'portal shows next payment');

// --- not due yet: nothing charged
await cron(); ok((await state()).charges.length === 0, 'no charge before the date');

// --- due: charged automatically
sql(`UPDATE payment_plans SET next_date='${day(0)}' WHERE reservation_id=${res.id}`);
await cron();
st = await state(); ok(st.charges.length === 1 && st.charges[0].amount === 33990 && st.charges[0].off_session === 'true', 'charged $339.90 off-session');
res = sql(`SELECT * FROM reservations WHERE id=${res.id}`)[0]; plan = sql(`SELECT * FROM payment_plans WHERE reservation_id=${res.id}`)[0];
ok(res.paid_cents === 11330 + 33990 && plan.payments_made === 1 && plan.next_date > day(25), 'payment recorded; next in a month');
ok(sql(`SELECT COUNT(*) n FROM payments WHERE reservation_id=${res.id} AND note='Automatic payment 1' AND status='paid'`)[0].n === 1, 'payment row');
ok(st.emails.some((e) => e.to[0] === 'auto@example.com' && /Payment received/.test(e.subject)), 'receipt emailed');
await cron(); ok((await state()).charges.length === 1, 'not charged twice');

// --- extra payment lowers the rest
await post(`/admin/reservations/${res.code}/payments`, { amount: '500', method: 'zelle', kind: 'installment', note: 'extra' }, A);
h = await get(`/portal/r/${res.code}`, TR); ok(h.includes('$89.90') && h.includes('2 payments left'), 'extra $500 lowers next payment to $89.90');

// --- declines: retry in 3 days twice, then stop + tell staff
await fetch(F + '/_decline?n=3', { method: 'POST' });
sql(`UPDATE payment_plans SET next_date='${day(0)}' WHERE reservation_id=${res.id}`); await cron();
plan = sql(`SELECT * FROM payment_plans WHERE reservation_id=${res.id}`)[0];
ok(plan.status === 'active' && plan.fail_count === 1 && plan.next_date === day(3) && /declined/.test(plan.last_error), 'first decline: retry in 3 days');
st = await state(); ok(st.emails.some((e) => /didn't go through/.test(e.subject)), 'traveler told about failed payment');
h = await get(`/portal/r/${res.code}`, TR); ok(h.includes('Last try didn') && h.includes('Change card'), 'portal shows the failure and Change card');
sql(`UPDATE payment_plans SET next_date='${day(0)}' WHERE reservation_id=${res.id}`); await cron();
ok(sql(`SELECT fail_count FROM payment_plans WHERE reservation_id=${res.id}`)[0].fail_count === 2, 'second try failed');
sql(`UPDATE payment_plans SET next_date='${day(0)}' WHERE reservation_id=${res.id}`); await cron();
plan = sql(`SELECT * FROM payment_plans WHERE reservation_id=${res.id}`)[0];
st = await state();
ok(plan.status === 'failed' && st.emails.some((e) => /Automatic payments paused/.test(e.subject)) && st.emails.some((e) => /Autopay stopped after 3 failed tries/.test(e.subject)), 'third failure: paused, traveler and staff emailed');
h = await get(`/portal/r/${res.code}`, TR); ok(h.includes('paused after 3 failed tries') && h.includes('Save a card and turn on'), 'portal invites a new card');

// --- new card via webhook turns it back on
r = await post(`/portal/r/${res.code}/autopay`, { count: '2' }, TR);
plan = sql(`SELECT * FROM payment_plans WHERE reservation_id=${res.id}`)[0];
await fetch(F + `/_setup/${plan.setup_session}`, { method: 'POST' });
const ev = JSON.stringify({ id: 'evt_setup_1', type: 'checkout.session.completed', livemode: false, data: { object: { id: plan.setup_session, mode: 'setup' } } });
r = await fetch(B + '/stripe/webhook', { method: 'POST', headers: { 'Stripe-Signature': sign(ev), 'Content-Type': 'application/json' }, body: ev });
plan = sql(`SELECT * FROM payment_plans WHERE reservation_id=${res.id}`)[0];
ok(r.status === 200 && plan.status === 'active' && plan.fail_count === 0 && plan.payments_planned === plan.payments_made + 2, 'webhook saves the new card; back on with 2 payments');

// --- change number, turn off
r = await post(`/portal/r/${res.code}/autopay/count`, { count: '1' }, TR); ok(r.headers.get('location').includes('autopay_changed'), 'changed to 1 payment');
h = await get(`/portal/r/${res.code}`, TR); ok(h.includes('$179.80') && h.includes('1 payment left'), 'one payment = whole balance');
h = await get(`/admin/reservations/${res.code}`, A); ok(h.includes('Automatic payments') && h.includes('Visa •••• 4242') && h.includes('Turn off automatic payments'), 'staff sees autopay');
r = await post(`/portal/r/${res.code}/autopay/off`, {}, TR); ok(sql(`SELECT status FROM payment_plans WHERE reservation_id=${res.id}`)[0].status === 'off', 'turned off');
sql(`UPDATE payment_plans SET next_date='${day(0)}' WHERE reservation_id=${res.id}`); const before = (await state()).charges.length; await cron();
ok((await state()).charges.length === before, 'no charges when off');

// --- only the owner can change it
r = await post(`/portal/r/${res.code}/autopay`, { count: '1' }); ok(r.status === 302 && r.headers.get('location').includes('/portal/login'), 'needs sign-in');

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
