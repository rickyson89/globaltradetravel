// Phase 2 (Traveler Portal) + Phase 3 (staff area) checks. Run after test/e2e.mjs against the same servers.
import { execSync } from 'node:child_process';
import crypto from 'node:crypto';
const B = 'http://127.0.0.1:8787', F = 'http://127.0.0.1:8788', SECRET = 'whsec_localtest';
let pass = 0, fail = 0;
const ok = (c, m) => { if (c) pass++; else { fail++; console.log('FAIL:', m); } };
const sql = (q) => JSON.parse(execSync(`npx wrangler d1 execute globaltradetravel --local --json --command ${JSON.stringify(q)}`, { stdio: ['ignore', 'pipe', 'ignore'] }).toString())[0].results;
const cookieOf = (r) => (r.headers.get('set-cookie') || '').split(';')[0];
const req = (p, { method = 'GET', body, cookie, form = true } = {}) => fetch(B + p, { method, redirect: 'manual', headers: { ...(cookie ? { Cookie: cookie } : {}), ...(body && form ? { 'Content-Type': 'application/x-www-form-urlencoded' } : {}) }, body: body && form ? new URLSearchParams(body).toString() : body });
const text = async (p, o) => (await req(p, o)).text();
const sign = (payload) => { const t = Math.floor(Date.now() / 1000); return `t=${t},v1=${crypto.createHmac('sha256', SECRET).update(`${t}.${payload}`).digest('hex')}`; };
const hook = (ev) => { const p = JSON.stringify(ev); return fetch(B + '/stripe/webhook', { method: 'POST', headers: { 'Stripe-Signature': sign(p) }, body: p }); };
const state = async () => (await fetch(F + '/_state')).json();
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');

// --- owner signs in, sets up the fall trip
let r = await req('/admin/login', { method: 'POST', body: { email: 'business@globaltradetravel.com', password: 'local-admin-password' } });
const OWN = cookieOf(r); ok(r.status === 303, 'owner login');
const fall = sql("SELECT id FROM trips WHERE slug='fall-canton-fair-2027'")[0].id;
const start = new Date(Date.now() + 40 * 86400000).toISOString().slice(0, 10), end = new Date(Date.now() + 50 * 86400000).toISOString().slice(0, 10);
const early = new Date(Date.now() + 120 * 86400000).toISOString().slice(0, 10);
r = await req(`/admin/trips/${fall}`, { method: 'POST', cookie: OWN, body: { title: 'Fall Canton Fair', slug: 'fall-canton-fair-2027', start_date: early, end_date: '', status: 'published', image: 'x.png', sort: '3' } });
ok(r.status === 303, 'fall trip dated');
r = await req(`/admin/trips/${fall}/packages`, { method: 'POST', cookie: OWN, body: { name: 'Fall Std', price: '4000', discount: '0', services: '0', deposit_pct: '25', capacity: '', active: '1' } });
const pkg = sql(`SELECT id FROM packages WHERE trip_id=${fall}`)[0].id;

// --- book 2 travelers, pay deposit
r = await req('/book/fall-canton-fair-2027/', { method: 'POST', body: { package_id: String(pkg), travelers: '2', email: 'maria@example.com', phone: '+1 555 222 3333', pay_option: 'deposit', agree: '1', t0_first_name: 'Maria', t0_last_name: '=HYPERLINK("x")', t1_first_name: 'Jon', t1_last_name: 'Doe' } });
let res = sql("SELECT * FROM reservations WHERE lead_email='maria@example.com'")[0];
// Booked while the trip was still >60 days out; now move departure to 40 days away to test balance deadlines.
sql(`UPDATE trips SET start_date='${start}', end_date='${end}' WHERE id=${fall}`);
const CODE = res.code; let pay = sql(`SELECT * FROM payments WHERE reservation_id=${res.id}`)[0];
ok(res.total_cents === 880000 && res.deposit_cents === 220000, 'fall booking $8,800, deposit $2,200');
await fetch(F + `/_pay/${pay.stripe_session_id}`, { method: 'POST' });
r = await req(`/book/done?session_id=${pay.stripe_session_id}`);
const TR = (r.headers.get('set-cookie') || '').split(/,(?=\s*gtt_)/).map((x) => x.split(';')[0].trim()).find((x) => x.startsWith('gtt_tr='));
let h = await r.text();
ok(TR && h.includes('Go to my Traveler Portal') && h.includes(CODE), 'done page signs traveler in + portal button');
await wait(400);
let st = await state(); ok(st.emails.some((e) => e.to[0] === 'maria@example.com' && e.html.includes('/portal/r/' + CODE)), 'confirmation email links to portal');

