import { html, raw, Raw } from './html';
import { page, ICON, img, dateRange, shortRange, fmtDate } from './layout';
import { json, bookingWindowOpen, bookByDate, BOOKING_CLOSES_DAYS, type Trip, type Package } from '../db';
import { money, quote } from '../pricing';

export interface TripCard { trip: Trip; from: number | null; bookable: boolean }

/** Gold date ribbon across the top-left of a trip photo (nothing when the trip has no dates yet). */
const ribbon = (t: Trip) => t.cancelled ? html`<span class="ribbon cancelled"><span>Cancelled${t.start_date ? ` · ${shortRange(t.start_date, t.end_date)}` : ''}</span></span>`
  : t.start_date ? html`<span class="ribbon">${ICON.cal}<span>${shortRange(t.start_date, t.end_date)}</span></span>` : '';

const card = (c: TripCard) => html`
<a class="trip-card${c.trip.cancelled ? ' is-cancelled' : ''}" href="/trips/${c.trip.slug}/">
  <div class="photo"><img src="${img(c.trip.image)}" alt="${c.trip.title}" loading="lazy">${ribbon(c.trip)}</div>
  <div class="body">
    <div class="season">${c.trip.season || ''}</div>
    <h3>${c.trip.title}</h3>
    <p>${c.trip.summary || ''}</p>
    <div class="tags">${c.trip.tags || ''}</div>
    ${c.trip.start_date || c.from != null || c.trip.status === 'closed' ? html`
    <div class="meta">
      <span>${dateRange(c.trip.start_date, c.trip.end_date) || (c.trip.status === 'closed' ? '' : 'Dates coming soon')}</span>
      ${c.trip.cancelled ? html`<span class="badge cancelled">Trip cancelled</span>` : c.trip.status === 'closed' || !bookingWindowOpen(c.trip) ? html`<span class="badge closed">Booking closed</span>` : c.from != null ? html`<span>From <strong>${money(c.from)}</strong></span>` : ''}
    </div>` : ''}
  </div>
</a>`;

const FAQ: [string, string][] = [
  ['What is the Canton Fair?', "The Canton Fair, officially known as the China Import and Export Fair, is one of the world's largest international trade exhibitions, held in Guangzhou, China. It connects international buyers with manufacturers and suppliers across a wide range of industries."],
  ['Do I need business experience to join a trip?', 'No. Our business trips are designed for entrepreneurs, business owners, professionals, and individuals interested in exploring international trade opportunities. Previous importing or sourcing experience is not required.'],
  ['Are international flights included?', 'Airfare depends on the specific travel package. Travelers may select flight arrangements during booking when available or arrange their own flights. Review your trip details for the applicable inclusions.'],
  ['Do I need a visa to travel to China?', 'Visa requirements depend on your nationality, passport, travel purpose, and applicable immigration policies. GTT offers visa assistance when selected, but visa approval is determined by the relevant Chinese authorities.'],
  ['What type of accommodations are provided?', 'Our packages generally include comfortable hotel accommodations selected for convenience and accessibility to planned business activities. Hotel details vary by trip.'],
  ['Can I attend multiple phases of the Canton Fair?', 'Yes, depending on the trip dates and package selected. Each Canton Fair phase focuses on different product categories, so travelers should choose the trip that best matches their business interests.'],
  ['Will I be able to visit factories and meet suppliers?', 'Our business itineraries may include factory visits and supplier meetings. Travelers may also coordinate additional supplier appointments based on their business interests, schedule, and availability.'],
  ['Am I required to purchase products during the trip?', 'No. Purchasing products is entirely optional. You can attend exhibitions, explore products, meet suppliers, and evaluate business opportunities without making purchases.'],
  ['Are meals and transportation included?', 'Our China delegation packages generally include hotel breakfasts, organized group dinners, and scheduled ground transportation according to the itinerary. Specific inclusions are listed in each package.'],
];

