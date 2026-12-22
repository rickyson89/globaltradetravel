// Minimal Stripe client over fetch (no SDK needed on Workers) + webhook signature check.

export type Env = 'test' | 'live';

export function stripeEnv(secretKey: string): Env {
  if (secretKey.startsWith('sk_live_') || secretKey.startsWith('rk_live_')) return 'live';
  if (secretKey.startsWith('sk_test_') || secretKey.startsWith('rk_test_')) return 'test';
  throw new Error('STRIPE_SECRET_KEY is not a Stripe secret key');
}

function form(obj: Record<string, unknown>, prefix = '', out: string[] = []): string[] {
  for (const [k, v] of Object.entries(obj)) {
    if (v === undefined || v === null) continue;
    const key = prefix ? `${prefix}[${k}]` : k;
    if (typeof v === 'object') form(v as Record<string, unknown>, key, out);
    else out.push(encodeURIComponent(key) + '=' + encodeURIComponent(String(v)));
  }
  return out;
}

export class Stripe {
  constructor(private key: string, private base = 'https://api.stripe.com') {}

  get environment(): Env { return stripeEnv(this.key); }

  async call<T = any>(method: 'GET' | 'POST', path: string, body?: Record<string, unknown>, idempotencyKey?: string): Promise<T> {
    const headers: Record<string, string> = { Authorization: `Bearer ${this.key}`, 'Stripe-Version': '2024-06-20' };
    let url = this.base.replace(/\/$/, '') + path;
    let payload: string | undefined;
    if (body && method === 'POST') {
      headers['Content-Type'] = 'application/x-www-form-urlencoded';
      payload = form(body).join('&');
    } else if (body) {
      url += '?' + form(body).join('&');
    }
    if (idempotencyKey) headers['Idempotency-Key'] = idempotencyKey;
    const res = await fetch(url, { method, headers, body: payload });
    const json: any = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(`Stripe ${method} ${path} failed: ${json?.error?.message || res.status}`);
    return json as T;
  }

  createCheckoutSession(p: {
    amount_cents: number; product: string; description: string; email: string;
    success_url: string; cancel_url: string; metadata: Record<string, string>; idempotencyKey: string;
  }) {
    return this.call('POST', '/v1/checkout/sessions', {
      mode: 'payment',
      customer_email: p.email,
      success_url: p.success_url,
      cancel_url: p.cancel_url,
      client_reference_id: p.metadata.reservation_code,
      metadata: p.metadata,
      payment_intent_data: { metadata: p.metadata, description: p.description },
      line_items: { 0: { quantity: 1, price_data: { currency: 'usd', unit_amount: p.amount_cents, product_data: { name: p.product, description: p.description } } } },
      expires_at: Math.floor(Date.now() / 1000) + 60 * 60, // 1 hour
    }, p.idempotencyKey);
  }

  // ---------- automatic payments (saved card) ----------
  createCustomer(p: { email: string; name: string; metadata: Record<string, string>; idempotencyKey: string }) {
    return this.call('POST', '/v1/customers', { email: p.email, name: p.name, metadata: p.metadata }, p.idempotencyKey);
  }

  /** Stripe-hosted page where the traveler saves a card for automatic payments (no charge). */
  createSetupSession(p: { customer: string; success_url: string; cancel_url: string; metadata: Record<string, string>; idempotencyKey: string }) {
    return this.call('POST', '/v1/checkout/sessions', {
      mode: 'setup', customer: p.customer, currency: 'usd', payment_method_types: { 0: 'card' },
      success_url: p.success_url, cancel_url: p.cancel_url, metadata: p.metadata, setup_intent_data: { metadata: p.metadata },
      client_reference_id: p.metadata.reservation_code,
    }, p.idempotencyKey);
  }

  retrieveSetupIntent(id: string) { return this.call('GET', `/v1/setup_intents/${encodeURIComponent(id)}`); }
  retrievePaymentMethod(id: string) { return this.call('GET', `/v1/payment_methods/${encodeURIComponent(id)}`); }

  /** Charges a saved card without the traveler present. Throws with Stripe's message if the card is declined. */
  chargeSavedCard(p: { amount_cents: number; customer: string; payment_method: string; description: string; metadata: Record<string, string>; idempotencyKey: string }) {
    return this.call('POST', '/v1/payment_intents', {
      amount: p.amount_cents, currency: 'usd', customer: p.customer, payment_method: p.payment_method,
      payment_method_types: { 0: 'card' }, off_session: 'true', confirm: 'true', description: p.description, metadata: p.metadata,
    }, p.idempotencyKey);
  }

  retrieveSession(id: string) {
    return this.call('GET', `/v1/checkout/sessions/${encodeURIComponent(id)}`);
  }
}

/** Verifies a Stripe-Signature header ("t=…,v1=…") with HMAC-SHA256. Throws on failure. */
export async function verifyWebhook(payload: string, header: string | null, secret: string, toleranceSec = 300, nowSec = Math.floor(Date.now() / 1000)): Promise<any> {
  if (!header) throw new Error('Missing Stripe-Signature header');
  const parts = header.split(',').map((p) => p.trim().split('='));
  const t = parts.find(([k]) => k === 't')?.[1];
  const sigs = parts.filter(([k]) => k === 'v1').map(([, v]) => v);
  if (!t || !sigs.length) throw new Error('Malformed Stripe-Signature header');
  if (Math.abs(nowSec - Number(t)) > toleranceSec) throw new Error('Stripe signature timestamp outside tolerance');
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const mac = new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(`${t}.${payload}`)));
  const expected = [...mac].map((b) => b.toString(16).padStart(2, '0')).join('');
  if (!sigs.some((s) => timingSafeEqual(s, expected))) throw new Error('Stripe signature does not match');
  return JSON.parse(payload);
}

export function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let r = 0;
  for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return r === 0;
}
