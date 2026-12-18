/**
 * POST /api/commission-approve
 *
 * Admin-only payout approval. Body: { commissionId }.
 * Auth: valid Firebase ID token whose server-assigned role claim is `admin`.
 *
 * Marks the commission paid with approval metadata (approvedBy/approvedAt)
 * and atomically records the approval in the server-owned `audit_logs`
 * collection. The endpoint is idempotent when the same admin has already
 * approved the payout (e.g. after the client-side metadata write).
 */

import type { VercelRequest, VercelResponse } from '@vercel/node';
import { getFirebaseAdminDb } from '../api/_lib/firebaseAdmin.js';
import { writeAuditLog } from '../api/_lib/audit.js';
import {
  applyCors,
  checkRateLimit,
  checkSharedRateLimit,
  getClientIp,
  requireJsonBody,
  verifyFirebaseIdToken,
} from '../api/_lib/security.js';

const RATE_LIMIT = { name: 'commission-approve', limit: 30, windowMs: 60_000 } as const;

export default async function handler(req: VercelRequest, res: VercelResponse) {
  applyCors(req, res);
  if (req.method === 'OPTIONS') return res.status(200).end();
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
  if (!requireJsonBody(req, res) || !checkRateLimit(req, res, RATE_LIMIT)) return;

  const session = await verifyFirebaseIdToken(req, { checkRevoked: true });
  const ip = getClientIp(req);
  const body = req.body && typeof req.body === 'object' && !Array.isArray(req.body)
    ? req.body as Record<string, unknown>
    : {};
  const rawId = body.commissionId ?? body.id;
  const commissionId = typeof rawId === 'string' ? rawId.trim() : '';

  const baseAudit = {
    event: 'commission-approve',
    action: 'commission-approve',
    actorUid: session?.uid ?? null,
    actorRole: session?.role ?? null,
    targetUid: null as string | null,
    targetEmail: null as string | null,
    commissionId: commissionId || null,
    role: session?.role ?? null,
    ip,
  };

  const logFailure = async (reason: string, extra: Record<string, unknown> = {}) => {
    await writeAuditLog({
      ...baseAudit,
      success: false,
      reason,
      timestamp: new Date().toISOString(),
      ...extra,
    });
  };

  if (!session) {
    await logFailure('unauthenticated');
    return res.status(401).json({ error: 'Authentication required' });
  }
  if (session.role !== 'admin') {
    await logFailure('forbidden');
    return res.status(403).json({ error: 'Admin role required' });
  }
  if (!await checkSharedRateLimit(req, res, RATE_LIMIT)) {
    await logFailure('rate_limited');
    return;
  }
  if (!commissionId || commissionId.includes('/')) {
    await logFailure('invalid_commission_id');
    return res.status(400).json({ error: 'commissionId must be a Firestore document ID' });
  }

  const fail = async (
    status: number,
    payload: Record<string, unknown>,
    reason: string,
    extra: Record<string, unknown> = {},
  ) => {
    await logFailure(reason, extra);
    return res.status(status).json(payload);
  };

  try {
    const db = getFirebaseAdminDb();
    const commissionRef = db.collection('commissions').doc(commissionId);

    const outcome = await db.runTransaction(async (transaction) => {
      const snap = await transaction.get(commissionRef);
      const data = snap.data();
      if (!data) return { kind: 'missing' } as const;

      const now = new Date().toISOString();
      const targetUid = typeof data.salesRepId === 'string' ? data.salesRepId : null;
      const auditBase = {
        ...baseAudit,
        success: true,
        targetUid,
        role: targetUid ? 'salesRep' : baseAudit.role,
        invoiceId: data.invoiceId ?? null,
        salesRepId: data.salesRepId ?? null,
        approvedBy: session.uid,
        approvedAt: now,
        timestamp: now,
      };

      if (data.status === 'paid') {
        if (data.approvedBy !== session.uid) {
          return { kind: 'conflict', approvedBy: data.approvedBy ?? null } as const;
        }
        const auditRef = db.collection('audit_logs').doc();
        transaction.set(auditRef, {
          ...auditBase,
          approvedAt: typeof data.approvedAt === 'string' && data.approvedAt ? data.approvedAt : now,
          alreadyPaid: true,
        });
        return { kind: 'already', commission: data } as const;
      }

      if (data.status !== 'pending') {
        return { kind: 'conflict', status: data.status ?? null } as const;
      }

      const update = {
        status: 'paid',
        approvedBy: session.uid,
        approvedAt: now,
        paidAt: now,
        updatedAt: now,
      };
      transaction.update(commissionRef, update);
      const auditRef = db.collection('audit_logs').doc();
      transaction.set(auditRef, { ...auditBase, previousStatus: data.status });
      return { kind: 'updated', commission: { ...data, ...update } } as const;
    });

    if (outcome.kind === 'missing') {
      return fail(404, { error: 'Commission not found' }, 'not_found');
    }
    if (outcome.kind === 'conflict') {
      return fail(409, { error: 'Commission is not pending approval', ...outcome }, 'conflict');
    }

    return res.status(200).json({
      success: true,
      commissionId,
      status: 'paid',
      approvedBy: session.uid,
      alreadyPaid: outcome.kind === 'already',
      commission: outcome.commission,
    });
  } catch (error) {
    console.error('[CommissionApprove] Could not approve commission:', error);
    return fail(500, { error: 'Could not approve commission' }, 'internal_error');
  }
}