const INCLUDED: [string, string][] = [
  ['Flights on select packages', '<path d="M2 16l20-7-2-3-7 3-5-4-2 1 3 5-4 2-2-1-1 1z"/><path d="M3 21h18"/>'],
  ['Hotel accommodations', '<path d="M3 20V8l9-5 9 5v12"/><path d="M3 20h18M8 20v-6h8v6"/>'],
  ['Breakfast and group dinners', '<path d="M4 3v8a3 3 0 0 0 3 3v7M7 3v6M10 3v8a3 3 0 0 1-3 3"/><path d="M18 21V3c-2 1-3 4-3 7v3h3"/>'],
  ['Buses and trains', '<rect x="4" y="3" width="16" height="14" rx="3"/><path d="M4 11h16M8 21l2-4M16 21l-2-4"/>'],
  ['Factory visits and supplier meetings', '<path d="M2 21V10l6 4V10l6 4V5h4l2 16z"/><path d="M2 21h20"/>'],
  ['Visa assistance', '<rect x="5" y="2" width="14" height="20" rx="2"/><circle cx="12" cy="10" r="3"/><path d="M9 17h6"/>'],
];

export function homePage(cards: TripCard[]): Response {
  const body = html`
<section class="hero">
  <div class="shade"><div class="wrap">
    <div class="eyebrow" style="color:#d6ad60">International business travel</div>
    <h1 class="serif">Explore the World.<br><span>Expand Your Opportunities.</span></h1>
    <p class="lead">Discover international business trips, sourcing experiences, and global opportunities.</p>
    <div class="ctas"><a class="btn btn-gold" href="#trips">See Upcoming Trips ${ICON.arrow}</a><a class="btn btn-ghost" href="#about">About Us</a></div>
    <div class="trust"><span>${ICON.shield}Secure online booking</span><span>${ICON.card}From 10% down, pay over time</span><span>${ICON.globe}Trade fairs &amp; factory visits</span></div>
  </div></div>
</section>

<section class="trips" id="trips">
  <div class="wrap">
    <div class="kicker">Global Trade Travel • ${new Date().getUTCFullYear() + 1}</div>
    <h2>Explore Our China Business Trips</h2>
    <p class="sub">Unique opportunities to discover products, connect with suppliers, and expand your business internationally.</p>
    ${cards.length ? html`<div class="grid3">${cards.slice(0, 3).map(card)}</div>` : html`<p class="sub">New trips are being scheduled. <a href="mailto:business@globaltradetravel.com" style="color:#8a6420">Email us</a> to hear first when booking opens.</p>`}
    <a class="all" href="/trips/">Explore All Business Trips ${ICON.arrow}</a>
  </div>
</section>

<section class="finance">
  <div class="wrap"><div class="band">
    <div>
      <div class="eyebrow" style="color:#d6ad60">Flexible payments</div>
      <h2 class="serif">Reserve today from 10% down.</h2>
      <p>Choose a 10%, 15%, 25% or 50% deposit and spread the rest over up to 18 monthly installments. Pay it off within 90 days of your deposit and you pay no interest.</p>
      <a class="btn btn-gold" href="/trips/">Find a Trip</a>
    </div>
    <div class="stats">
      <div class="stat"><b>10–50%</b><span>deposit — you choose</span></div>
      <div class="stat"><b>90 days</b><span>interest-free from your deposit</span></div>
      <div class="stat"><b>18</b><span>installments maximum</span></div>
      <div class="stat"><b>60 days</b><span>before departure, paid in full</span></div>
    </div>
  </div></div>
</section>

<section class="about" id="about">
  <div class="wrap">
    <div class="pic"><img src="/images/gtt-delegation.jpg" alt="Global Trade Travel delegation" loading="lazy"></div>
    <div class="txt">
      <div class="eyebrow">About us</div>
      <h2 class="title serif" style="margin-bottom:22px">Business travel with purpose</h2>
      <p>At Global Trade Travel we specialize in organizing international business trips, trade delegations, and curated travel experiences that connect entrepreneurs, business owners, and professionals with opportunities around the world.</p>
      <p>From international trade fairs and factory visits to business networking and cultural exploration, our carefully planned journeys are designed to provide valuable experiences beyond traditional tourism.</p>
      <p>Our goal is to make international business travel more accessible, organized, and rewarding by helping travelers navigate unfamiliar markets, establish global relationships, and explore new opportunities with confidence.</p>
      <div class="tagline">Global Trade Travel — Connecting Entrepreneurs to Global Opportunities.</div>
    </div>
  </div>
</section>

<section class="included" id="included">
  <div class="wrap">
    <div class="txt">
      <div class="eyebrow">What's included</div>
      <h2 class="title serif">Everything planned, so you can focus on business</h2>
      <div class="list">${INCLUDED.map(([t, p]) => html`<div class="item"><svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="#d6ad60" stroke-width="1.8" aria-hidden="true">${raw(p)}</svg>${t}</div>`)}</div>
      <div class="note">Exact inclusions vary by package and are listed on each trip page.</div>
    </div>
    <div class="pic"><img src="/images/Factory-Tour-and-Production-Line-Briefing.png" alt="Factory tour and production line briefing" loading="lazy"></div>
  </div>
</section>

<section class="faq" id="faq">
  <div class="wrap">
    <div style="text-align:center"><div class="eyebrow">FAQ</div><h2 class="title serif">Frequently Asked Questions</h2></div>
    <div class="box">
      ${FAQ.map(([q, a], i) => html`<details ${i === 0 ? raw('open') : ''}><summary>${q}</summary><p>${a}</p></details>`)}
      <details><summary>What is your cancellation and refund policy?</summary><p>Payments are non-refundable. Instead, you can move your booking to a different trip up to 90 days before your trip starts, right from your Traveler Portal. Refunds are only given if Global Trade Travel is at fault, for example if we cancel the trip. <a href="/cancellation-policy/">Read the cancellation &amp; transfer policy</a>.</p></details>
    </div>
    <div class="still">
      <div><h3 class="serif">Still Have Questions?</h3><p>Our team is happy to help you choose the right trip.</p></div>
      <div class="ctas"><a class="btn btn-gold" href="mailto:business@globaltradetravel.com">${ICON.mail} Contact Our Team</a><a class="btn btn-wa" href="https://wa.me/19414679063" target="_blank" rel="noopener">${ICON.wa} WhatsApp Us</a></div>
    </div>
  </div>
</section>`;
  return page({ title: 'Global Trade Travel — International Business Trips to China', active: 'home', canonical: '/' }, body);
}