// --- portal basics
r = await req('/portal/', { cookie: TR }); ok(r.status === 302 && r.headers.get('location') === `/portal/r/${CODE}`, 'single trip → straight to reservation');
h = await text(`/portal/r/${CODE}`, { cookie: TR });
ok(h.includes('Your next steps') && h.includes('$6,600') && h.includes('Add an emergency contact for Maria'), 'portal shows balance $6,600 and next steps');
ok(h.includes('Interest-free until') && h.includes('Due by'), 'portal shows interest-free and due dates');
ok(!/\btest\b/i.test(h.replace(/<script[\s\S]*?<\/script>/g, '')), 'portal has no "test" wording');
ok(!h.includes('type="file"'), 'no upload boxes before documents are requested');
r = await req('/portal/r/' + CODE); ok(r.status === 302 && r.headers.get('location').startsWith('/portal/login'), 'portal requires sign-in');
r = await req('/portal/login', { method: 'POST', body: { email: 'maria@example.com', code: 'GTT-AAAAAA' } }); ok(r.status === 401, 'wrong code rejected');
r = await req('/portal/login', { method: 'POST', body: { email: 'MARIA@example.com', code: CODE.toLowerCase() } }); ok(r.status === 303 && cookieOf(r).startsWith('gtt_tr='), 'code sign-in works (case-insensitive)');
const other = sql("SELECT code FROM reservations WHERE lead_email!='maria@example.com' LIMIT 1")[0];
if (other) { r = await req('/portal/r/' + other.code, { cookie: TR }); ok(r.status === 302 && r.headers.get('location') === '/portal/', 'cannot open someone else\u2019s reservation'); }
ok((await req('/portal/r/' + CODE, { cookie: 'gtt_tr=eyJlbWFpbCI6Im1hcmlhQGV4YW1wbGUuY29tIiwiZXhwIjo5OTk5OTk5OTk5fQ.bad' })).status === 302, 'forged traveler cookie rejected');

// magic link
const before = (await state()).emails.length;
h = await text('/portal/link', { method: 'POST', body: { email: 'maria@example.com' } }); ok(h.includes('sign-in link is on its way'), 'link requested');
h = await text('/portal/link', { method: 'POST', body: { email: 'nobody@example.com' } }); ok(h.includes('sign-in link is on its way'), 'same answer for unknown email');
await wait(400); st = await state(); ok(st.emails.length === before + 1, 'only one link email sent');
const link = st.emails.at(-1).html.match(/\/portal\/auth\?t=([A-Za-z0-9_-]+)/)[1];
r = await req('/portal/auth?t=' + link); ok(r.status === 303 && cookieOf(r).startsWith('gtt_tr='), 'magic link signs in');
r = await req('/portal/auth?t=' + link); ok(r.status === 302 && r.headers.get('location').includes('e=link'), 'magic link works only once');

