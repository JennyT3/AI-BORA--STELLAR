/**
 * Shared security middleware for AI BORA API routes.
 *
 * Provides:
 *  - requireInternalApiKey(): x-api-key gate for privileged/money-moving endpoints.
 *  - applyCors(): shared origin allowlist.
 *  - checkRateLimit(): in-process protection for bursts.
 *  - checkSharedRateLimit(): persistent rolling-window limits backed by Firestore.
 *
 * NOTE ON RATE LIMITING ON SERVERLESS: Vercel cold-starts/isolates function
 * instances, so an in-memory Map is BEST-EFFORT only (each warm instance has
 * its own Map). Routes that need a deployment-wide cap use Firestore.
 */

import type { VercelRequest, VercelResponse } from '@vercel/node';
import { createHash, timingSafeEqual } from 'node:crypto';
import { isIP } from 'node:net';
import { getFirebaseAdminAuth as getAdminAuth, getFirebaseAdminDb } from './firebaseAdmin.js';

// ---------------------------------------------------------------
// Internal API key gate (same pattern as sign-and-submit.ts)
// ---------------------------------------------------------------

export function hasInternalApiKey(req: VercelRequest): boolean {
  const expected = process.env.INTERNAL_API_KEY;
  const provided = req.headers['x-api-key'];
  if (!expected || typeof provided !== 'string' || !provided) return false;

  const a = Buffer.from(provided);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

export function requireInternalApiKey(req: VercelRequest, res: VercelResponse): boolean {
  // Safe-by-default: endpoint is DISABLED unless the key is configured.
  if (!process.env.INTERNAL_API_KEY) {
    console.error('[Security] DISABLED: INTERNAL_API_KEY not configured');
    res.status(503).json({
      error: 'Endpoint disabled',
      message: 'INTERNAL_API_KEY is not configured on the server.',
    });
    return false;
  }

  if (!hasInternalApiKey(req)) {
    res.status(401).json({ error: 'Unauthorized' });
    return false;
  }

  return true;
}

// ---------------------------------------------------------------
// API security headers (shared across endpoints, local and Vercel)
// ---------------------------------------------------------------

export const API_SECURITY_HEADERS: Readonly<Record<string, string>> = Object.freeze({
  'Cache-Control': 'no-store',
  'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'; base-uri 'none'",
  'X-Frame-Options': 'DENY',
  'X-Content-Type-Options': 'nosniff',
  'Strict-Transport-Security': 'max-age=31536000; includeSubDomains',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
});

export interface SecurityHeaderResponse {
  setHeader(name: string, value: string): unknown;
}

/**
 * Applies defense-in-depth response headers to every API response.
 * Idempotent and safe to call before CORS headers, OPTIONS handling, or
 * error responses; it does not touch Access-Control-* or other headers.
 */
export function applySecurityHeaders(res: SecurityHeaderResponse): void {
  for (const [name, value] of Object.entries(API_SECURITY_HEADERS)) {
    res.setHeader(name, value);
  }
}

// ---------------------------------------------------------------
// CORS allowlist (shared across endpoints)
// ---------------------------------------------------------------

const DEFAULT_ORIGINS = [
  'http://localhost:3000',
  'http://localhost:5173',
  'http://localhost:4173',
  'https://ai-bora-stellar.vercel.app',
  'https://aibora-api.vercel.app',
  'https://ai-bora-staging.vercel.app',
  'https://aibora.pt',
  'https://www.aibora.pt',
];

function buildAllowedOrigins(): string[] {
  const extra = process.env.ALLOWED_ORIGINS;
  if (!extra) return DEFAULT_ORIGINS;
  const parsed = extra.split(',').map((o) => o.trim()).filter(Boolean);
  return [...new Set([...DEFAULT_ORIGINS, ...parsed])];
}

export const ALLOWED_ORIGINS = buildAllowedOrigins();

/**
 * Sets CORS headers when the request origin is allowlisted.
 * Returns the allowlisted origin, or null (no CORS headers set).
 */
export function applyCors(req: VercelRequest, res: VercelResponse): string | null {
  applySecurityHeaders(res);
  const origin = req.headers.origin;
  if (origin && ALLOWED_ORIGINS.includes(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-Api-Key, Authorization');
    return origin;
  }
  return null;
}

export function requireJsonBody(req: VercelRequest, res: VercelResponse): boolean {
  const contentType = req.headers['content-type'];
  if (typeof contentType !== 'string' || contentType.split(';')[0].trim().toLowerCase() !== 'application/json') {
    res.status(415).json({ error: 'Content-Type must be application/json' });
    return false;
  }

  try {
    const body = req.body;
    if (body && typeof body === 'object' && !Array.isArray(body)) return true;
  } catch {
    // Vercel's body getter can throw while parsing malformed JSON.
  }

  res.status(400).json({ error: 'Request body must be a JSON object' });
  return false;
}

// ---------------------------------------------------------------
// In-memory fixed-window rate limiter (best-effort on serverless)
// ---------------------------------------------------------------

interface WindowRecord {
  count: number;
  resetAt: number;
}

const windows = new Map<string, WindowRecord>();

// Periodic cleanup so the Map does not grow unbounded across warm invocations.
const CLEANUP_INTERVAL_MS = 60_000;
let lastCleanup = Date.now();

function cleanup(now: number): void {
  if (now - lastCleanup < CLEANUP_INTERVAL_MS) return;
  lastCleanup = now;
  for (const [key, rec] of windows.entries()) {
    if (rec.resetAt <= now) {
      windows.delete(key);
    }
  }
}

export function getClientIp(req: VercelRequest): string {
  if (process.env.VERCEL === '1') {
    for (const header of ['x-vercel-forwarded-for', 'x-real-ip', 'x-forwarded-for']) {
      const value = req.headers[header];
      if (typeof value !== 'string') continue;
      const address = value.split(',').at(-1)?.trim();
      if (address && isIP(address)) return address;
    }
  }
  return (req.socket && req.socket.remoteAddress) || 'unknown';
}

// ---------------------------------------------------------------
// Firebase ID token verification (for admin-tier endpoints)
// ---------------------------------------------------------------

/**
 * Lazily initializes firebase-admin (Auth + Firestore share the app) and
 * returns the Auth instance. Shared by token verification, custom token
 * minting and custom claim assignment.
 */
export async function getFirebaseAdminAuth() {
  return getAdminAuth();
}

/**
 * Verified roles that may execute privileged operations.
 * NOTE (H3/H9 fix): the role MUST come from the server-assigned custom claim
 * (set via /api/set-admin-claim) — a mere authenticated user is NOT enough.
 */
export const PRIVILEGED_ROLES = ['admin', 'salesRep'] as const;

export interface VerifiedSession {
  uid: string;
  role: string | null;
  authTime?: number;
}

/**
 * Verifies a Firebase ID token from the `Authorization: Bearer <token>` header
 * and returns the uid AND the role claim (from /api/set-admin-claim) when valid.
 * Returns null when invalid (no response sent — caller decides).
 */
export async function verifyFirebaseIdToken(
  req: VercelRequest,
  options?: { checkRevoked?: boolean },
): Promise<VerifiedSession | null> {
  const header = req.headers.authorization;
  if (typeof header !== 'string' || !header.startsWith('Bearer ')) return null;
  const idToken = header.slice('Bearer '.length).trim();
  if (!idToken) return null;

  try {
    const auth = await getFirebaseAdminAuth();
    const decoded = await auth.verifyIdToken(idToken, options?.checkRevoked);
    // H3/H9 fix: expose the role claim so callers can enforce it.
    const role = typeof decoded.role === 'string' ? decoded.role : null;
    return { uid: decoded.uid, role, authTime: decoded.auth_time };
  } catch (error) {
    console.error('[Security] Firebase ID token verification failed:', error);
    return null;
  }
}

export interface RateLimitOptions {
  /** Bucket name, e.g. 'send-email' */
  name: string;
  /** Max requests allowed per window */
  limit: number;
  /** Window size in milliseconds */
  windowMs: number;
  /** Override the identity (defaults to client IP) — e.g. key by email. */
  keyOverride?: string;
}

/**
 * Fixed-window rate limiter keyed by (name, client IP).
 * Returns true when the request is allowed; when false it has already
 * sent a 429 response with standard rate-limit headers.
 */
export function checkRateLimit(
  req: VercelRequest,
  res: VercelResponse,
  opts: RateLimitOptions
): boolean {
  const identity = opts.keyOverride ?? getClientIp(req);
  const key = `${opts.name}:${identity}`;
  const now = Date.now();

  let rec = windows.get(key);
  if (!rec || rec.resetAt <= now) {
    rec = { count: 0, resetAt: now + opts.windowMs };
    windows.set(key, rec);
  }

  rec.count += 1;

  cleanup(now);
  return reportRateLimit(res, opts, rec, now, rec.count <= opts.limit);
}

/**
 * Reserve one request against a deployment-wide rolling window.
 * Configure Firestore TTL on api_rate_limits.expiresAt to clean up old keys.
 */
export async function checkSharedRateLimit(
  req: VercelRequest,
  res: VercelResponse,
  opts: RateLimitOptions,
): Promise<boolean> {
  const identity = opts.keyOverride ?? getClientIp(req);
  try {
    const result = await reserveRateWindow(identity, opts);
    return reportRateLimit(res, opts, result, result.now, result.allowed);
  } catch (error) {
    console.error('[Security] Shared rate limiter unavailable:', error);
    res.status(503).json({ error: 'Rate limiter unavailable. Try again later.' });
    return false;
  }
}

export async function reserveSharedRateLimit(opts: RateLimitOptions & { keyOverride: string }): Promise<boolean> {
  return (await reserveRateWindow(opts.keyOverride, opts)).allowed;
}

async function reserveRateWindow(identity: string, opts: RateLimitOptions) {
  const key = createHash('sha256').update(JSON.stringify([opts.name, identity])).digest('hex');
  const db = getFirebaseAdminDb();
  const ref = db.collection('api_rate_limits').doc(key);
  return db.runTransaction(async (transaction) => {
    const stored: unknown = (await transaction.get(ref)).data()?.requests;
    const now = Date.now();
    const requests = Array.isArray(stored)
      ? stored.filter((time): time is number => typeof time === 'number' && time > now - opts.windowMs)
      : [];
    const allowed = requests.length < opts.limit;

    if (allowed) {
      requests.push(now);
      // expiresAt is a Firestore Timestamp (Admin SDK Date) used by the
      // api_rate_limits TTL policy; see docs/FIRESTORE_OPERATIONS.md.
      transaction.set(ref, { requests, expiresAt: new Date(now + opts.windowMs) });
    }

    return { now, count: requests.length, resetAt: requests[0] + opts.windowMs, allowed };
  });
}

function reportRateLimit(
  res: VercelResponse,
  opts: RateLimitOptions,
  record: WindowRecord,
  now: number,
  allowed: boolean,
): boolean {
  res.setHeader('X-RateLimit-Limit', String(opts.limit));
  res.setHeader('X-RateLimit-Remaining', String(Math.max(0, opts.limit - record.count)));
  res.setHeader('X-RateLimit-Reset', String(Math.ceil(record.resetAt / 1000)));

  if (!allowed) {
    const retryAfter = Math.max(1, Math.ceil((record.resetAt - now) / 1000));
    res.setHeader('Retry-After', String(retryAfter));
    res.status(429).json({
      error: 'Too many requests',
      message: `Rate limit of ${opts.limit} requests per ${Math.round(
        opts.windowMs / 1000
      )}s exceeded. Try again later.`,
    });
    return false;
  }

  return true;
}
