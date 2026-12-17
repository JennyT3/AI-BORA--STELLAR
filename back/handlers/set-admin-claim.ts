/**
 * API Endpoint: Assign the `admin` custom claim to a Firebase Auth user.
 *
 * WHY THIS EXISTS (Bloque 2 fix):
 * `firestore.rules` gates privileged access behind
 *   request.auth.token.role == 'admin'
 * but nothing in the codebase ever assigned that claim — so `isAdmin()`
 * never matched and every admin-gated rule silently failed.
 *
 * HOW ADMINS ARE CREATED (workflow):
 *  1. Create the user in Firebase Console (Authentication → Add user).
 *  2. Run ONCE per admin (server-to-server, INTERNAL_API_KEY required):
 *
 *     curl -X POST https://aibora-api.vercel.app/api/set-admin-claim \
 *       -H "Content-Type: application/json" \
 *       -H "x-api-key: $INTERNAL_API_KEY" \
 *       -d '{"email": "admin@aibora.pt"}'
 *
 *  3. The admin must sign out and sign back in (or call getIdToken(true))
 *     for the claim to appear in a refreshed ID token.
 *
 * SECURITY:
 *  - Requires INTERNAL_API_KEY (x-api-key header). This is a one-time
 *    server-to-server operation; it is NOT callable from the browser.
 *  - Accepts lookup by `email` (recommended) or direct `uid`.
 *  - Rejects promoting a user that already has a different elevated role
 *    claim without an explicit `force` flag (guards against typos in uid).
 *  - Rate limited per IP as defense in depth.
 */

import type { VercelRequest, VercelResponse } from '@vercel/node';
import { requireInternalApiKey, checkRateLimit, checkSharedRateLimit, requireJsonBody } from '../api/_lib/security.js';

const RATE_LIMIT = { name: 'set-admin-claim', limit: 5, windowMs: 60_000 } as const;

export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  // Server-to-server only: internal API key gate (safe-by-default).
  if (!requireInternalApiKey(req, res)) return;
  if (!requireJsonBody(req, res) || !checkRateLimit(req, res, RATE_LIMIT)) return;
  if (!await checkSharedRateLimit(req, res, RATE_LIMIT)) return;

  try {
    const { uid, email, role, force } = req.body || {};

    const targetRole = role === 'admin' || role === 'salesRep' || role === 'client' ? role : 'admin';

    const { getFirebaseAdminAuth } = await import('../api/_lib/security.js');
    const auth = await getFirebaseAdminAuth();

    let targetUid: string;
    if (uid) {
      targetUid = String(uid);
    } else if (email) {
      const user = await auth.getUserByEmail(String(email).toLowerCase().trim());
      targetUid = user.uid;
    } else {
      return res.status(400).json({ error: 'uid or email is required' });
    }

    const user = await auth.getUser(targetUid);

    // Guard: don't silently overwrite an existing elevated role.
    const existingRole = (user.customClaims as { role?: string } | undefined)?.role;
    if (existingRole && existingRole !== targetRole && force !== true) {
      return res.status(409).json({
        error: 'Role conflict',
        message: `User already has role '${existingRole}'. Pass force=true to overwrite.`,
      });
    }

    await auth.setCustomUserClaims(targetUid, { role: targetRole });

    return res.status(200).json({
      success: true,
      uid: targetUid,
      email: user.email,
      role: targetRole,
      previousRole: existingRole || null,
      message: `Custom claim role='${targetRole}' set. User must re-authenticate (or call getIdToken(true)) for it to take effect.`,
    });
  } catch (error: any) {
    console.error('[SetAdminClaim] Error:', error);
    if (error?.code === 'auth/user-not-found') {
      return res.status(404).json({ success: false, error: 'User not found' });
    }
    return res.status(500).json({ success: false, error: 'Internal server error' });
  }
}