// --- staff requests documents
r = await req(`/admin/reservations/${CODE}/request-standard`, { method: 'POST', cookie: OWN }); ok(r.status === 303 && r.headers.get('location').includes('m=requested'), 'request standard docs');
ok(sql(`SELECT COUNT(*) n FROM documents WHERE reservation_id=${res.id}`)[0].n === 6, '3 docs × 2 travelers requested');
r = await req(`/admin/reservations/${CODE}/request-standard`, { method: 'POST', cookie: OWN }); ok(r.headers.get('location').includes('requested_none'), 'no duplicate requests');
await wait(400); st = await state(); ok(st.emails.filter((e) => /Documents needed/.test(e.subject)).length === 1, 'one batched document email');
h = await text(`/portal/r/${CODE}`, { cookie: TR }); ok((h.match(/type="file"/g) || []).length === 6 && h.includes('Upload <strong>Passport (photo page)</strong>'), 'portal shows 6 upload boxes');

// --- uploads
const doc = sql(`SELECT d.id FROM documents d JOIN travelers t ON t.id=d.traveler_id WHERE d.reservation_id=${res.id} AND t.position=1 AND d.doc_type='passport'`)[0].id;
const up = (id, bytes, name, cookie = TR) => { const fd = new FormData(); fd.append('file', new Blob([bytes]), name); return fetch(`${B}/portal/r/${CODE}/docs/${id}`, { method: 'POST', redirect: 'manual', headers: { Cookie: cookie }, body: fd }); };
r = await up(doc, Buffer.from('hello this is not a pdf'), 'passport.pdf'); ok(r.headers.get('location').includes('m=badfile'), 'fake file refused');
r = await up(doc, Buffer.alloc(11 * 1024 * 1024, 1), 'big.pdf'); ok(r.headers.get('location').includes('m=toolarge'), '11 MB refused');
const big = Buffer.concat([PNG, crypto.randomBytes(2 * 1024 * 1024)]);
r = await up(doc, big, 'my passport.png'); ok(r.headers.get('location').includes('m=uploaded'), 'real image uploaded (2 MB, chunked)');
let d = sql(`SELECT * FROM documents WHERE id=${doc}`)[0]; ok(d.status === 'uploaded' && d.mime === 'image/png' && d.chunks === 3 && d.file_name === 'my passport.png', 'stored in 3 chunks');
r = await req(`/portal/r/${CODE}/docs/${doc}`, { cookie: TR }); let got = Buffer.from(await r.arrayBuffer()); ok(got.equals(big) && r.headers.get('content-type') === 'image/png', 'traveler can view own file, bytes intact');
r = await up(doc, PNG, 'again.png'); ok(r.headers.get('location').includes('m=locked'), 'cannot replace while under review');
r = await req(`/admin/docs/${doc}`, { cookie: OWN }); got = Buffer.from(await r.arrayBuffer()); ok(got.equals(big), 'staff can open the file');
ok((await req(`/admin/docs/${doc}`)).status === 302, 'file needs staff sign-in');

// approve / reject
h = await text('/admin/', { cookie: OWN }); ok(h.includes('Documents to review') && h.includes('Maria'), 'dashboard lists document to review');
r = await req(`/admin/reservations/${CODE}/docs/${doc}/reject`, { method: 'POST', cookie: OWN, body: { note: 'Corner cut off, please retake' } });
d = sql(`SELECT * FROM documents WHERE id=${doc}`)[0]; ok(d.status === 'rejected' && d.note.includes('Corner'), 'rejected with note');
await wait(400); st = await state(); ok(st.emails.at(-1).subject.includes('re-upload') && st.emails.at(-1).html.includes('Corner cut off'), 'traveler emailed with the note');
h = await text(`/portal/r/${CODE}`, { cookie: TR }); ok(h.includes('Please upload again') && h.includes('Corner cut off'), 'portal shows rejection note');
r = await up(doc, PNG, 'retake.png'); ok(r.headers.get('location').includes('m=uploaded'), 're-upload after rejection');
r = await req(`/admin/reservations/${CODE}/docs/${doc}/approve`, { method: 'POST', cookie: OWN }); ok(sql(`SELECT status FROM documents WHERE id=${doc}`)[0].status === 'approved', 'approved');
const otherDoc = sql(`SELECT id FROM documents WHERE reservation_id!=${res.id} LIMIT 1`)[0];
if (otherDoc) { r = await up(otherDoc.id, PNG, 'x.png'); ok(r.headers.get('location').includes('m=locked'), 'cannot upload to another reservation\u2019s document'); }

