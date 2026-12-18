/**
 * API Endpoint: Assign a server-side custom claim role to a Firebase Auth user.
 *
 * WHY THIS EXISTS (Bloque 2 fix):
 * `firestore.rules` gates privileged access behind
 *   request.auth.token.role == 'admin'
 * but nothing in the codebase ever assigned that claim — so `isAdmin()`
 * never matched and every admin-gated rule silently failed.
 *
 * HOW ADMINS ARE CREATED (workflow):
 *  1. Create the user in Firebase Console (Authentication → Add user), or
 *     create the first admin with the one-time bootstrap script:
 *       node back/scripts/bootstrap-admin.mjs admin@aibora.pt
 *     See docs/ADMIN_BOOTSTRAP.md for the full procedure. The bootstrap is a
 *     server-side CLI script — there is deliberately NO unauthenticated or
 *     API-key-only endpoint for creating the first admin.
 *  2. Additional role changes go through this endpoint and require BOTH:
 *       - INTERNAL_API_KEY in the `x-api-key` header, AND
 *       - a valid Firebase ID token in `Authorization: Bearer <token>` whose
 *         server-assigned `role` claim is already `admin`.
 *  3. The target user must sign out and sign back in (or call
 *     getIdToken(true)) for the claim to appear in a refreshed ID token.
 *
 * SECURITY:
 *  - Safe-by-default when INTERNAL_API_KEY is missing (503) and when the
 *    caller has no valid admin ID token (401/403).
 *  - Accepts lookup by `uid` or `email` (normalized).
 *  - Rejects promoting/overwriting an existing different role unless
 *    `force: true` is explicitly passed.
 *  - An admin cannot demote their own admin role.
 *  - Rate limited to 3 requests/hour/IP using both local and shared
 *    (Firestore-backed) limiters.
 *  - Every call is recorded in the server-owned `audit_logs` collection.
 */

import type { VercelRequest, VercelResponse } from '@vercel/node';
import { writeAuditLog } from '../api/_lib/audit.js';
import { normalizeEmail } from '../api/_lib/email.js';
import {
  applySecurityHeaders,
  getFirebaseAdminAuth,
  requireInternalApiKey,
  checkRateLimit,
  checkSharedRateLimit,
  requireJsonBody,
  verifyFirebaseIdToken,
  getClientIp,
} from '../api/_lib/security.js';

const RATE_LIMIT = { name: 'set-admin-claim', limit: 3, windowMs: 60 * 60_000 } as const;
const ALLOWED_ROLES = ['admin', 'salesRep', 'client'] as const;
type TargetRole = (typeof ALLOWED_ROLES)[number];

