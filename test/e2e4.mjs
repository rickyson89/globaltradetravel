// Additional services (Visa Services, Flights + top-3 airports) and one-price trips.
// Run after ./test/reset.sh against `wrangler dev` + test/fake-services.mjs.
import { execSync } from 'node:child_process';
const B = 'http://127.0.0.1:8787', F = 'http://127.0.0.1:8788';
let pass = 0, fail = 0;
const ok = (c, m) => { if (c) pass++; else { fail++; console.log('FAIL:', m); } };
const sql = (q) => JSON.parse(execSync(`npx wrangler d1 execute globaltradetravel --local --json --command ${JSON.stringify(q)}`, { stdio: ['ignore', 'pipe', 'ignore'] }).toString())[0].results;
const post = (p, o, h = {}) => fetch(B + p, { method: 'POST', redirect: 'manual', headers: { 'Content-Type': 'application/x-www-form-urlencoded', Origin: B, ...h }, body: new URLSearchParams(o).toString() });

let r = await post('/admin/login', { email: 'business@globaltradetravel.com', password: 'local-admin-password' });
const A = { Cookie: r.headers.get('set-cookie').split(';')[0] };
const fall = sql("SELECT id FROM trips WHERE slug='fall-canton-fair-2027'")[0].id;
const tripBase = { title: 'Fall Canton Fair', slug: 'fall-canton-fair-2027', season: 'Fall 2027', status: 'published', sort: '3' };

// --- staff set prices
r = await post(`/admin/trips/${fall}`, { ...tripBase, visa_service: 'abc' }, A); ok(r.status === 200 && (await r.text()).includes('additional service prices'), 'bad service price rejected');
r = await post(`/admin/trips/${fall}`, { ...tripBase, visa_service: '250', flight_price: '1,450.00' }, A); ok(r.status === 303, 'service prices saved');
let t = sql(`SELECT visa_service_cents, flight_cents FROM trips WHERE id=${fall}`)[0];
ok(t.visa_service_cents === 25000 && t.flight_cents === 145000, 'stored $250 visa, $1,450 flight');
let h = await (await fetch(B + `/admin/trips/${fall}`, { headers: A })).text();
ok(h.includes('Set the trip price') && h.includes('value="250.00"') && h.includes('value="1450.00"'), 'editor shows one-price wording and service prices');
r = await post(`/admin/trips/${fall}/packages`, { name: 'Standard', price: '4000', discount: '0', services: '0', deposit_pct: '25', capacity: '', active: '1' }, A); ok(r.status === 303, 'trip price set');
const pkg = sql(`SELECT id FROM packages WHERE trip_id=${fall}`)[0].id;

// --- public pages
h = await (await fetch(B + '/trips/fall-canton-fair-2027/')).text();
ok(h.includes('Trip price') && h.includes('Visa Services') && h.includes('$250') && h.includes('$1,450') && h.includes('Additional services'), 'trip page shows one price + services');
h = await (await fetch(B + '/book/fall-canton-fair-2027/')).text();
ok(!h.includes('Choose your package') && h.includes('1. Travelers') && h.includes('per traveler'), 'one-price booking skips the package step');
ok(h.includes('name="t0_visa"') && h.includes('name="t0_flight"') && h.includes('t0_airport3') && h.includes('Miami / Fort Lauderdale') && h.includes('Los Angeles (LAX)') && h.includes('New York City'), 'add-on choices + airport list on form');
ok((h.match(/<option value="[A-Z]{3}"/g) || []).length === 9 * 3 * 9, '9 airports × 3 choices × 9 traveler slots');

// --- validation
const base = { package_id: String(pkg), travelers: '2', email: 'lead@example.com', phone: '+1 555 123 4567', pay_option: 'deposit', agree: '1',
  t0_first_name: 'Ana', t0_last_name: 'Ruiz', t1_first_name: 'Ben', t1_last_name: 'Lee' };
