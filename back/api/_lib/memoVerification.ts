import { hash } from '@stellar/stellar-sdk';
import { getAdminDb } from './firebaseAdmin.js';

/** Firestore document ID for a base64 memo hash (hex, safe for doc paths). */
export function memoDocId(memoValue: string): string {
  return Buffer.from(memoValue, 'base64').toString('hex').slice(0, 32);
}

function isAlreadyExists(error: unknown): boolean {
  const e = error as { code?: unknown; message?: unknown } | null;
  // gRPC status 6 = ALREADY_EXISTS
  return e?.code === 6 || e?.code === 'already-exists' || /already exists/i.test(String(e?.message ?? ''));
}

export async function verifyPaymentMemo(
  serviceId: string,
  memoValue?: string,
  memoType?: string
): Promise<{ valid: boolean; reason?: string }> {
  if (!memoValue || memoType !== 'hash') {
    return { valid: false, reason: memoType !== 'hash' ? `Memo must be hash type, got: ${memoType}` : 'Memo missing' };
  }

  const expected = hash(Buffer.from(`AI-BORA:${serviceId}`)).toString('base64');
  if (memoValue !== expected) {
    return { valid: false, reason: `Memo mismatch for service ${serviceId}` };
  }

  const ref = getAdminDb().collection('used_memos').doc(memoDocId(memoValue));

  // Atomic claim: create() fails if the document already exists, so two
  // concurrent requests with the same memo can never both be accepted.
  try {
    await ref.create({ memoHash: memoValue, serviceId, usedAt: new Date().toISOString(), firstTxHash: '' });
    return { valid: true };
  } catch (error) {
    if (!isAlreadyExists(error)) throw error;
    const usedAt = (await ref.get()).data()?.usedAt;
    return { valid: false, reason: `Memo already used at ${usedAt}` };
  }
}

export async function recordMemoTransaction(memoValue: string, txHash: string): Promise<void> {
  await getAdminDb()
    .collection('used_memos')
    .doc(memoDocId(memoValue))
    .update({ firstTxHash: txHash })
    .catch(() => {});
}
