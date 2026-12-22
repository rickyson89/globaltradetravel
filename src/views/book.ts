import { html, raw } from './html';
import { page, ICON, dateRange } from './layout';
import type { Trip, Package, Reservation } from '../db';
import { money, AIRPORTS } from '../pricing';
import { DEPOSIT_OPTIONS } from '../finance';

export interface BookForm {
  package_id?: string; travelers?: string; pay_option?: string; deposit_pct?: string; email?: string; phone?: string;
  t?: { first_name?: string; last_name?: string; email?: string; phone?: string; visa?: boolean; flight?: boolean; airports?: string[] }[];
}

export function bookPage(trip: Trip, pkgs: { pkg: Package; left: number | null }[], taxBp: number, feeBp: number, form: BookForm = {}, error?: string): Response {
  const avail = pkgs.filter((p) => p.left === null || p.left > 0);
  const selected = Number(form.package_id) || avail[0]?.pkg.id;
  const single = avail.length === 1;
  const step = (k: number) => String(single ? k - 1 : k);
  const n = Math.min(Math.max(Number(form.travelers) || 1, 1), 9);
  const t = form.t || [];
  const visaPrice = trip.visa_service_cents, flightPrice = trip.flight_cents;
  const hasAddons = visaPrice != null || flightPrice != null;
  const rank = ['1st choice', '2nd choice', '3rd choice'];
  const addonBlock = (i: number) => !hasAddons ? '' : html`
      <div class="addons">
        <div class="eyebrow" style="margin-bottom:8px">Additional services (optional)</div>
        ${visaPrice != null ? html`<label class="check"><input type="checkbox" name="t${i}_visa" value="1" ${t[i]?.visa ? raw('checked') : ''}> <span><strong style="color:#0b1d35">Visa Services</strong> — ${money(visaPrice)}<br><span class="muted">We prepare and submit the China visa application for this traveler.</span></span></label>` : ''}
        ${flightPrice != null ? html`<label class="check" style="margin-top:10px"><input type="checkbox" name="t${i}_flight" value="1" class="flight-toggle" ${t[i]?.flight ? raw('checked') : ''}> <span><strong style="color:#0b1d35">Flights</strong> — ${money(flightPrice)}<br><span class="muted">We book this traveler's round-trip flight. Pick your 3 preferred departure airports.</span></span></label>
        <div class="airports row3" ${t[i]?.flight ? '' : raw('hidden')} style="margin-top:10px">
          ${rank.map((label, k) => html`<label class="f">${label}<select name="t${i}_airport${k + 1}" ${t[i]?.flight ? '' : raw('disabled')} required>
            <option value="">Choose an airport</option>
            ${Object.entries(AIRPORTS).map(([code, name]) => html`<option value="${code}" ${t[i]?.airports?.[k] === code ? raw('selected') : ''}>${name}</option>`)}
          </select></label>`)}
        </div>` : ''}
      </div>`;
  const data = Object.fromEntries(avail.map(({ pkg, left }) => [pkg.id, { p: pkg.price_cents, d: Math.min(pkg.discount_cents, pkg.price_cents), s: pkg.services_cents, dep: pkg.deposit_pct, left: left === null ? 9 : Math.min(9, left) }]));
  const travelerBlock = (i: number) => html`
    <fieldset class="traveler" data-i="${i}" ${i >= n ? raw('hidden disabled') : ''} style="border:1px solid #ece6da;margin:0">
      <legend style="padding:0 6px;font-weight:700;color:#0b1d35">Traveler ${i + 1}${i === 0 ? ' (lead traveler)' : ''}</legend>
      <div class="row2">
        <label class="f">First name (as on passport)<input name="t${i}_first_name" required maxlength="60" autocomplete="${i === 0 ? 'given-name' : 'off'}" value="${t[i]?.first_name || ''}"></label>
        <label class="f">Last name (as on passport)<input name="t${i}_last_name" required maxlength="60" autocomplete="${i === 0 ? 'family-name' : 'off'}" value="${t[i]?.last_name || ''}"></label>
      </div>
      ${i > 0 ? html`<div class="row2">
        <label class="f">Email (optional)<input type="email" name="t${i}_email" maxlength="120" value="${t[i]?.email || ''}"></label>
        <label class="f">Phone (optional)<input type="tel" name="t${i}_phone" maxlength="40" value="${t[i]?.phone || ''}"></label>
      </div>` : ''}
      ${addonBlock(i)}
    </fieldset>`;

  const body = html`
<section class="page-hero"><div class="shade"><div class="wrap">
  <a class="crumb" href="/trips/${trip.slug}/">${ICON.back} ${trip.title}</a>
  <h1 class="serif" style="margin-top:18px">Book your trip</h1>
  <p>${trip.title}${trip.start_date ? ' · ' + dateRange(trip.start_date, trip.end_date) : ''}</p>
</div></div></section>
<section class="form-page"><div class="wrap">
<form method="post" action="/book/${trip.slug}/" class="form-grid" id="book" novalidate>
  <div class="main">
    ${error ? html`<div class="alert err" role="alert">${error}</div>` : ''}
    ${single ? html`<div class="card">
      <div style="display:flex;justify-content:space-between;gap:12px;flex-wrap:wrap;align-items:baseline">
        <div><div class="eyebrow">Trip price</div><strong style="color:#0b1d35;font-size:18px">${trip.title}</strong>${avail[0].pkg.description ? html`<br><span class="muted">${avail[0].pkg.description}</span>` : ''}${avail[0].left !== null && avail[0].left <= 5 ? html`<br><span class="muted" style="color:#8a1f11">${avail[0].left} seat${avail[0].left === 1 ? '' : 's'} left</span>` : ''}</div>
        <div style="text-align:right">${avail[0].pkg.discount_cents ? html`<s class="muted">${money(avail[0].pkg.price_cents)}</s> ` : ''}<strong style="font-size:20px">${money(avail[0].pkg.price_cents - Math.min(avail[0].pkg.discount_cents, avail[0].pkg.price_cents))}</strong> <span class="muted">per traveler</span></div>
      </div>
      <input type="radio" name="package_id" value="${avail[0].pkg.id}" checked hidden>
    </div>` : html`
    <div class="card">
      <h2>${step(1)}. Choose your package</h2>
      <div style="display:flex;flex-direction:column;gap:10px">
        ${avail.map(({ pkg, left }) => html`<label class="choice"><input type="radio" name="package_id" value="${pkg.id}" ${pkg.id === selected ? raw('checked') : ''} required>
          <span style="flex:1"><strong style="color:#0b1d35">${pkg.name}</strong>${pkg.description ? html`<br><span class="muted">${pkg.description}</span>` : ''}${left !== null && left <= 5 ? html`<br><span class="muted" style="color:#8a1f11">${left} seat${left === 1 ? '' : 's'} left</span>` : ''}</span>
          <span style="text-align:right;white-space:nowrap">${pkg.discount_cents ? html`<s class="muted">${money(pkg.price_cents)}</s><br>` : ''}<strong>${money(pkg.price_cents - Math.min(pkg.discount_cents, pkg.price_cents))}</strong><br><span class="muted">per traveler</span></span></label>`)}
      </div>
    </div>`}
    <div class="card">
      <h2>${step(2)}. Travelers</h2>
      <label class="f" style="max-width:220px;margin-bottom:16px">Number of travelers
        <select name="travelers" id="travelers">${Array.from({ length: 9 }, (_, k) => html`<option value="${k + 1}" ${k + 1 === n ? raw('selected') : ''}>${k + 1}</option>`)}</select>
      </label>
      <div style="display:flex;flex-direction:column;gap:14px">${Array.from({ length: 9 }, (_, i) => travelerBlock(i))}</div>
    </div>
    <div class="card">
      <h2>${step(3)}. Contact details</h2>
      <p class="muted">We'll send your receipt and trip updates here.</p>
      <div class="row2">
        <label class="f">Email<input type="email" name="email" required maxlength="120" autocomplete="email" value="${form.email || ''}"></label>
        <label class="f">Phone / WhatsApp<input type="tel" name="phone" required maxlength="40" autocomplete="tel" value="${form.phone || ''}"></label>
      </div>
    </div>
    <div class="card">
      <h2>${step(4)}. Payment</h2>
      <div style="display:flex;flex-direction:column;gap:10px">
        <label class="choice"><input type="radio" name="pay_option" value="deposit" ${form.pay_option !== 'full' ? raw('checked') : ''}><span style="flex:1"><strong style="color:#0b1d35">Pay a deposit now</strong><br><span class="muted">Pay the rest in up to 18 installments. No interest if you pay it off within 90 days; after that, 7% a year is added monthly on what's still owed. Everything must be paid 60 days before the trip starts.</span></span></label>
        <div class="dep-opts" role="radiogroup" aria-label="Deposit amount" style="display:flex;gap:8px;flex-wrap:wrap;margin:-2px 0 4px 40px"><span class="muted" style="align-self:center">Deposit:</span>${DEPOSIT_OPTIONS.map((d) => html`<label class="chip" style="cursor:pointer"><input type="radio" name="deposit_pct" value="${d}" ${(Number(form.deposit_pct) || 25) === d ? raw('checked') : ''}>${d}%</label>`)}</div>
        <label class="choice"><input type="radio" name="pay_option" value="full" ${form.pay_option === 'full' ? raw('checked') : ''}><span><strong style="color:#0b1d35">Pay in full now</strong></span></label>
        <p class="muted" style="margin:4px 0 0;font-size:14px">${feeBp ? html`The ${feeBp / 100}% Booking &amp; Payment Service Fee covers booking and payment processing and applies to every booking, however you pay. ` : ''}Payments are non-refundable. You can move your booking to a different trip up to 90 days before departure.</p>
      </div>
      <label class="check" style="margin-top:18px"><input type="checkbox" name="agree" value="1" required> <span>I agree to the <a href="/terms/" target="_blank" style="color:#8a6420">Terms &amp; Conditions</a> and the <a href="/cancellation-policy/" target="_blank" style="color:#8a6420">Cancellation Policy</a>.</span></label>
      <input type="text" name="website" tabindex="-1" autocomplete="off" aria-hidden="true" style="position:absolute;left:-9999px">
    </div>
  </div>
  <aside class="card aside">
    <h2 style="font-size:22px">Summary</h2>
    <div id="sum" aria-live="polite">
      <div class="sumrow"><span>Trip price</span><span id="s-price">—</span></div>
      <div class="sumrow"><span>Discount</span><span id="s-disc">—</span></div>
      <div class="sumrow"><span>Services</span><span id="s-svc">—</span></div>
      ${hasAddons ? html`<div class="sumrow"><span>Additional services</span><span id="s-add">—</span></div>` : ''}
      <div class="sumrow"><span>Tax (${taxBp / 100}%)</span><span id="s-tax">—</span></div>
      ${feeBp ? html`<div class="sumrow"><span>Booking &amp; Payment Service Fee (${feeBp / 100}%)</span><span id="s-fee">—</span></div>` : ''}
      <div class="sumrow total"><span>Total</span><span id="s-total">—</span></div>
      <div class="due"><div class="sumrow"><span>Due today<span id="s-dp"></span></span><strong id="s-due">—</strong></div><div class="sumrow"><span>Remaining balance</span><span id="s-bal">—</span></div></div>
    </div>
    <button class="btn btn-gold" style="width:100%;font-size:16px" type="submit">Continue to secure payment ${ICON.arrow}</button>
    <p class="muted" style="text-align:center;margin:12px 0 0">You'll pay on Stripe's secure checkout page. Final amounts are confirmed there.</p>
  </aside>
</form>
</div></section>
<script>
(function(){
  var P=${raw(JSON.stringify(data))}, TAX=${taxBp}, FEE=${feeBp}, VISA=${visaPrice ?? 0}, FLIGHT=${flightPrice ?? 0};
  var f=document.getElementById('book'), sel=document.getElementById('travelers');
  function $(id){return document.getElementById(id)}
  function m(c){var neg=c<0;c=Math.abs(c);return (neg?'−$':'$')+(c/100).toLocaleString('en-US',{minimumFractionDigits:c%100?2:0,maximumFractionDigits:2})}
  function upd(){
    var r=f.querySelector('input[name=package_id]:checked'); if(!r) return;
    var p=P[r.value], max=p.left;
    for(var k=0;k<sel.options.length;k++) sel.options[k].disabled = (k+1)>max;
    if(+sel.value>max) sel.value=String(max);
    var n=+sel.value;
    f.querySelectorAll('fieldset.traveler').forEach(function(fs){var on=+fs.dataset.i<n; fs.hidden=!on; fs.disabled=!on;});
    var add=0;
    f.querySelectorAll('fieldset.traveler').forEach(function(fs){
      var ft=fs.querySelector('.flight-toggle'), ap=fs.querySelector('.airports');
      if(ft&&ap){ var show=ft.checked&&!fs.disabled; ap.hidden=!ft.checked; ap.querySelectorAll('select').forEach(function(s){s.disabled=!show;}); }
      if(fs.disabled) return;
      var v=fs.querySelector('input[name$=_visa]'); if(v&&v.checked) add+=VISA;
      if(ft&&ft.checked) add+=FLIGHT;
    });
    var dp=+((f.querySelector('input[name=deposit_pct]:checked')||{}).value||25);
    var unit=p.p-p.d+p.s, sub=unit*n+add, tax=Math.round(sub*TAX/10000), fee=Math.round((sub+tax)*FEE/10000), tot=sub+tax+fee, dep=Math.round(tot*dp/100);
    var full=(f.querySelector('input[name=pay_option]:checked')||{}).value==='full';
    $('s-price').textContent=m(p.p*n); $('s-disc').textContent=p.d?('−'+m(p.d*n)):m(0); $('s-svc').textContent=m(p.s*n); if($('s-add')) $('s-add').textContent=m(add);
    $('s-tax').textContent=m(tax); if($('s-fee')) $('s-fee').textContent=m(fee); $('s-total').textContent=m(tot); $('s-due').textContent=m(full?tot:dep); $('s-dp').textContent=full?'':' ('+dp+'% deposit)'; f.querySelector('.dep-opts').style.opacity=full?'.5':'1'; $('s-bal').textContent=m(full?0:tot-dep);
  }
  f.addEventListener('change',function(e){ if(e.target.name==='deposit_pct'){ f.querySelector('input[name=pay_option][value=deposit]').checked=true; } upd(); }); upd();
  f.addEventListener('submit',function(e){
    var dup=null; f.querySelectorAll('fieldset.traveler:not([disabled]) .airports:not([hidden])').forEach(function(ap){ var v=[].map.call(ap.querySelectorAll('select'),function(s){return s.value}).filter(Boolean); if(new Set(v).size!==v.length) dup=ap.querySelector('select'); });
    if(dup){ e.preventDefault(); dup.setCustomValidity('Please choose 3 different airports.'); dup.reportValidity(); dup.setCustomValidity(''); return; }
    if(!f.checkValidity()){ e.preventDefault(); f.reportValidity(); } else { f.querySelector('button[type=submit]').disabled=true; } });
})();
</script>`;
  return page({ title: `Book ${trip.title} — Global Trade Travel`, noindex: true }, body);
}