r = await post('/book/fall-canton-fair-2027/', { ...base, t0_flight: '1' }); ok(r.status === 400 && (await r.text()).includes('3 different preferred airports'), 'flight needs airports');
r = await post('/book/fall-canton-fair-2027/', { ...base, t0_flight: '1', t0_airport1: 'SEA', t0_airport2: 'SEA', t0_airport3: 'ATL' }); ok(r.status === 400, 'duplicate airports refused');
r = await post('/book/fall-canton-fair-2027/', { ...base, t0_flight: '1', t0_airport1: 'SEA', t0_airport2: 'XXX', t0_airport3: 'ATL' }); ok(r.status === 400, 'unknown airport refused');
ok(sql('SELECT COUNT(*) n FROM reservations WHERE trip_id=' + fall)[0].n === 0, 'no reservation from invalid add-on posts');

// --- booking: Ana takes visa + flight, Ben takes visa only
r = await post('/book/fall-canton-fair-2027/', { ...base, t0_visa: '1', t0_flight: '1', t0_airport1: 'SEA', t0_airport2: 'LAX', t0_airport3: 'SFO', t1_visa: '1',
  t1_airport1: 'MIA', t1_airport2: 'MCO', t1_airport3: 'ATL' /* ignored: Ben didn't pick flights */ });
ok(r.status === 303, 'booking with add-ons goes to Stripe');
const res = sql('SELECT * FROM reservations ORDER BY id DESC LIMIT 1')[0];
// 2 × $4,000 + 2 × $250 + 1 × $1,450 = $9,950; +10% = $10,945; deposit 25% = $2,736.25
ok(res.addons_cents === 195000 && res.subtotal_cents === 995000 && res.tax_cents === 99500 && res.total_cents === 1094500 && res.deposit_cents === 273625, 'pricing $9,950 + tax = $10,945, deposit $2,736.25');
ok(res.visa_count === 2 && res.flight_count === 1 && res.visa_unit_cents === 25000 && res.flight_unit_cents === 145000, 'add-on counts and locked prices');
const tr = sql(`SELECT * FROM travelers WHERE reservation_id=${res.id} ORDER BY position`);
ok(tr[0].addon_visa === 1 && tr[0].addon_flight === 1 && tr[0].airports === '["SEA","LAX","SFO"]', 'Ana: visa + flight, airports in order');
ok(tr[1].addon_visa === 1 && tr[1].addon_flight === 0 && tr[1].airports === null, 'Ben: visa only, no airports stored');
const pay = sql(`SELECT * FROM payments WHERE reservation_id=${res.id}`)[0];
const st = await (await fetch(F + '/_state')).json(); ok(st.sessions[pay.stripe_session_id].amount_total === 273625, 'Stripe charged $2,736.25');

// --- price change after booking doesn't change it
await post(`/admin/trips/${fall}`, { ...tripBase, visa_service: '999', flight_price: '' }, A);
ok(sql(`SELECT total_cents FROM reservations WHERE id=${res.id}`)[0].total_cents === 1094500, 'later price change leaves booking alone');
h = await (await fetch(B + '/book/fall-canton-fair-2027/')).text(); ok(h.includes('t0_visa') && !h.includes('t0_flight'), 'blank flight price = not offered');

// --- pay, then portal + staff views
await fetch(F + `/_pay/${pay.stripe_session_id}`, { method: 'POST' });
h = await (await fetch(B + `/book/done?session_id=${pay.stripe_session_id}`, { redirect: 'manual' })).text();
r = await fetch(B + `/book/done?session_id=${pay.stripe_session_id}`, { redirect: 'manual' });
const tc = (r.headers.get('set-cookie') || '').split(';')[0];
h = await (await fetch(B + `/portal/r/${res.code}`, { headers: { Cookie: tc } })).text();
ok(h.includes('Visa Services × 2') && h.includes('Flights × 1') && h.includes('Visa Services included') && h.includes('1. Seattle (SEA), 2. Los Angeles (LAX), 3. San Francisco (SFO)'), 'portal shows add-ons and airports');
h = await (await fetch(B + `/admin/reservations/${res.code}`, { headers: A })).text();
ok(h.includes('Paid add-ons') && h.includes('Visa Services: $250 × 2') && h.includes('Flights: $1,450 × 1') && h.includes('1. Seattle (SEA)'), 'staff reservation shows add-ons');
h = await (await fetch(B + `/admin/travelers?show=flight_service`, { headers: A })).text();
ok(h.includes('Ana') && !h.includes('>Ben') && h.includes('SEA › LAX › SFO'), 'Travel Prep filter: paid flights to book');
h = await (await fetch(B + `/admin/travelers?show=visa_service`, { headers: A })).text();
ok(h.includes('Ana') && h.includes('Ben'), 'Travel Prep filter: paid visa services');

