// Fake Stripe + Resend for local testing. State is in memory; /_state shows it.
import http from 'node:http';
const sessions = {}; const emails = []; let n = 0;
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
    sessions[id] = { id, object: 'checkout.session', _idem: idem, livemode: live, amount_total: Number(p.get('line_items[0][price_data][unit_amount]')), currency: 'usd',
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
  if (req.method === 'POST' && url.pathname === '/emails') { emails.push(JSON.parse(body)); return send(200, { id: 'em_' + emails.length }); }
  if (url.pathname === '/_state') return send(200, { sessions, emails });
  send(404, { error: { message: 'not found ' + url.pathname } });
});
srv.listen(8788, '127.0.0.1', () => console.log('fake services on 8788'));
