/**
 * Shared security middleware for AI BORA API routes.
 *
 * Provides:
 *  - requireInternalApiKey(): x-api-key gate for privileged/money-moving endpoints.
 *  - applyCors(): shared origin allowlist.
 *  - checkRateLimit(): best-effort fixed-window limiter backed by a shared Map.
 *
 * NOTE ON RATE LIMITING ON SERVERLESS: Vercel cold-starts/isolates function
 * instances, so an in-memory Map is BEST-EFFORT only (each warm instance has
 * its own Map). It stops casual abuse and burst spam, but for hard guarantees
 * pair it with Vercel WAF rate limiting or an Upstash/Redis counter.
 */

import type { VercelRequest, VercelResponse } from '@vercel/node';
import { timingSafeEqual } from 'node:crypto';

// ---------------------------------------------------------------
// Internal API key gate (same pattern as sign-and-submit.ts)
// ---------------------------------------------------------------

/**
 * Constant-time check of a provided x-api-key against INTERNAL_API_KEY.
 * Returns false when the key is not configured or does not match.
 */
export function isValidInternalApiKey(providedKey: string | undefined): boolean {
  const INTERNAL_API_KEY = process.env.INTERNAL_API_KEY;
  if (!INTERNAL_API_KEY || !providedKey) return false;
  const a = Buffer.from(providedKey);
  const b = Buffer.from(INTERNAL_API_KEY);
  return a.length === b.length && timingSafeEqual(a, b);
}

export function requireInternalApiKey(req: VercelRequest, res: VercelResponse): boolean {
  const INTERNAL_API_KEY = process.env.INTERNAL_API_KEY;

  // Safe-by-default: endpoint is DISABLED unless the key is configured.
  if (!INTERNAL_API_KEY) {
    console.error('[Security] DISABLED: INTERNAL_API_KEY not configured');
    res.status(503).json({
      error: 'Endpoint disabled',
      message: 'INTERNAL_API_KEY is not configured on the server.',
    });
    return false;
  }

  const providedKey = req.headers['x-api-key'] as string | undefined;
  const equal = isValidInternalApiKey(providedKey);

  if (!providedKey || !equal) {
    res.status(401).json({ error: 'Unauthorized' });
    return false;
  }

  return true;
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
  const origin = req.headers.origin;
  if (origin && ALLOWED_ORIGINS.includes(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-Api-Key, Authorization');
    return origin;
  }
  return null;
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

function getClientIp(req: VercelRequest): string {
  const forwarded = req.headers['x-forwarded-for'] as string | undefined;
  if (forwarded) {
    return forwarded.split(',')[0].trim();
  }
  return (req.socket && req.socket.remoteAddress) || 'unknown';
}

// ---------------------------------------------------------------
// Firebase ID token verification (for admin-tier endpoints)
// ---------------------------------------------------------------

let adminAuthPromise: Promise<import('firebase-admin/auth').Auth> | null = null;

/**
 * Lazily initializes firebase-admin (Auth + Firestore share the app) and
 * returns the Auth instance. Shared by token verification, custom token
 * minting and custom claim assignment.
 */
export async function getFirebaseAdminAuth() {
  if (!adminAuthPromise) {
    adminAuthPromise = (async () => {
      const { initializeApp, cert, getApps } = await import('firebase-admin/app');
      const { getAuth } = await import('firebase-admin/auth');
      if (!getApps().length) {
        initializeApp({
          credential: cert({
            projectId: process.env.FIREBASE_PROJECT_ID,
            clientEmail: process.env.FIREBASE_CLIENT_EMAIL,
            privateKey: process.env.FIREBASE_PRIVATE_KEY?.replace(/\\n/g, '\n'),
          }),
        });
      }
      return getAuth();
    })();
  }
  return adminAuthPromise;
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
}

/**
 * Verifies a Firebase ID token from the `Authorization: Bearer <token>` header
 * and returns the uid AND the role claim (from /api/set-admin-claim) when valid.
 * Returns null when invalid (no response sent — caller decides).
 */
export async function verifyFirebaseIdToken(
  req: VercelRequest
): Promise<VerifiedSession | null> {
  const header = req.headers.authorization as string | undefined;
  if (!header || !header.startsWith('Bearer ')) return null;
  const idToken = header.slice('Bearer '.length).trim();
  if (!idToken) return null;

  try {
    const auth = await getFirebaseAdminAuth();
    const decoded = await auth.verifyIdToken(idToken);
    // H3/H9 fix: expose the role claim so callers can enforce it.
    const role = typeof decoded.role === 'string' ? decoded.role : null;
    return { uid: decoded.uid, role };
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

  res.setHeader('X-RateLimit-Limit', String(opts.limit));
  res.setHeader('X-RateLimit-Remaining', String(Math.max(0, opts.limit - rec.count)));
  res.setHeader('X-RateLimit-Reset', String(Math.ceil(rec.resetAt / 1000)));

  if (rec.count > opts.limit) {
    const retryAfter = Math.max(1, Math.ceil((rec.resetAt - now) / 1000));
    res.setHeader('Retry-After', String(retryAfter));
    res.status(429).json({
      error: 'Too many requests',
      message: `Rate limit of ${opts.limit} requests per ${Math.round(
        opts.windowMs / 1000
      )}s exceeded. Try again later.`,
    });
    return false;
  }

  cleanup(now);
  return true;
}
