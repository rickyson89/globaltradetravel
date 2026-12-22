// Fake Stripe + Resend for local testing. State is in memory; /_state shows it.
import http from 'node:http';
const sessions = {}; const emails = []; let n = 0;
const setupIntents = {}; const charges = []; const idemCharges = {}; let declineNext = 0;
const srv = http.createServer(async (req, res) => {
  let body = ''; for await (const c of req) body += c;
  const url = new URL(req.url, 'http://x');
  const send = (code, obj) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(obj)); };
  if (req.method === 'POST' && url.pathname === '/v1/checkout/sessions') {
    const p = new URLSearchParams(body);
    const idem = req.headers['idempotency-key'];
    const existing = Object.values(sessions).find(s => s._idem === idem);
    if (existing) return send(200, existing);
    const live = (req.headers.authorization || '').includes('sk_live_');
    const id = `cs_${live ? 'live' : 'test'}_${++n}abc`;
    if (p.get('mode') === 'setup') {
      sessions[id] = { id, object: 'checkout.session', mode: 'setup', _idem: idem, livemode: live, status: 'open', setup_intent: null, customer: p.get('customer'),
        url: `https://checkout.stripe.test/setup/${id}`, metadata: { reservation_code: p.get('metadata[reservation_code]') }, success_url: p.get('success_url') };
      return send(200, sessions[id]);
    }
    sessions[id] = { id, object: 'checkout.session', mode: 'payment', _idem: idem, livemode: live, amount_total: Number(p.get('line_items[0][price_data][unit_amount]')), currency: 'usd',
      payment_status: 'unpaid', status: 'open', payment_intent: null, url: `https://checkout.stripe.test/${id}`, metadata: { reservation_code: p.get('metadata[reservation_code]') }, success_url: p.get('success_url') };
    return send(200, sessions[id]);
  }
  let m;
  if (req.method === 'GET' && (m = url.pathname.match(/^\/v1\/checkout\/sessions\/(.+)$/))) {
    const s = sessions[decodeURIComponent(m[1])]; return s ? send(200, s) : send(404, { error: { message: 'No such session' } });
  }
  if (req.method === 'POST' && (m = url.pathname.match(/^\/_pay\/(.+)$/))) {
    const s = sessions[m[1]]; s.payment_status = 'paid'; s.status = 'complete'; s.payment_intent = 'pi_' + m[1]; return send(200, s);
  }
  if (req.method === 'POST' && (m = url.pathname.match(/^\/_tamper\/(.+)$/))) { const s = sessions[m[1]]; s.amount_total = 1; return send(200, s); }
  if (req.method === 'POST' && url.pathname === '/v1/customers') return send(200, { id: 'cus_' + (++n), object: 'customer' });
  if (req.method === 'POST' && (m = url.pathname.match(/^\/_setup\/(.+)$/))) {
    const s = sessions[m[1]]; const si = 'seti_' + (++n); setupIntents[si] = { id: si, status: 'succeeded', payment_method: 'pm_card_' + n };
    s.status = 'complete'; s.setup_intent = si; return send(200, s);
  }
  if (req.method === 'GET' && (m = url.pathname.match(/^\/v1\/setup_intents\/(.+)$/))) return send(200, setupIntents[m[1]]);
  if (req.method === 'GET' && (m = url.pathname.match(/^\/v1\/payment_methods\/(.+)$/))) return send(200, { id: m[1], card: { brand: 'visa', last4: '4242' } });
  if (req.method === 'POST' && url.pathname === '/_decline') { declineNext = Number(url.searchParams.get('n') || 1); return send(200, { declineNext }); }
  if (req.method === 'POST' && url.pathname === '/v1/payment_intents') {
    const p = new URLSearchParams(body); const idem = req.headers['idempotency-key'];
    if (idemCharges[idem]) return send(idemCharges[idem].code, idemCharges[idem].body);
    let out;
    if (declineNext > 0) { declineNext--; out = { code: 402, body: { error: { message: 'Your card was declined.', code: 'card_declined' } } }; }
    else { const pi = { id: 'pi_auto_' + (++n), object: 'payment_intent', status: 'succeeded', amount: Number(p.get('amount')), customer: p.get('customer'), payment_method: p.get('payment_method'), off_session: p.get('off_session') }; charges.push(pi); out = { code: 200, body: pi }; }
    idemCharges[idem] = out; return send(out.code, out.body);
  }
  if (req.method === 'POST' && url.pathname === '/emails') { emails.push(JSON.parse(body)); return send(200, { id: 'em_' + emails.length }); }
  if (url.pathname === '/_state') return send(200, { sessions, emails, charges });
  send(404, { error: { message: 'not found ' + url.pathname } });
});
srv.listen(8788, '127.0.0.1', () => console.log('fake services on 8788'));
