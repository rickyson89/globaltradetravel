// Deposit choice (10/15/25/50%), no-refund wording, and trip transfers in the Traveler Portal.
// Run after ./test/reset.sh against `wrangler dev` + test/fake-services.mjs.
import { execSync } from 'node:child_process';
const B = 'http://127.0.0.1:8787', F = 'http://127.0.0.1:8788';
let pass = 0, fail = 0;
const ok = (c, m) => { if (c) pass++; else { fail++; console.log('FAIL:', m); } };
const sql = (q) => JSON.parse(execSync(`npx wrangler d1 execute globaltradetravel --local --json --command ${JSON.stringify(q)}`, { stdio: ['ignore', 'pipe', 'ignore'] }).toString())[0].results;
const post = (p, o, h = {}) => fetch(B + p, { method: 'POST', redirect: 'manual', headers: { 'Content-Type': 'application/x-www-form-urlencoded', Origin: B, ...h }, body: new URLSearchParams(o).toString() });
const day = (n) => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);
const state = async () => { for (let i = 0; ; i++) { try { return await (await fetch(F + '/_state')).json(); } catch (e) { if (i > 1) throw e; } } };

let r = await post('/admin/login', { email: 'business@globaltradetravel.com', password: 'local-admin-password' });
const A = { Cookie: r.headers.get('set-cookie').split(';')[0] };
const id = (slug) => sql(`SELECT id FROM trips WHERE slug='${slug}'`)[0].id;
const sp = id('spring-canton-fair-2027'), su = id('summer-business-trip-2027'), fa = id('fall-canton-fair-2027');
const setTrip = (tid, slug, title, start) => post(`/admin/trips/${tid}`, { title, slug, status: 'published', sort: '1', start_date: start, end_date: '' }, A);
await setTrip(sp, 'spring-canton-fair-2027', 'Spring Canton Fair', day(200));
await setTrip(su, 'summer-business-trip-2027', 'Summer Business Trip', day(250));
await setTrip(fa, 'fall-canton-fair-2027', 'Fall Canton Fair', day(300));
const addPkg = (tid, name, price) => post(`/admin/trips/${tid}/packages`, { name, price, discount: '0', services: '0', capacity: '', active: '1' }, A);
await addPkg(sp, 'Shared room', '4999'); await addPkg(su, 'Shared room', '6000'); await addPkg(fa, 'Shared room', '3000');
const pk = (tid) => sql(`SELECT id FROM packages WHERE trip_id=${tid}`)[0].id;
ok(sql(`SELECT deposit_pct FROM packages WHERE trip_id=${sp}`)[0].deposit_pct === 25, 'price saved without a deposit field');

// --- booking page: deposit choices and wording
let h = await (await fetch(B + '/book/spring-canton-fair-2027/')).text();
ok(['10', '15', '25', '50'].every((d) => h.includes(`name="deposit_pct" value="${d}"`)), 'deposit choices 10/15/25/50');
ok(h.includes('60 days before the trip starts') && h.includes('non-refundable') && h.includes('7% a year'), 'payment rules shown at booking');
h = await (await fetch(B + '/trips/spring-canton-fair-2027/')).text();
ok(h.includes('deposit from $549.89') && h.includes('60 days before departure'), 'trip page: deposit from 10%');
for (const [p, t] of [['/cancellation-policy/', 'non-refundable'], ['/terms/', '7%'], ['/privacy/', 'Stripe']]) {
  h = await (await fetch(B + p)).text(); ok(h.includes(t) && !h.includes('[REPLACE') && !h.includes('[ADD'), `${p} written, no placeholders`);
}
h = await (await fetch(B + '/cancellation-policy/')).text(); ok(h.includes('90 days before your trip starts') && h.includes('Global Trade Travel is at fault'), 'policy: transfer window and at-fault refunds');

// --- book with a 10% deposit
const base = { package_id: String(pk(sp)), travelers: '1', email: 'tess@example.com', phone: '+1 555 000 1111', pay_option: 'deposit', agree: '1', t0_first_name: 'Tess', t0_last_name: 'Transfer' };
r = await post('/book/spring-canton-fair-2027/', { ...base, deposit_pct: '33' }); ok(r.status === 400 && (await r.text()).includes('10%, 15%, 25% or 50%'), 'invalid deposit % refused');
r = await post('/book/spring-canton-fair-2027/', { ...base, deposit_pct: '10' }); ok(r.status === 303, 'booking with 10% deposit');
let res = sql("SELECT * FROM reservations WHERE lead_email='tess@example.com'")[0];
ok(res.deposit_pct === 10 && res.total_cents === 549890 && res.deposit_cents === 54989, '10% of $5,498.90 = $549.89');
const pay = sql(`SELECT * FROM payments WHERE reservation_id=${res.id}`)[0];
ok((await state()).sessions[pay.stripe_session_id].amount_total === 54989, 'Stripe charged $549.89');
await fetch(F + `/_pay/${pay.stripe_session_id}`, { method: 'POST' });
r = await fetch(B + `/book/done?session_id=${pay.stripe_session_id}`, { redirect: 'manual' });
const TR = { Cookie: (r.headers.get('set-cookie') || '').split(';')[0] };
r = await post('/book/summer-business-trip-2027/', { ...base, package_id: String(pk(su)), email: 'x@example.com', deposit_pct: '50' }); ok(r.status === 303, '50% deposit accepted');
ok(sql("SELECT deposit_pct FROM reservations WHERE lead_email='x@example.com'")[0].deposit_pct === 50, '50% stored');
sql("UPDATE reservations SET status='expired' WHERE lead_email='x@example.com'");

