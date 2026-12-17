/**
 * API Endpoint: Verify a Pollar SDK access token server-side.
 *
 * The browser completes a Pollar login with @pollar/core (email OTP, etc.) and
 * receives an access token. This endpoint validates that token against the
 * Pollar SERVER API and returns the user + wallet, so the AI BORA backend can
 * authorize a collaborator's off-ramp and record their Pollar Stellar address.
 */
import type { VercelRequest, VercelResponse } from '@vercel/node';
import { getFirebaseAdminDb } from '../api/_lib/firebaseAdmin.js';
import { verifyPollarToken, isPollarConfigured } from '../services/pollar.js';
import { applyCors, checkRateLimit, checkSharedRateLimit, requireJsonBody, verifyFirebaseIdToken } from '../api/_lib/security.js';

// H5 fix: same hardening as pollar-register — Firebase session + rate limit.
const RATE_LIMIT = { name: 'pollar-verify', limit: 10, windowMs: 60_000 } as const;

// (H5 fix) local duplicate allowlist removed — shared applyCors() is the
// single source of truth and now also allows https://aibora-api.vercel.app.

export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (req.method === 'OPTIONS') {
    applyCors(req, res);
    return res.status(200).end();
  }
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });

  applyCors(req, res);
  if (!requireJsonBody(req, res) || !checkRateLimit(req, res, RATE_LIMIT)) return;

  const session = await verifyFirebaseIdToken(req);
  if (!session) {
    return res.status(401).json({ error: 'Unauthorized: Firebase session required' });
  }

  if (!isPollarConfigured()) {
    return res.status(503).json({
      success: false,
      error: 'Pollar is not configured',
      message: 'POLLAR_SECRET_KEY is missing on the server.',
    });
  }

  const { token } = req.body || {};
  if (!token || typeof token !== 'string' || !token.trim()) {
    return res.status(400).json({ error: 'token is required' });
  }

  if (!await checkSharedRateLimit(req, res, RATE_LIMIT)) return;

  try {
    // H5 fix: Verify that the user has a registered Pollar account (pollarExternalId in Firestore)
    // before accepting a token. This ensures the token belongs to a known collaborator.
    const db = getFirebaseAdminDb();
    const collaboratorDoc = await db.collection('collaborators').doc(session.uid).get();

    if (!collaboratorDoc.exists || !collaboratorDoc.data()?.pollarExternalId) {
      return res.status(422).json({
        error: 'Pollar not configured',
        message: 'Your Pollar account is not yet registered. Call /api/pollar-register first.',
      });
    }

    const result = await verifyPollarToken(token.trim());

    return res.status(200).json({
      success: true,
      userId: result.userId,
      network: result.network,
      wallet: result.wallet || null,
      profile: result.profile || null,
    });
  } catch (error: any) {
    console.error('Pollar verify error:', error);
    const status = typeof error?.status === 'number' ? error.status : 502;
    return res.status(status).json({
      success: false,
      error: error?.code || 'POLLAR_VERIFY_FAILED',
      message: error?.message || 'Failed to verify Pollar token',
    });
  }
}