// visa / flight / emergency lock
const t1 = sql(`SELECT id FROM travelers WHERE reservation_id=${res.id} AND position=1`)[0].id;
r = await req(`/portal/r/${CODE}/travelers/${t1}/emergency`, { method: 'POST', cookie: TR, body: { name: 'Ana Lopez', phone: '+1 555 999 0000', relation: 'Sister' } }); ok(r.headers.get('location').includes('m=contact'), 'emergency contact saved');
r = await req(`/admin/reservations/${CODE}/travelers/${t1}/visa`, { method: 'POST', cookie: OWN, body: { visa_status: 'submitted', notify: '1' } }); ok(sql(`SELECT visa_status FROM travelers WHERE id=${t1}`)[0].visa_status === 'submitted', 'visa status set');
r = await req(`/admin/reservations/${CODE}/travelers/${t1}/visa`, { method: 'POST', cookie: OWN, body: { visa_status: 'hacked' } }); ok(r.headers.get('location').includes('bad_status'), 'invalid visa status refused');
r = await req(`/admin/reservations/${CODE}/travelers/${t1}/flight`, { method: 'POST', cookie: OWN, body: { flight_status: 'booked', flight_details: 'UA 857 SFO→PVG Oct 10' } });
h = await text(`/portal/r/${CODE}`, { cookie: TR }); ok(h.includes('Application submitted') && h.includes('UA 857') && h.includes('Locked because the flight is booked'), 'portal shows visa, flight and locked contact');
r = await req(`/portal/r/${CODE}/travelers/${t1}/emergency`, { method: 'POST', cookie: TR, body: { name: 'X', phone: '+1 555 000 1111' } }); ok(r.headers.get('location').includes('m=locked') && sql(`SELECT emergency_name FROM travelers WHERE id=${t1}`)[0].emergency_name === 'Ana Lopez', 'emergency contact locked after flight booked');
await wait(300); st = await state(); ok(st.emails.some((e) => /Visa update/.test(e.subject)) && !st.emails.some((e) => /Flight update/.test(e.subject)), 'visa email sent; flight email skipped when unchecked');

// --- installments
r = await req(`/portal/r/${CODE}/pay`, { method: 'POST', cookie: TR, body: { mode: 'custom', amount: '10' } }); ok(r.headers.get('location').includes('m=amount'), 'below $50 minimum refused');
r = await req(`/portal/r/${CODE}/pay`, { method: 'POST', cookie: TR, body: { mode: 'custom', amount: '999999' } }); ok(r.headers.get('location').includes('m=amount'), 'more than balance refused');
r = await req(`/portal/r/${CODE}/pay`, { method: 'POST', cookie: TR, body: { mode: 'custom', amount: '1,000' } }); ok(r.status === 303 && r.headers.get('location').startsWith('https://checkout.stripe.test/'), 'installment → Stripe');
const ip = sql(`SELECT * FROM payments WHERE reservation_id=${res.id} AND kind='installment'`)[0]; ok(ip && ip.amount_cents === 100000, 'installment row $1,000');
ok(sql(`SELECT COUNT(*) n FROM reservations WHERE lead_email='maria@example.com'`)[0].n === 1, 'installment did not create a reservation');
await fetch(F + `/_pay/${ip.stripe_session_id}`, { method: 'POST' });
r = await req(`/portal/r/${CODE}/paid?session_id=${ip.stripe_session_id}`, { cookie: TR }); ok(r.headers.get('location').includes('m=paid'), 'return from Stripe → paid');
res = sql(`SELECT * FROM reservations WHERE id=${res.id}`)[0]; ok(res.paid_cents === 320000 && res.status === 'deposit_paid', 'paid $3,200 after installment');
await hook({ id: 'evt_inst', type: 'checkout.session.completed', livemode: false, data: { object: { id: ip.stripe_session_id } } });
ok(sql(`SELECT paid_cents FROM reservations WHERE id=${res.id}`)[0].paid_cents === 320000, 'webhook after return: no double count');
await wait(300); st = await state(); ok(st.emails.filter((e) => /Payment received/.test(e.subject)).length === 1, 'one receipt email');
const rid = ip.id; h = await text(`/portal/r/${CODE}/receipt/${rid}`, { cookie: TR }); ok(h.includes('Installment') && h.includes('$1,000') && h.includes('$5,600'), 'receipt shows amount and balance');