export default async function handler(req: VercelRequest, res: VercelResponse) {
  applySecurityHeaders(res);
  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  const ip = getClientIp(req);
  let body: Record<string, unknown> = {};
  try {
    const rawBody = req.body;
    if (rawBody && typeof rawBody === 'object' && !Array.isArray(rawBody)) {
      body = rawBody as Record<string, unknown>;
    }
  } catch {
    // Malformed JSON is rejected by requireJsonBody below.
  }

  let actorUid: string | null = null;
  let actorRole: string | null = null;
  let targetUid: string | null = typeof body.uid === 'string' ? body.uid.trim() || null : null;
  let targetEmail: string | null = normalizeEmail(body.email);
  let role: string | null = typeof body.role === 'string' ? body.role : null;

  const log = (success: boolean, extra: Record<string, unknown> = {}) => writeAuditLog({
    event: 'set-admin-claim',
    action: 'set-admin-claim',
    success,
    actorUid,
    actorRole,
    targetUid,
    targetEmail,
    role,
    ip,
    timestamp: new Date().toISOString(),
    ...extra,
  });

  const fail = async (
    status: number,
    payload: Record<string, unknown>,
    reason: string,
    extra: Record<string, unknown> = {},
  ) => {
    await log(false, { reason, ...extra });
    return res.status(status).json(payload);
  };

  if (req.method !== 'POST') {
    await log(false, { reason: 'method_not_allowed' });
    return res.status(405).json({ error: 'Method not allowed' });
  }

  // Server-to-server key gate (safe-by-default when INTERNAL_API_KEY is missing).
  if (!requireInternalApiKey(req, res)) {
    await log(false, {
      reason: process.env.INTERNAL_API_KEY ? 'invalid_api_key' : 'missing_api_key',
    });
    return;
  }
  if (!requireJsonBody(req, res)) {
    await log(false, { reason: 'invalid_json_body' });
    return;
  }
  if (!checkRateLimit(req, res, RATE_LIMIT)) {
    await log(false, { reason: 'local_rate_limited' });
    return;
  }
  if (!await checkSharedRateLimit(req, res, RATE_LIMIT)) {
    await log(false, { reason: 'shared_rate_limited' });
    return;
  }

  // Second factor: caller must already be an admin per their server-issued token.
  const session = await verifyFirebaseIdToken(req, { checkRevoked: true });
  if (!session) {
    return fail(401, { error: 'Authentication required' }, 'unauthenticated');
  }
  actorUid = session.uid;
  actorRole = session.role;
  if (session.role !== 'admin') {
    return fail(403, { error: 'Admin role required' }, 'forbidden');
  }

  try {
    const { uid, email, force } = body;

    let targetRole: TargetRole;
    if (role === null) {
      targetRole = 'admin';
      role = targetRole;
    } else if (typeof role === 'string' && (ALLOWED_ROLES as readonly string[]).includes(role)) {
      targetRole = role as TargetRole;
    } else {
      return fail(400, { error: 'role must be one of: ' + ALLOWED_ROLES.join(', ') }, 'invalid_role');
    }

    let lookupEmail: string | null = null;
    if (uid !== undefined && uid !== null) {
      if (typeof uid !== 'string' || !uid.trim()) {
        return fail(400, { error: 'uid must be a non-empty string' }, 'invalid_uid');
      }
      targetUid = uid.trim();
    } else if (email !== undefined && email !== null) {
      if (typeof email !== 'string' || !email.trim()) {
        return fail(400, { error: 'Invalid email' }, 'invalid_email');
      }
      lookupEmail = normalizeEmail(email);
      if (!lookupEmail) {
        return fail(400, { error: 'Invalid email' }, 'invalid_email');
      }
      targetEmail = lookupEmail;
    } else {
      return fail(400, { error: 'uid or email is required' }, 'missing_target');
    }

    const auth = await getFirebaseAdminAuth();

    if (!targetUid && lookupEmail) {
      const lookup = await auth.getUserByEmail(lookupEmail);
      targetUid = lookup.uid;
    }
    if (!targetUid) {
      return fail(400, { error: 'uid or email is required' }, 'missing_target');
    }

    const user = await auth.getUser(targetUid);
    targetEmail = normalizeEmail(user.email) || targetEmail;

    // Never allow the last-admin style mistake of an admin demoting themselves.
    if (targetUid === session.uid && targetRole !== 'admin') {
      return fail(
        400,
        { error: 'Admins cannot demote their own admin role' },
        'self_demotion',
        { targetRole },
      );
    }

    // Guard: don't silently overwrite an existing elevated role.
    const existingRole = (user.customClaims as { role?: string } | undefined)?.role;
    if (existingRole && existingRole !== targetRole && force !== true) {
      return fail(
        409,
        {
          error: 'Role conflict',
          message: `User already has role '${existingRole}'. Pass force=true to overwrite.`,
        },
        'role_conflict',
        { previousRole: existingRole, targetRole },
      );
    }

    const nextClaims = {
      ...(user.customClaims && typeof user.customClaims === 'object' ? user.customClaims : {}),
      role: targetRole,
    };
    await auth.setCustomUserClaims(targetUid, nextClaims);
    await log(true, {
      targetRole,
      previousRole: existingRole || null,
      force: force === true,
    });

    return res.status(200).json({
      success: true,
      uid: targetUid,
      email: user.email,
      role: targetRole,
      previousRole: existingRole || null,
      message: `Custom claim role='${targetRole}' set. User must re-authenticate (or call getIdToken(true)) for it to take effect.`,
    });
  } catch (error: unknown) {
    const code = (error as { code?: string })?.code;
    console.error('[SetAdminClaim] Error:', error);
    if (code === 'auth/user-not-found' || code === 'auth/email-not-found') {
      return fail(404, { success: false, error: 'User not found' }, 'user_not_found', { targetRole: role });
    }
    if (code === 'auth/invalid-email') {
      return fail(400, { success: false, error: 'Invalid email' }, 'invalid_email', { targetRole: role });
    }
    return fail(500, { success: false, error: 'Internal server error' }, 'internal_error');
  }
}
