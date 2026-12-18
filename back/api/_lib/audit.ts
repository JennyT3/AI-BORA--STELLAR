import { getFirebaseAdminDb } from './firebaseAdmin.js';

/**
 * Best-effort append to the server-owned `audit_logs` collection.
 *
 * Audit writes must never crash an endpoint: the mutation has already been
 * decided when we log, and browser clients cannot write audit_logs directly
 * (see firestore.rules). Failures are logged to stderr for alerting.
 */
export async function writeAuditLog(entry: Record<string, unknown>): Promise<void> {
  try {
    const db = getFirebaseAdminDb();
    await db.collection('audit_logs').add({
      timestamp: new Date().toISOString(),
      ...entry,
    });
  } catch (error) {
    console.error('[Audit] Failed to write audit log:', error);
  }
}
