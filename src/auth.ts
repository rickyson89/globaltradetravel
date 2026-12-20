// Staff sign-in for /admin (Phase 1: one staff password; Phase 3 adds staff accounts).
// Session = signed cookie "gtt_admin=<expiry>.<hmac>". No server state needed.
import { timingSafeEqual } from './stripe';

const COOKIE = 'gtt_admin';
const TTL = 12 * 60 * 60; // 12 hours

async function hmac(secret: string, msg: string): Promise<string> {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(msg)));
  return [...sig].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export async function makeSessionCookie(secret: string, now = Math.floor(Date.now() / 1000)): Promise<string> {
  const exp = String(now + TTL);
  return `${COOKIE}=${exp}.${await hmac(secret, 'admin:' + exp)}; Path=/admin; HttpOnly; Secure; SameSite=Strict; Max-Age=${TTL}`;
}

export const clearSessionCookie = `${COOKIE}=; Path=/admin; HttpOnly; Secure; SameSite=Strict; Max-Age=0`;

export async function isStaff(cookieHeader: string | null | undefined, secret: string | undefined, now = Math.floor(Date.now() / 1000)): Promise<boolean> {
  if (!cookieHeader || !secret) return false;
  const m = cookieHeader.match(new RegExp(`(?:^|;\\s*)${COOKIE}=([^;]+)`));
  if (!m) return false;
  const [exp, sig] = m[1].split('.');
  if (!exp || !sig || Number(exp) < now) return false;
  return timingSafeEqual(sig, await hmac(secret, 'admin:' + exp));
}

export async function passwordMatches(given: string, expected: string | undefined): Promise<boolean> {
  if (!expected || expected.length < 10) return false; // refuse weak/missing configuration
  // Compare digests so length differences don't leak through timing.
  const d = async (s: string) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)))].join(',');
  return timingSafeEqual(await d(given), await d(expected));
}
