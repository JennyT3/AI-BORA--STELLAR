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
 *   available → assigned → in_review → approved | rejected | in_revision
 *
 * On approval, the task status transitions to "approved" and a
 * completedAt timestamp is recorded. The collaborator can then
 * claim their 30% split via /api/stellar-pay with the invoiceId.
 */

import type { VercelRequest, VercelResponse } from '@vercel/node';
import { initializeApp, cert, getApps } from 'firebase-admin/app';
import { getFirestore, FieldValue } from 'firebase-admin/firestore';
import {
  applyCors,
  checkRateLimit,
  verifyFirebaseIdToken,
  PRIVILEGED_ROLES,
} from './_lib/security.js';

const RATE_LIMIT = { name: 'task-approve', limit: 30, windowMs: 60_000 } as const;

if (!getApps().length) {
  initializeApp({
    credential: cert({
      projectId: process.env.FIREBASE_PROJECT_ID,
      clientEmail: process.env.FIREBASE_CLIENT_EMAIL,
      privateKey: process.env.FIREBASE_PRIVATE_KEY?.replace(/\\n/g, '\n'),
    }),
  });
}

const db = getFirestore();

type TaskAction = 'approve' | 'reject' | 'request_revision';

const ACTION_STATUS: Record<TaskAction, string> = {
  approve: 'approved',
  reject: 'rejected',
  request_revision: 'in_revision',
};

export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (req.method === 'OPTIONS') {
    applyCors(req, res);
    return res.status(200).end();
  }
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  applyCors(req, res);
  if (!checkRateLimit(req, res, RATE_LIMIT)) return;

  const session = await verifyFirebaseIdToken(req);
  if (!session || !PRIVILEGED_ROLES.includes(session.role as never)) {
    return res.status(403).json({ error: 'Admin role required' });
  }

  const { taskId, action, note } = req.body ?? {};

  if (!taskId || typeof taskId !== 'string') {
    return res.status(400).json({ error: 'taskId is required' });
  }

  const validActions: TaskAction[] = ['approve', 'reject', 'request_revision'];
  if (!action || !validActions.includes(action)) {
    return res.status(400).json({
      error: `action must be one of: ${validActions.join(', ')}`,
    });
  }

  const taskRef = db.collection('tasks').doc(taskId);
  const snap = await taskRef.get();

  if (!snap.exists) {
    return res.status(404).json({ error: 'Task not found' });
  }

  const task = snap.data() ?? {};

  const reviewableStatuses = ['in_review', 'submitted', 'assigned', 'pending'];
  if (!reviewableStatuses.includes(task.status)) {
    return res.status(409).json({
      error: `Task status "${task.status}" cannot be reviewed. Expected one of: ${reviewableStatuses.join(', ')}`,
      currentStatus: task.status,
    });
  }

  const newStatus = ACTION_STATUS[action as TaskAction];
  const now = new Date().toISOString();

  const update: Record<string, unknown> = {
    status: newStatus,
    reviewedBy: session.uid,
    reviewedAt: now,
    updatedAt: now,
  };

  if (action === 'approve') {
    update.completedAt = now;
    update.approvedAt = now;
  }

  if (note && typeof note === 'string') {
    update.reviewNote = note.slice(0, 500);
    update.reviewHistory = FieldValue.arrayUnion({
      action,
      note: note.slice(0, 500),
      by: session.uid,
      at: now,
    });
  }

  await taskRef.update(update);

  const updated = await taskRef.get();

  return res.status(200).json({
    success: true,
    taskId,
    action,
    previousStatus: task.status,
    newStatus,
    task: updated.data(),
  });
}