// --- deleting prices and services
r = await post(`/admin/trips/${fall}/packages`, { name: 'Private room', price: '5000', discount: '0', services: '0', deposit_pct: '25', capacity: '', active: '1' }, A);
const extra = sql(`SELECT id FROM packages WHERE trip_id=${fall} AND name='Private room'`)[0].id;
h = await (await fetch(B + `/admin/trips/${fall}`, { headers: A })).text();
ok(h.includes(`/admin/trips/${fall}/packages/${extra}/delete`) && h.includes('Remove Visa Services'), 'editor has Delete and Remove buttons');
r = await post(`/admin/trips/${fall}/packages/${extra}/delete`, {}, A); ok(r.status === 303 && r.headers.get('location').includes('pkg_deleted'), 'unused price deleted');
ok(sql(`SELECT COUNT(*) n FROM packages WHERE id=${extra}`)[0].n === 0, 'unused price row gone');
r = await post(`/admin/trips/${fall}/packages/${pkg}/delete`, {}, A); ok(r.status === 303 && r.headers.get('location').includes('pkg_hidden'), 'booked price hidden instead');
const hidden = sql(`SELECT deleted_at, active FROM packages WHERE id=${pkg}`)[0]; ok(hidden.deleted_at && hidden.active === 0, 'booked price kept but marked deleted');
h = await (await fetch(B + `/admin/trips/${fall}`, { headers: A })).text(); ok(!h.includes(`packages/${pkg}/delete`) && h.includes('Set the trip price'), 'deleted price no longer in editor');
h = await (await fetch(B + '/trips/fall-canton-fair-2027/')).text(); ok(h.includes('announced soon') && !h.includes('Book This Trip'), 'trip page: no price, no Book button');
ok((await fetch(B + '/book/fall-canton-fair-2027/', { redirect: 'manual' })).status === 302, 'booking closed with no price');
h = await (await fetch(B + `/admin/reservations/${res.code}`, { headers: A })).text(); ok(h.includes('Standard') && h.includes('$10,945'), 'existing booking unaffected');
r = await post(`/admin/trips/${fall}/packages/${pkg}`, { name: 'Revive', price: '1', discount: '0', services: '0', deposit_pct: '25', capacity: '', active: '1' }, A);
ok(sql(`SELECT name FROM packages WHERE id=${pkg}`)[0].name === 'Standard', 'deleted price cannot be edited back');
r = await post(`/admin/trips/${fall}/services/visa/remove`, {}, A); ok(r.status === 303, 'visa service removed');
ok(sql(`SELECT visa_service_cents v FROM trips WHERE id=${fall}`)[0].v === null, 'visa price cleared');
r = await post(`/admin/trips/${fall}/services/bogus/remove`, {}, A); ok(r.status === 303, 'unknown service ignored');

// --- deleting trips
const summer = sql("SELECT id FROM trips WHERE slug='summer-business-trip-2027'")[0].id;
await post(`/admin/trips/${summer}/packages`, { name: 'Standard', price: '3000', discount: '0', services: '0', deposit_pct: '25', capacity: '', active: '1' }, A);
h = await (await fetch(B + '/admin/trips', { headers: A })).text(); ok(h.includes(`/admin/trips/${summer}/delete`), 'trip list has Delete');
r = await post(`/admin/trips/${summer}/delete`, {}, A); ok(r.status === 303 && r.headers.get('location').includes('trip_deleted'), 'unbooked trip deleted');
ok(sql(`SELECT COUNT(*) n FROM trips WHERE id=${summer}`)[0].n === 0 && sql(`SELECT COUNT(*) n FROM packages WHERE trip_id=${summer}`)[0].n === 0, 'trip and its prices removed');
ok((await fetch(B + '/trips/summer-business-trip-2027/')).status === 404, 'deleted trip page 404');
r = await post(`/admin/trips/${fall}/delete`, {}, A); ok(r.status === 303 && r.headers.get('location').includes('trip_hidden'), 'booked trip hidden instead');
const ft = sql(`SELECT * FROM trips WHERE id=${fall}`)[0]; ok(ft.deleted_at && ft.slug === `fall-canton-fair-2027-deleted-${fall}`, 'booked trip kept, web address freed');
h = await (await fetch(B + '/admin/trips', { headers: A })).text(); ok(!h.includes('Fall Canton Fair') && !h.includes('Summer Business Trip'), 'deleted trips gone from list');
h = await (await fetch(B + '/trips/')).text(); ok(!h.includes('Fall Canton Fair') && !h.includes('Summer Business Trip'), 'deleted trips gone from website');
ok((await fetch(B + `/admin/trips/${fall}`, { headers: A, redirect: 'manual' })).status === 302, 'deleted trip editor redirects');
h = await (await fetch(B + `/admin/reservations/${res.code}`, { headers: A })).text(); ok(h.includes('Fall Canton Fair') && h.includes('$10,945'), 'booking keeps its trip');
r = await post('/admin/trips/new', { title: 'Fall Canton Fair 2027', slug: 'fall-canton-fair-2027', status: 'draft', sort: '0' }, A); ok(r.status === 303, 'new trip can reuse the old web address');