export function tripsPage(cards: TripCard[]): Response {
  const body = html`
<section class="page-hero"><div class="shade"><div class="wrap">
  <div class="eyebrow">Upcoming departures</div>
  <h1 class="serif">Business Trips</h1>
  <p>Choose your trip and reserve your seat with a deposit from 10%. Pay the rest in installments.</p>
</div></div></section>
<section class="trips" style="padding-top:56px">
  <div class="wrap">
    ${cards.length ? html`<div class="grid3">${cards.map(card)}</div>` : html`<p class="sub">New trips are being scheduled. <a href="mailto:business@globaltradetravel.com" style="color:#8a6420">Email us</a> to hear first when booking opens.</p>`}
  </div>
</section>`;
  return page({ title: 'Business Trips — Global Trade Travel', active: 'trips', canonical: '/trips/' }, body);
}

export function tripDetailPage(trip: Trip, pkgs: { pkg: Package; left: number | null }[], taxBp: number, feeBp = 0): Response {
  const itinerary = json<{ day: string; title: string; body?: string }[]>(trip.itinerary, []);
  const inc = json<string[]>(trip.included, []);
  const exc = json<string[]>(trip.excluded, []);
  const para = (t: string | null) => (t || '').split(/\n{2,}/).filter(Boolean).map((p) => html`<p>${p}</p>`);
  const windowOpen = bookingWindowOpen(trip), bookBy = bookByDate(trip);
  const soldOut = pkgs.length > 0 && !pkgs.some((p) => p.left === null || p.left > 0);
  const open = !trip.cancelled && trip.status === 'published' && windowOpen && pkgs.length > 0 && !soldOut;
  const body = html`
<section class="page-hero"><div class="shade"><div class="wrap">
  <a class="crumb" href="/trips/">${ICON.back} All trips</a>
  <div class="eyebrow" style="margin-top:22px">${[trip.season, trip.location].filter(Boolean).join(' · ')}</div>
  <h1 class="serif">${trip.title}</h1>
  <div style="display:flex;gap:26px;flex-wrap:wrap;color:#d3dbe7">
    ${trip.start_date ? html`<span style="display:flex;gap:8px;align-items:center">${ICON.cal}${dateRange(trip.start_date, trip.end_date)}</span>` : html`<span style="display:flex;gap:8px;align-items:center">${ICON.cal}Dates coming soon</span>`}
    ${trip.location ? html`<span style="display:flex;gap:8px;align-items:center">${ICON.pin}${trip.location}</span>` : ''}
  </div>
</div></div></section>
<section class="detail"><div class="wrap"><div class="cols">
  <div class="main">
    ${trip.cancelled ? html`<div class="alert err" style="font-size:16px"><strong>This trip has been cancelled.</strong> It is no longer available to book. Please see our other trips, or email <a href="mailto:business@globaltradetravel.com" style="color:inherit">business@globaltradetravel.com</a> with any questions.</div>` : ''}
    <div class="photo cover-wrap"><img class="cover" src="${img(trip.image)}" alt="${trip.title}">${ribbon(trip)}</div>
    <div class="card"><h2>Overview</h2>${para(trip.overview || trip.summary)}</div>
    ${itinerary.length ? html`<div class="card"><h2>Itinerary</h2><div class="itin">${itinerary.map((d) => html`<div class="row"><div class="day">${d.day}</div><div><strong style="color:#0b1d35">${d.title}</strong>${d.body ? html`<div class="muted">${d.body}</div>` : ''}</div></div>`)}</div></div>` : ''}
    ${trip.hotel || trip.transportation ? html`<div class="card two">
      ${trip.hotel ? html`<div><div class="eyebrow">Hotel</div>${para(trip.hotel)}</div>` : ''}
      ${trip.transportation ? html`<div><div class="eyebrow">Transportation</div>${para(trip.transportation)}</div>` : ''}
    </div>` : ''}
    ${inc.length || exc.length ? html`<div class="card two">
      <div><h2 style="font-size:20px">Included</h2><ul class="checks">${inc.map((x) => html`<li>${ICON.check}${x}</li>`)}</ul></div>
      <div><h2 style="font-size:20px">Not included</h2><ul class="checks">${exc.map((x) => html`<li>${ICON.cross}${x}</li>`)}</ul></div>
    </div>` : ''}
    <div class="card"><h2 style="font-size:20px">Policies</h2>${trip.policies ? para(trip.policies) : ''}
      <p>Payments are non-refundable. You can move your booking to a different trip up to 90 days before departure. See the <a href="/cancellation-policy/" style="color:#8a6420">Cancellation &amp; Transfer Policy</a> and <a href="/terms/" style="color:#8a6420">Terms</a>.</p></div>
  </div>
  <aside class="card aside">
    <h2 style="font-size:22px">${pkgs.length > 1 ? 'Packages' : 'Trip price'}</h2>
    ${pkgs.length ? pkgs.map(({ pkg, left }) => {
      const q = quote(pkg, 1, taxBp, undefined, feeBp);
      const extras = `${taxBp / 100}% tax${feeBp ? ` + ${feeBp / 100}% service fee` : ''}`;
      return html`<div class="pkg"><div><div class="nm">${pkg.name}</div>${pkg.description ? html`<div class="muted">${pkg.description}</div>` : ''}
        ${left !== null && left <= 5 ? html`<div class="muted" style="color:#8a1f11">${left > 0 ? `${left} seat${left === 1 ? '' : 's'} left` : 'Sold out'}</div>` : ''}</div>
        <div class="pr">${pkg.discount_cents ? html`<s>${money(pkg.price_cents)}</s>` : ''}<b>${money(pkg.price_cents - Math.min(pkg.discount_cents, pkg.price_cents))}</b><div class="muted">per traveler</div></div></div>
        ${pkg.services_cents ? html`<div class="muted" style="margin:-4px 0 10px">+ ${money(pkg.services_cents)} services, ${extras} · deposit from ${money(Math.round(q.total_cents * 10 / 100))}</div>` : html`<div class="muted" style="margin:-4px 0 10px">+ ${extras} · deposit from ${money(Math.round(q.total_cents * 10 / 100))}</div>`}`;
    }) : html`<p class="muted">Pricing for this trip will be announced soon.</p>`}
    ${trip.visa_service_cents != null || trip.flight_cents != null ? html`<div style="margin:6px 0 14px"><div class="eyebrow" style="margin-bottom:6px">Additional services</div>
      ${trip.visa_service_cents != null ? html`<div class="sumrow"><span>Visa Services</span><span>${money(trip.visa_service_cents)} <span class="muted">/ traveler</span></span></div>` : ''}
      ${trip.flight_cents != null ? html`<div class="sumrow"><span>Round-trip flight</span><span>${money(trip.flight_cents)} <span class="muted">/ traveler</span></span></div>` : ''}
      <div class="muted" style="font-size:13px;margin-top:4px">Optional — add them when you book.</div></div>` : ''}
    <div class="due" style="font-size:14px;color:#c3cddb">Reserve with a <strong>10%, 15%, 25% or 50%</strong> deposit. Pay the rest in installments — no interest for 90 days, then 7% a year. Everything is due 60 days before departure.</div>
    ${trip.cancelled ? html`<a class="btn btn-navy" style="width:100%" href="/trips/">Trip cancelled — see other trips</a>`
      : open ? html`<a class="btn btn-gold" style="width:100%;font-size:16px" href="/book/${trip.slug}/">Book This Trip ${ICON.arrow}</a>`
      : html`<a class="btn btn-navy" style="width:100%" href="mailto:business@globaltradetravel.com?subject=${encodeURIComponent('Interested in ' + trip.title)}">${trip.status === 'closed' || !windowOpen ? 'Booking closed — contact us' : soldOut ? 'Sold out — join the waitlist' : 'Get notified when booking opens'}</a>`}
    ${open && bookBy ? html`<p class="muted" style="text-align:center;margin:10px 0 0;font-size:14px">Book by ${fmtDate(bookBy)} · online booking closes ${BOOKING_CLOSES_DAYS} days before departure</p>` : ''}
    <p class="muted" style="text-align:center;margin:12px 0 0">Secure checkout by Stripe</p>
  </aside>
</div></div></section>`;
  return page({ title: `${trip.title} — Global Trade Travel`, description: trip.summary || undefined, active: 'trips', canonical: `/trips/${trip.slug}/` }, body);
}

export function textPage(title: string, content: Raw): Response {
  return page({ title: `${title} — Global Trade Travel` }, html`
<section class="page-hero"><div class="shade"><div class="wrap"><h1 class="serif">${title}</h1></div></div></section>
<section class="detail"><div class="wrap" style="max-width:860px"><div class="card">${content}</div></div></section>`);
}

export function notFound(): Response {
  const r = textPage('Page not found', html`<p>We couldn't find that page.</p><p><a class="btn btn-gold" href="/trips/">See our trips</a></p>`);
  return new Response(r.body, { status: 404, headers: r.headers });
}
