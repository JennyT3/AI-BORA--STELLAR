/**
 * API Endpoint: Register a Pollar user + custodial wallet.
 *
 * Registers an AI BORA collaborator/vendor on Pollar so they hold a custodial
 * Stellar wallet that can RECEIVE the 30% share paid by the on-chain
 * PaymentSplitter. Once funded, the collaborator can off-ramp it to local fiat
 * (Mobile Money / bank) with the SEP-24 flow driven by @pollar/core in the
 * browser.
 *
 * Requires POLLAR_SECRET_KEY (server-side only). Never expose it via VITE_*.
 */
import type { VercelRequest, VercelResponse } from '@vercel/node';
import { getFirebaseAdminDb } from '../api/_lib/firebaseAdmin.js';
import { registerPollarUser, isPollarConfigured } from '../services/pollar.js';
import { applyCors, checkRateLimit, checkSharedRateLimit, requireJsonBody, verifyFirebaseIdToken } from '../api/_lib/security.js';

// H5 fix: these endpoints proxy the Pollar SERVER API (secret-key side) and
// can provision custodial wallets at arbitrary names — they burned Pollar
// quota anonymously. Now they require a valid Firebase session (any role:
// clients will use this from the portal) plus a per-IP rate limit.
const RATE_LIMIT = { name: 'pollar-register', limit: 10, windowMs: 60_000 } as const;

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

  const { email, firstName, lastName } = req.body || {};
  // H5 fix: externalId is NOT trusted from the request body.
  // It is read from Firestore (source of truth) or generated server-side.

  if (email !== undefined && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return res.status(400).json({ error: 'Invalid email' });
  }

  if (!await checkSharedRateLimit(req, res, RATE_LIMIT)) return;

  try {
    // H5 fix: Read the collaborator's Pollar registration from Firestore.
    // The Firestore rule reserves Pollar registration data for trusted writers.
    const db = getFirebaseAdminDb();
    const collaboratorDoc = await db.collection('collaborators').doc(session.uid).get();

    let externalId: string;

    if (collaboratorDoc.exists) {
      const data = collaboratorDoc.data();
      if (data?.pollarExternalId) {
        // Already registered. Return existing wallet info.
        // (In production, consider querying Pollar to refresh, but for now reuse)
        externalId = data.pollarExternalId;
        console.log(`[Pollar] User ${session.uid} already registered with externalId ${externalId}`);
      } else {
        // Document exists but no pollarExternalId yet.
        // This is the first-time registration flow.
        // Generate or use a server-side pattern for externalId.
        externalId = `pollar_${session.uid}_${Date.now()}`;
        // Save it to Firestore so future requests reuse the same ID
        await db.collection('collaborators').doc(session.uid).set({
          pollarExternalId: externalId,
          pollarRegisteredAt: new Date(),
        }, { merge: true });
      }
    } else {
      // No collaborator doc yet. Create one with the externalId.
      externalId = `pollar_${session.uid}_${Date.now()}`;
      await db.collection('collaborators').doc(session.uid).set({
        pollarExternalId: externalId,
        pollarRegisteredAt: new Date(),
      });
    }

    // Now register with Pollar using the server-validated externalId
    const result = await registerPollarUser({ externalId, email, firstName, lastName, withWallet: true });

    return res.status(201).json({
      success: true,
      userId: result.userId,
      pollarWallet: result.walletAddress || null,
      funded: result.funded === true,
      message: 'Pollar user registered with custodial wallet',
    });
  } catch (error: any) {
    console.error('Pollar register error:', error);
    const status = typeof error?.status === 'number' ? error.status : 502;
    return res.status(status).json({
      success: false,
      error: error?.code || 'POLLAR_REGISTER_FAILED',
      message: error?.message || 'Failed to register Pollar user',
    });
  }
}