// --- trip-wide seats + 60-day booking cutoff
const sp = sql("SELECT id FROM trips WHERE slug='spring-canton-fair-2027'")[0].id;
const spBase = { title: 'Spring Canton Fair', slug: 'spring-canton-fair-2027', status: 'published', sort: '1', start_date: '2027-04-13', end_date: '2027-04-27' };
r = await post(`/admin/trips/${sp}`, { ...spBase, capacity: '2' }, A); ok(r.status === 303 && sql(`SELECT capacity FROM trips WHERE id=${sp}`)[0].capacity === 2, 'trip seats saved');
r = await post(`/admin/trips/${sp}`, { ...spBase, capacity: '-1' }, A); ok(r.status === 200, 'bad seats rejected');
await post(`/admin/trips/${sp}/packages`, { name: 'Shared room', price: '4999', discount: '0', services: '0', deposit_pct: '25', capacity: '', active: '1' }, A);
await post(`/admin/trips/${sp}/packages`, { name: 'Single room', price: '5499', discount: '0', services: '0', deposit_pct: '25', capacity: '', active: '1' }, A);
const [shared, single] = sql(`SELECT id FROM packages WHERE trip_id=${sp} AND deleted_at IS NULL ORDER BY price_cents`).map((x) => x.id);
const one = (pid) => ({ package_id: String(pid), travelers: '1', email: 'x@example.com', phone: '+1 555 123 4567', pay_option: 'deposit', agree: '1', t0_first_name: 'A', t0_last_name: 'B' });
ok((await post('/book/spring-canton-fair-2027/', one(shared))).status === 303, 'seat 1 (shared)');
ok((await post('/book/spring-canton-fair-2027/', one(single))).status === 303, 'seat 2 (single)');
r = await post('/book/spring-canton-fair-2027/', one(shared)); ok(r.status === 409, 'trip seats shared across room types — 3rd refused');
h = await (await fetch(B + '/trips/spring-canton-fair-2027/')).text(); ok(h.includes('Sold out'), 'trip page says sold out');
const soon = new Date(Date.now() + 50 * 864e5).toISOString().slice(0, 10), later = new Date(Date.now() + 120 * 864e5).toISOString().slice(0, 10);
await post(`/admin/trips/${sp}`, { ...spBase, capacity: '', start_date: soon, end_date: '' }, A);
h = await (await fetch(B + '/trips/spring-canton-fair-2027/')).text(); ok(h.includes('Booking closed') && !h.includes('Book This Trip'), 'within 60 days: booking closed');
ok((await fetch(B + '/book/spring-canton-fair-2027/', { redirect: 'manual' })).status === 302, 'within 60 days: booking page redirects');
r = await post('/book/spring-canton-fair-2027/', one(shared)); ok(r.status === 409 && (await r.text()).includes('60 days'), 'within 60 days: booking refused');
await post(`/admin/trips/${sp}`, { ...spBase, capacity: '', start_date: later, end_date: '' }, A);
h = await (await fetch(B + '/trips/spring-canton-fair-2027/')).text(); ok(h.includes('Book This Trip') && h.includes('Book by') && h.includes('closes 60 days before departure'), '120 days out: open with book-by date');

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
