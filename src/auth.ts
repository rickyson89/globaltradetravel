// Sign-in for staff (/admin) and travelers (/portal).
// Sessions are signed cookies: base64url(JSON payload) + "." + HMAC-SHA256. No server state needed.
import { timingSafeEqual } from './stripe';

const enc = new TextEncoder();
const b64u = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const unb64u = (s: string) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4)), (c) => c.charCodeAt(0));
const hex = (buf: ArrayBuffer) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');

async function hmac(secret: string, msg: string): Promise<string> {
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return hex(await crypto.subtle.sign('HMAC', key, enc.encode(msg)));
}

export async function signToken(secret: string, purpose: string, payload: Record<string, unknown>): Promise<string> {
  const body = b64u(enc.encode(JSON.stringify(payload)));
  return `${body}.${await hmac(secret, purpose + ':' + body)}`;
}

export async function verifyToken<T extends { exp: number }>(secret: string | undefined, purpose: string, token: string | undefined | null, now = Date.now()): Promise<T | null> {
  if (!secret || !token) return null;
  const [body, sig] = token.split('.');
  if (!body || !sig || !timingSafeEqual(sig, await hmac(secret, purpose + ':' + body))) return null;
  try {
    const p = JSON.parse(new TextDecoder().decode(unb64u(body))) as T;
    return typeof p.exp === 'number' && p.exp * 1000 > now ? p : null;
  } catch { return null; }
}

export function readCookie(header: string | null | undefined, name: string): string | null {
  const m = (header || '').match(new RegExp(`(?:^|;\\s*)${name}=([^;]+)`));
  return m ? m[1] : null;
}

const cookie = (name: string, value: string, maxAge: number, path: string) =>
  `${name}=${value}; Path=${path}; HttpOnly; Secure; SameSite=Lax; Max-Age=${maxAge}`;

// ---------- staff ----------
export interface StaffSession { sid: number; role: 'admin' | 'staff'; name: string; email: string; exp: number }
const STAFF_TTL = 12 * 3600;
export const STAFF_COOKIE = 'gtt_admin';

export async function staffCookie(secret: string, s: Omit<StaffSession, 'exp'>): Promise<string> {
  return cookie(STAFF_COOKIE, await signToken(secret, 'staff', { ...s, exp: Math.floor(Date.now() / 1000) + STAFF_TTL }), STAFF_TTL, '/admin').replace('SameSite=Lax', 'SameSite=Strict');
}
export const clearStaffCookie = `${STAFF_COOKIE}=; Path=/admin; HttpOnly; Secure; SameSite=Strict; Max-Age=0`;
export const staffSession = (cookieHeader: string | null | undefined, secret: string | undefined) =>
  verifyToken<StaffSession>(secret, 'staff', readCookie(cookieHeader, STAFF_COOKIE));

// ---------- travelers ----------
export interface TravelerSession { email: string; exp: number }
const TRAVELER_TTL = 30 * 86400;
export const TRAVELER_COOKIE = 'gtt_tr';

export async function travelerCookie(secret: string, email: string): Promise<string> {
  return cookie(TRAVELER_COOKIE, await signToken(secret, 'traveler', { email, exp: Math.floor(Date.now() / 1000) + TRAVELER_TTL }), TRAVELER_TTL, '/');
}
export const clearTravelerCookie = `${TRAVELER_COOKIE}=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0`;
export const travelerSession = (cookieHeader: string | null | undefined, secret: string | undefined) =>
  verifyToken<TravelerSession>(secret, 'traveler', readCookie(cookieHeader, TRAVELER_COOKIE));

// ---------- passwords ----------
export async function hashPassword(password: string, saltHex?: string): Promise<{ hash: string; salt: string }> {
  const salt = saltHex ? Uint8Array.from(saltHex.match(/../g)!.map((h) => parseInt(h, 16))) : crypto.getRandomValues(new Uint8Array(16));
  const key = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: 100000 }, key, 256);
  return { hash: hex(bits), salt: hex(salt.buffer as ArrayBuffer) };
}

export async function passwordMatches(given: string, expected: string | undefined): Promise<boolean> {
  if (!expected || expected.length < 10) return false; // refuse weak/missing configuration
  const d = async (s: string) => hex(await crypto.subtle.digest('SHA-256', enc.encode(s)));
  return timingSafeEqual(await d(given), await d(expected));
}

export async function sha256Hex(s: string): Promise<string> {
  return hex(await crypto.subtle.digest('SHA-256', enc.encode(s)));
}

export function randomToken(bytes = 32): string {
  return b64u(crypto.getRandomValues(new Uint8Array(bytes)));
}

export function passwordProblem(p: string): string | null {
  if (p.length < 10) return 'Use at least 10 characters.';
  if (!/[A-Za-z]/.test(p) || !/[0-9]/.test(p)) return 'Use both letters and numbers.';
  return null;
}