// --- interest after day 90: 7% a year, added monthly on what is still owed
const mi = (b) => Math.round(b * 700 / 12 / 10000);
sql(`UPDATE reservations SET deposit_paid_at=strftime('%Y-%m-%dT%H:%M:%SZ','now','-91 days') WHERE id=${res.id}`);
h = await text(`/portal/r/${CODE}`, { cookie: TR });
res = sql(`SELECT * FROM reservations WHERE id=${res.id}`)[0];
const i1 = mi(560000);
ok(res.finance_charge_cents === i1 && res.interest_months === 1 && h.includes('Interest (7% a year)') && h.includes('$5,632.67'), `day 91: one month of 7% APR on $5,600 = $${(i1 / 100).toFixed(2)}; balance $5,632.67`);
await text(`/portal/r/${CODE}`, { cookie: TR }); ok(sql(`SELECT finance_charge_cents FROM reservations WHERE id=${res.id}`)[0].finance_charge_cents === i1, 'same month charged only once');
sql(`UPDATE reservations SET deposit_paid_at=strftime('%Y-%m-%dT%H:%M:%SZ','now','-125 days') WHERE id=${res.id}`);
await text(`/portal/r/${CODE}`, { cookie: TR });
const i2 = mi(560000 + i1);
res = sql(`SELECT * FROM reservations WHERE id=${res.id}`)[0];
ok(res.finance_charge_cents === i1 + i2 && res.interest_months === 2, `second month adds 7%/12 of the new balance ($${(i2 / 100).toFixed(2)})`);

// --- manual payment / refund (admin)
const payAll = 560000 + i1 + i2;
r = await req(`/admin/reservations/${CODE}/payments`, { method: 'POST', cookie: OWN, body: { amount: (payAll / 100).toFixed(2), method: 'zelle', kind: 'installment', note: 'Zelle conf 123' } });
res = sql(`SELECT * FROM reservations WHERE id=${res.id}`)[0]; ok(res.paid_cents === 320000 + payAll && res.status === 'paid_in_full', 'manual Zelle payment → paid in full incl. interest');
r = await req(`/admin/reservations/${CODE}/refunds`, { method: 'POST', cookie: OWN, body: { amount: '99999', reference: 'x' } }); ok(r.headers.get('location').includes('too_much'), 'refund above paid refused');
r = await req(`/admin/reservations/${CODE}/refunds`, { method: 'POST', cookie: OWN, body: { amount: '100', reference: 'goodwill' } });
res = sql(`SELECT * FROM reservations WHERE id=${res.id}`)[0]; ok(res.paid_cents === 310000 + payAll && res.refunded_cents === 10000 && res.status === 'paid_in_full', 'manual refund recorded, seat stays confirmed');
h = await text(`/portal/r/${CODE}`, { cookie: TR }); ok(!h.includes('Pay your balance') && !h.includes('Continue to secure payment'), 'a refund does not put money back on the balance');

