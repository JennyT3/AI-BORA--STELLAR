import { getFirestore } from 'firebase-admin/firestore';
import { hash } from '@stellar/stellar-sdk';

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

  const db = getFirestore();
  const id = Buffer.from(memoValue, 'base64').toString('hex').slice(0, 32);
  const ref = db.collection('used_memos').doc(id);

  const snap = await ref.get();
  if (snap.exists) {
    const usedAt = snap.data()?.usedAt;
    return { valid: false, reason: `Memo already used at ${usedAt}` };
  }

  await ref.set({ memoHash: memoValue, serviceId, usedAt: new Date().toISOString(), firstTxHash: '' });
  return { valid: true };
}

export async function recordMemoTransaction(memoValue: string, txHash: string): Promise<void> {
  const db = getFirestore();
  const id = Buffer.from(memoValue, 'base64').toString('hex').slice(0, 32);
  await db.collection('used_memos').doc(id).update({ firstTxHash: txHash }).catch(() => {});
}
