/**
 * POST /api/task-approve
 *
 * Approves or rejects a task. Admin-only.
 *
 * Body:
 *   taskId   — Firestore document ID in the `tasks` collection
 *   action   — "approve" | "reject" | "request_revision"
 *   note     — optional reviewer note stored on the task
 *
 * Auth: requires admin Firebase ID token.
 *
 * Task lifecycle:
 *   available → assigned → in_review / in_revision → approved | rejected | in_revision
 *
 * On approval, the task status transitions to "approved" and a
 * completedAt timestamp is recorded. The invoice owner or an admin can
 * submit the invoice payment through /api/stellar-pay, which handles the split.
 */

import type { VercelRequest, VercelResponse } from '@vercel/node';
import { FieldValue } from 'firebase-admin/firestore';
import { getFirebaseAdminDb } from '../api/_lib/firebaseAdmin.js';
import { applyCors, checkRateLimit, checkSharedRateLimit, requireJsonBody, verifyFirebaseIdToken } from '../api/_lib/security.js';

const RATE_LIMIT = { name: 'task-approve', limit: 30, windowMs: 60_000 } as const;
const REVIEWABLE_STATUSES = ['in_review', 'in_revision', 'submitted', 'assigned', 'pending'];
const ACTION_STATUS = {
  approve: 'approved',
  reject: 'rejected',
  request_revision: 'in_revision',
} as const;

export default async function handler(req: VercelRequest, res: VercelResponse) {
  applyCors(req, res);
  if (req.method === 'OPTIONS') return res.status(200).end();
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
  if (!requireJsonBody(req, res) || !checkRateLimit(req, res, RATE_LIMIT)) return;

  const session = await verifyFirebaseIdToken(req);
  if (!session) return res.status(401).json({ error: 'Authentication required' });
  if (session.role !== 'admin') return res.status(403).json({ error: 'Admin role required' });

  const { taskId, action, note } = req.body;
  if (typeof taskId !== 'string' || !taskId.trim() || taskId.includes('/')) {
    return res.status(400).json({ error: 'taskId must be a Firestore document ID' });
  }
  if (typeof action !== 'string' || !Object.hasOwn(ACTION_STATUS, action)) {
    return res.status(400).json({ error: 'action must be one of: ' + Object.keys(ACTION_STATUS).join(', ') });
  }

  if (!await checkSharedRateLimit(req, res, RATE_LIMIT)) return;

  const newStatus = ACTION_STATUS[action as keyof typeof ACTION_STATUS];
  try {
    const db = getFirebaseAdminDb();
    const taskRef = db.collection('tasks').doc(taskId);
    const result = await db.runTransaction(async (transaction) => {
      const task = (await transaction.get(taskRef)).data();
      if (!task) return { kind: 'missing' } as const;
      const awaitingRevision = task.status === 'in_revision' && task.lastReviewAction === 'request_revision' &&
        !(Date.parse(task.deliveryData) > Date.parse(task.reviewedAt));
      if (!REVIEWABLE_STATUSES.includes(task.status) || awaitingRevision) {
        return { kind: 'conflict', previousStatus: task.status } as const;
      }

      const now = new Date().toISOString();
      const reviewNote = typeof note === 'string' ? note.slice(0, 500) : '';
      const decision = { action, note: reviewNote, by: session.uid, at: now };
      const update = {
        status: newStatus,
        lastReviewAction: action,
        reviewedBy: session.uid,
        reviewedAt: now,
        updatedAt: now,
        ...(action === 'approve' && { completedAt: now, approvedAt: now, dataApproval: now }),
        ...(reviewNote && { reviewNote }),
      };

      transaction.update(taskRef, { ...update, reviewHistory: FieldValue.arrayUnion(decision) });
      return {
        kind: 'updated',
        previousStatus: task.status,
        task: { ...task, ...update, reviewHistory: [...(Array.isArray(task.reviewHistory) ? task.reviewHistory : []), decision] },
      } as const;
    });

    if (result.kind === 'missing') return res.status(404).json({ error: 'Task not found' });
    if (result.kind === 'conflict') {
      return res.status(409).json({
        error: 'Task status cannot be reviewed. Expected one of: ' + REVIEWABLE_STATUSES.join(', '),
        currentStatus: result.previousStatus,
      });
    }

    return res.status(200).json({
      success: true,
      taskId,
      action,
      previousStatus: result.previousStatus,
      newStatus,
      task: result.task,
    });
  } catch (error) {
    console.error('[TaskApprove] Could not review task:', error);
    return res.status(500).json({ error: 'Could not review task' });
  }
}