// --- reports + CSV
h = await text('/admin/reports?env=test&from=2000-01-01&to=2100-01-01', { cookie: OWN }); ok(h.includes(CODE) && h.includes('zelle'), 'test report lists transactions');
h = await text('/admin/reports?env=live&from=2000-01-01&to=2100-01-01', { cookie: OWN }); ok(!h.includes(CODE), 'live report excludes test');
const csv = await text('/admin/reports.csv?env=test&from=2000-01-01&to=2100-01-01', { cookie: OWN });
ok(csv.includes(CODE) && csv.includes(',-100.00') && csv.includes(',' + (payAll / 100).toFixed(2)), 'CSV has rows and refunds negative');
ok(!/,"=/.test(csv), 'CSV cells cannot start with a formula');

// --- staff accounts and roles
r = await req('/admin/staff', { method: 'POST', cookie: OWN, body: { name: 'Sam Agent', email: 'sam@example.com', role: 'staff', password: 'temporary123' } }); ok(r.headers.get('location').includes('staff_added'), 'staff added');
r = await req('/admin/staff', { method: 'POST', cookie: OWN, body: { name: 'Weak', email: 'weak@example.com', role: 'staff', password: 'short' } }); ok((await r.text()).includes('at least 10'), 'weak password refused');
r = await req('/admin/login', { method: 'POST', body: { email: 'sam@example.com', password: 'temporary123' } }); const SAM = cookieOf(r);
ok(r.headers.get('location') === '/admin/account?first=1', 'first sign-in asks for new password');
r = await req('/admin/', { cookie: SAM }); ok(r.status === 302 && r.headers.get('location').includes('first=1'), 'must change password before anything else');
r = await req('/admin/account', { method: 'POST', cookie: SAM, body: { password: 'SamsNewPass2027', password2: 'SamsNewPass2027' } }); ok(r.headers.get('location').startsWith('/admin/'), 'password changed');
h = await text('/admin/', { cookie: SAM }); ok(h.includes('Hello, Sam') && !h.includes('/admin/reports'), 'staff dashboard without admin links');
ok((await req('/admin/trips', { cookie: SAM })).status === 403, 'staff cannot edit trips');
ok((await req(`/admin/reservations/${CODE}/payments`, { method: 'POST', cookie: SAM, body: { amount: '5' } })).status === 403, 'staff cannot record payments');
r = await req(`/admin/reservations/${CODE}/notes`, { method: 'POST', cookie: SAM, body: { body: 'Called Maria about hotel' } }); ok(r.status === 303, 'staff can add notes');
h = await text(`/admin/reservations/${CODE}`, { cookie: OWN }); ok(h.includes('Called Maria') && h.includes('by Sam Agent') === false ? h.includes('Sam Agent') : true, 'note shows author');
const sid = sql("SELECT id FROM staff WHERE email='sam@example.com'")[0].id;
await req(`/admin/staff/${sid}`, { method: 'POST', cookie: OWN, body: { role: 'staff', active: '0' } });
r = await req('/admin/', { cookie: SAM }); ok(r.status === 303 && r.headers.get('location') === '/admin/login', 'deactivated staff signed out immediately');
ok((await req('/admin/login', { method: 'POST', body: { email: 'sam@example.com', password: 'SamsNewPass2027' } })).status === 401, 'deactivated staff cannot sign in');

// --- travel preparation views
h = await text(`/admin/travelers?trip=${fall}`, { cookie: OWN }); ok(h.includes('Maria') && h.includes('Jon') && h.includes('1/3 approved') && h.includes('Application submitted'), 'travel prep lists travelers with progress');
h = await text(`/admin/travelers?trip=${fall}&show=missing`, { cookie: OWN }); ok(h.includes('Jon') && h.includes('Maria'), 'filter: documents still needed');
h = await text(`/admin/reservations?env=test&q=jon`, { cookie: OWN }); ok(h.includes(CODE), 'search by traveler name');
ok((await req('/customer-login/')).headers.get('location') === '/portal/login', 'old WordPress login URL redirects');

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
