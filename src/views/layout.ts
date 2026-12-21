import { html, raw, Raw } from './html';

export const ICON = {
  arrow: raw('<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M5 12h14M13 6l6 6-6 6"/></svg>'),
  back: raw('<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M19 12H5M11 6l-6 6 6 6"/></svg>'),
  check: raw('<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#8a6420" stroke-width="2.4" aria-hidden="true"><path d="M5 12l5 5 9-10"/></svg>'),
  cross: raw('<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#a5483a" stroke-width="2.2" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>'),
  cal: raw('<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#d6ad60" stroke-width="2" aria-hidden="true"><rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4"/></svg>'),
  pin: raw('<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#d6ad60" stroke-width="2" aria-hidden="true"><path d="M12 21s-7-6.2-7-11a7 7 0 0 1 14 0c0 4.8-7 11-7 11z"/><circle cx="12" cy="10" r="2.5"/></svg>'),
  shield: raw('<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#d6ad60" stroke-width="2" aria-hidden="true"><path d="M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z"/></svg>'),
  card: raw('<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#d6ad60" stroke-width="2" aria-hidden="true"><rect x="3" y="5" width="18" height="14" rx="2"/><path d="M3 10h18"/></svg>'),
  globe: raw('<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#d6ad60" stroke-width="2" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c3 3.5 3 14.5 0 18M12 3c-3 3.5-3 14.5 0 18"/></svg>'),
  mail: raw('<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><rect x="3" y="5" width="18" height="14" rx="2"/><path d="M3 7l9 6 9-6"/></svg>'),
  wa: raw('<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M3 21l1.7-4.6A9 9 0 1 1 8 19.5z"/><path d="M9 9.5c0 3 2.5 5.5 5.5 5.5l1-1.5-2-1-1 .8c-1-.4-1.9-1.3-2.3-2.3l.8-1-1-2z"/></svg>'),
};

export const img = (name: string | null | undefined) => '/images/' + encodeURIComponent(name || 'gtt-banner-skyline.jpg');

export interface PageOpts { title: string; description?: string; active?: 'home' | 'trips' | 'about' | 'faq'; noindex?: boolean; canonical?: string }

export function page(o: PageOpts, body: Raw): Response {
  const nav = (href: string, label: string, key?: string) => html`<a href="${href}" class="${o.active === key ? 'on' : ''}">${label}</a>`;
  const doc = html`<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${o.title}</title>
<meta name="description" content="${o.description || 'Guided international business trips, trade fair delegations and sourcing experiences in China. Reserve with 25% down.'}">
${o.noindex ? raw('<meta name="robots" content="noindex">') : ''}
${o.canonical ? html`<link rel="canonical" href="${o.canonical}">` : ''}
<meta property="og:title" content="${o.title}">
<meta property="og:image" content="/images/gtt-banner-skyline.jpg">
<link rel="icon" href="/images/favicon.png">
<link rel="stylesheet" href="/css/site.css?v=6">
</head>
<body>
<a class="skip" href="#main">Skip to main content</a>
<header class="gtt-hdr">
  <input type="checkbox" id="menu-toggle" aria-label="Open menu">
  <div class="bar">
    <a class="logo" href="/" aria-label="Global Trade Travel home">
      <img src="/images/Global-Trade-Travel-Logo-1.png" alt="Global Trade Travel" onerror="this.parentNode.classList.add('noimg')">
      <span class="txt">Global Trade Travel</span>
    </a>
    <nav aria-label="Main menu">
      ${nav('/', 'Home', 'home')}
      ${nav('/trips/', 'Trips', 'trips')}
      ${nav('/#about', 'About', 'about')}
      ${nav('/#faq', 'FAQ', 'faq')}
      <a href="mailto:business@globaltradetravel.com">Contact</a>
      <a href="/portal/" style="display:flex;gap:6px;align-items:center"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><circle cx="12" cy="8" r="4"/><path d="M4 21c1.5-4 4.5-6 8-6s6.5 2 8 6"/></svg>Traveler Portal</a>
    </nav>
    <a class="cta" href="/trips/">Explore Trips <span class="arrow">→</span></a>
    <label class="burger" for="menu-toggle" aria-hidden="true"><span></span><span></span><span></span></label>
  </div>
  <div class="drawer">
    <a href="/">Home</a><a href="/trips/">Trips</a><a href="/#about">About</a><a href="/#faq">FAQ</a>
    <a href="mailto:business@globaltradetravel.com">Contact</a>
    <a href="/portal/">Traveler Portal</a>
  </div>
</header>
<main id="main">${body}</main>
<footer class="footer">
  <div class="wrap">
    <div class="top">
      <div class="brand">
        <div class="name">Global Trade Travel</div>
        <div>Connecting Entrepreneurs to Global Opportunities.</div>
      </div>
      <div class="cols">
        <div><strong>Explore</strong><a href="/trips/">Business Trips</a><a href="/#about">About</a><a href="/#included">What's Included</a><a href="/#faq">FAQ</a></div>
        <div><strong>Travelers</strong><a href="/portal/">Traveler Portal</a><a href="/portal/">Make a payment</a><a href="/portal/">Upload documents</a></div>
        <div><strong>Contact</strong><a href="mailto:business@globaltradetravel.com">business@globaltradetravel.com</a><a href="https://wa.me/19414679063" target="_blank" rel="noopener">WhatsApp +1 941-467-9063</a><a href="mailto:refunds@globaltradetravel.com">refunds@globaltradetravel.com</a></div>
        <div><strong>Policies</strong><a href="/terms/">Terms &amp; Conditions</a><a href="/cancellation-policy/">Cancellation Policy</a><a href="/privacy/">Privacy Policy</a></div>
      </div>
    </div>
    <div class="bottom"><span>© ${new Date().getUTCFullYear()} Global Trade Travel. All rights reserved.</span><span>Explore the World. Expand Your Opportunities.</span></div>
  </div>
</footer>
</body>
</html>`;
  return new Response(doc.value, { headers: { 'Content-Type': 'text/html; charset=utf-8' } });
}

export function fmtDate(d: string | null | undefined): string {
  if (!d) return '';
  const dt = new Date(d + 'T00:00:00Z');
  if (isNaN(+dt)) return d;
  return dt.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
}

/** Compact range for the photo ribbon: "Apr 13–27, 2027", "Apr 29 – May 13, 2027", "Dec 28, 2027 – Jan 5, 2028". */
export function shortRange(a: string | null, b: string | null): string {
  if (!a) return '';
  const p = (s: string) => { const d = new Date(s + 'T00:00:00Z'); return { y: d.getUTCFullYear(), m: d.toLocaleString('en-US', { month: 'short', timeZone: 'UTC' }), d: d.getUTCDate() }; };
  const x = p(a);
  if (!b) return `${x.m} ${x.d}, ${x.y}`;
  const y = p(b);
  if (x.y !== y.y) return `${x.m} ${x.d}, ${x.y} – ${y.m} ${y.d}, ${y.y}`;
  if (x.m !== y.m) return `${x.m} ${x.d} – ${y.m} ${y.d}, ${y.y}`;
  return `${x.m} ${x.d}–${y.d}, ${y.y}`;
}
export function dateRange(a: string | null, b: string | null): string {
  if (!a) return '';
  return b ? `${fmtDate(a)} – ${fmtDate(b)}` : fmtDate(a);
}