// --- portal: change trip
h = await (await fetch(B + `/portal/r/${res.code}`, { headers: TR })).text();
ok(h.includes('Change to a different trip') && h.includes('Payments are non-refundable'), 'portal offers trip change');
h = await (await fetch(B + `/portal/r/${res.code}/transfer`, { headers: TR })).text();
ok(h.includes('Summer Business Trip') && h.includes('Fall Canton Fair') && !h.includes(`value="${pk(sp)}"`), 'transfer page lists other open trips only');
ok(h.includes('$1,101.10 more'), 'pricier trip shows the difference');
r = await post(`/portal/r/${res.code}/transfer`, { package_id: String(pk(su)) }, TR); ok(r.status === 200 && (await r.text()).includes('non-refundable'), 'must confirm no-refund');
const before = (await state()).emails.length;
r = await post(`/portal/r/${res.code}/transfer`, { package_id: String(pk(su)), agree: '1' }, TR); ok(r.status === 303 && r.headers.get('location').includes('transferred'), 'moved to summer');
res = sql(`SELECT * FROM reservations WHERE id=${res.id}`)[0];
ok(res.trip_id === su && res.total_cents === 660000 && res.transfers === 1 && res.status === 'deposit_paid', 'pricier trip: total $6,600, balance goes up');
ok(sql(`SELECT body FROM notes WHERE reservation_id=${res.id}`)[0].body.includes('Spring Canton Fair'), 'staff note recorded');
await new Promise((x) => setTimeout(x, 600));
const em = (await state()).emails.slice(before);
ok(em.some((e) => e.to[0] === 'tess@example.com' && /Trip changed/.test(e.subject)) && em.some((e) => /Trip transfer/.test(e.subject)), 'traveler and staff emailed');
ok(sql(`SELECT COUNT(*) n FROM reservations WHERE trip_id=${sp} AND status IN ('deposit_paid','paid_in_full')`)[0].n === 0, 'seat freed on the old trip');

// --- cheaper trip after paying more than its price: no refund
r = await post(`/admin/reservations/${res.code}/payments`, { amount: '3000', method: 'zelle', kind: 'installment', note: 'x' }, A);
const received = sql(`SELECT paid_cents FROM reservations WHERE id=${res.id}`)[0].paid_cents; // 54,989 + 300,000
h = await (await fetch(B + `/portal/r/${res.code}/transfer`, { headers: TR })).text(); ok(h.includes('No refund is given'), 'cheaper trip warns: no refund');
r = await post(`/portal/r/${res.code}/transfer`, { package_id: String(pk(fa)), agree: '1' }, TR);
res = sql(`SELECT * FROM reservations WHERE id=${res.id}`)[0];
ok(res.trip_id === fa && res.total_cents === received && res.status === 'paid_in_full' && res.transfers === 2, 'cheaper trip: total kept at amount paid ($3,549.89), nothing refunded, paid in full');
ok(sql(`SELECT COUNT(*) n FROM refunds WHERE reservation_id=${res.id}`)[0].n === 0, 'no refund row created');

// --- within 90 days: no more changes
await setTrip(fa, 'fall-canton-fair-2027', 'Fall Canton Fair', day(80));
h = await (await fetch(B + `/portal/r/${res.code}`, { headers: TR })).text(); ok(!h.includes('Change to a different trip'), 'button gone within 90 days');
r = await fetch(B + `/portal/r/${res.code}/transfer`, { headers: TR, redirect: 'manual' }); ok(r.status === 303 && r.headers.get('location').includes('locked'), 'transfer page locked within 90 days');
r = await post(`/portal/r/${res.code}/transfer`, { package_id: String(pk(sp)), agree: '1' }, TR); ok(r.headers.get('location')?.includes('locked'), 'transfer POST refused within 90 days');

// --- someone else can't transfer this booking
r = await fetch(B + `/portal/r/${res.code}/transfer`, { redirect: 'manual' }); ok(r.status === 302 && r.headers.get('location').includes('/portal/login'), 'needs sign-in');

// --- staff view
h = await (await fetch(B + `/admin/reservations/${res.code}`, { headers: A })).text(); ok(h.includes('Trip transfers') && h.includes('Fall Canton Fair'), 'staff sees transfers');

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