export function confirmationPage(r: Reservation, trip: Trip, state: 'paid' | 'processing'): Response {
  const body = html`
<section class="page-hero"><div class="shade"><div class="wrap">
  <div class="eyebrow">${state === 'paid' ? 'Booking confirmed' : 'Payment processing'}</div>
  <h1 class="serif">${state === 'paid' ? 'Thank you — your seat is reserved.' : 'We\u2019re confirming your payment.'}</h1>
  <p>Reservation <strong style="color:#fff">${r.code}</strong> · ${trip.title}</p>
</div></div></section>
<section class="detail"><div class="wrap" style="max-width:860px"><div class="card">
  ${state === 'paid'
    ? html`<div class="alert ok">We received your payment of <strong>${money(r.paid_cents)}</strong>. A receipt was emailed to ${r.lead_email}.</div>`
    : html`<div class="alert info">Stripe is still confirming your payment. This page updates when you refresh, and we'll email ${r.lead_email} as soon as it's confirmed.</div>`}
  <h2 style="margin-top:22px">Your booking</h2>
  <div class="sumrow"><span>Trip</span><strong>${trip.title}</strong></div>
  ${trip.start_date ? html`<div class="sumrow"><span>Dates</span><span>${dateRange(trip.start_date, trip.end_date)}</span></div>` : ''}
  <div class="sumrow"><span>Travelers</span><span>${r.travelers_count}</span></div>
  <div class="sumrow"><span>Total</span><span>${money(r.total_cents)}</span></div>
  <div class="sumrow"><span>Paid</span><span>${money(r.paid_cents)}</span></div>
  <div class="sumrow total"><span>Remaining balance</span><span>${money(r.total_cents - r.paid_cents)}</span></div>
  <h2 style="margin-top:26px;font-size:20px">What happens next</h2>
  <ul class="checks">
    <li>${ICON.check}Our team will contact you within one business day to welcome you and explain the next steps.</li>
    <li>${ICON.check}We'll ask for your travel documents (passport, photo and visa form) in your Traveler Portal, and email you when we do.</li>
    ${r.total_cents > r.paid_cents ? html`<li>${ICON.check}Your remaining balance of ${money(r.total_cents - r.paid_cents)} is due 60 days before departure and can be paid in installments. No interest if paid within 90 days of your deposit.</li>` : ''}
  </ul>
  <p style="margin-top:22px"><a class="btn btn-gold" href="/portal/r/${r.code}">Go to my Traveler Portal ${ICON.arrow}</a> <a class="btn btn-outline" href="https://wa.me/19414679063" target="_blank" rel="noopener">WhatsApp us</a></p>
  <p class="muted">You can sign in later with ${r.lead_email} and your reservation code <strong>${r.code}</strong>.</p>
</div></div></section>`;
  return page({ title: 'Booking confirmation — Global Trade Travel', noindex: true }, body);
}

export function cancelledCheckoutPage(trip: Trip, code: string): Response {
  return page({ title: 'Payment not completed — Global Trade Travel', noindex: true }, html`
<section class="page-hero"><div class="shade"><div class="wrap"><h1 class="serif">Payment not completed</h1><p>No charge was made for reservation ${code}.</p></div></div></section>
<section class="detail"><div class="wrap" style="max-width:860px"><div class="card">
  <p>You left the payment page before finishing. Your seat isn't held until the payment goes through.</p>
  <p><a class="btn btn-gold" href="/book/${trip.slug}/">Try again</a> <a class="btn btn-outline" href="mailto:business@globaltradetravel.com">Contact us</a></p>
</div></div></section>`);
}
