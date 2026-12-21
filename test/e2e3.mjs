// Daily job checks (wrangler dev must run with --test-scheduled). Run after e2e.mjs and e2e2.mjs.
import { execSync } from 'node:child_process';
const B = 'http://127.0.0.1:8787', F = 'http://127.0.0.1:8788';
let pass = 0, fail = 0;
const ok = (c, m) => { if (c) pass++; else { fail++; console.log('FAIL:', m); } };
const sql = (q) => JSON.parse(execSync(`npx wrangler d1 execute globaltradetravel --local --json --command ${JSON.stringify(q)}`, { stdio: ['ignore', 'pipe', 'ignore'] }).toString())[0].results;
const state = async () => { for (let i = 0; ; i++) { try { return await (await fetch(F + '/_state')).json(); } catch (e) { if (i > 1) throw e; } } };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const post = (p, o) => fetch(B + p, { method: 'POST', redirect: 'manual', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(o).toString() });
const cron = () => fetch(B + '/cdn-cgi/handler/scheduled?cron=0+15+*+*+*');

const fall = sql("SELECT id FROM trips WHERE slug='fall-canton-fair-2027'")[0].id;
const pkg = sql(`SELECT id FROM packages WHERE trip_id=${fall}`)[0].id;
// The trip is now 40 days out, inside the 60-day booking cutoff: open it briefly to make the test bookings.
const orig = { start_date: new Date(Date.now() + 70 * 86400000).toISOString().slice(0, 10) }; // balance due (60 days before) falls 10 days from now
const early = new Date(Date.now() + 120 * 86400000).toISOString().slice(0, 10);
const book = async (o) => { sql(`UPDATE trips SET start_date='${early}' WHERE id=${fall}`); const r = await post('/book/fall-canton-fair-2027/', o); sql(`UPDATE trips SET start_date='${orig.start_date}' WHERE id=${fall}`); return r; };
await book({ package_id: String(pkg), travelers: '1', email: 'remind@example.com', phone: '5551112222', pay_option: 'deposit', agree: '1', t0_first_name: 'Rita', t0_last_name: 'Reminder' });
let res = sql("SELECT * FROM reservations WHERE lead_email='remind@example.com'")[0];
const pay = sql(`SELECT * FROM payments WHERE reservation_id=${res.id}`)[0];
await fetch(F + `/_pay/${pay.stripe_session_id}`, { method: 'POST' });
await fetch(B + `/book/done?session_id=${pay.stripe_session_id}`);
await book({ package_id: String(pkg), travelers: '1', email: 'stale@example.com', phone: '5551112222', pay_option: 'deposit', agree: '1', t0_first_name: 'Sal', t0_last_name: 'Stale' });
sql("UPDATE reservations SET created_at=strftime('%Y-%m-%dT%H:%M:%SZ','now','-3 hours') WHERE lead_email='stale@example.com'");
const tid = sql(`SELECT id FROM travelers WHERE reservation_id=${res.id}`)[0].id;
sql(`INSERT INTO documents (reservation_id, traveler_id, doc_type, requested_at) VALUES (${res.id}, ${tid}, 'passport', strftime('%Y-%m-%dT%H:%M:%SZ','now','-6 days'))`);

const before = (await state()).emails.length;
let r = await cron(); ok(r.status === 200, 'scheduled handler ran');
await wait(800);
let st = await state(); const fresh = st.emails.slice(before).filter((e) => e.to[0] === 'remind@example.com');
ok(fresh.some((e) => /balance is due soon/i.test(e.subject)), 'balance-due reminder sent');
ok(fresh.some((e) => /Documents still needed/.test(e.subject)), 'documents reminder sent');
ok(fresh.every((e) => e.html.includes('/portal/r/' + res.code)), 'reminders link to the portal');
ok(sql("SELECT status FROM reservations WHERE lead_email='stale@example.com'")[0].status === 'expired', 'stale unpaid checkout expired');
await cron(); await wait(800);
st = await state(); ok(st.emails.slice(before).filter((e) => e.to[0] === 'remind@example.com').length === fresh.length, 'reminders not repeated');

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
