import { getFirestore, collection, doc, getDoc, setDoc, Timestamp } from 'firebase-admin/firestore';
import { hash } from '@stellar/stellar-sdk';

/**
 * Verify that a payment memo is valid and has not been replayed.
 *
 * For x402/MPP flows: each payment includes a hash memo derived from the service ID.
 * This function:
 * 1. Validates the memo matches the expected format (hash type, correct value)
 * 2. Checks if this memo has been seen before (replay detection)
 * 3. Records the memo in Firestore to prevent replay
 *
 * Returns true if valid and new; false if missing, malformed, or replayed.
 */

export async function verifyPaymentMemo(
  serviceId: string,
  memoValue?: string,
  memoType?: string
): Promise<{ valid: boolean; reason?: string }> {
  // Validate memo is present and is hash type (not text)
  if (!memoValue || !memoType) {
    return { valid: false, reason: 'Memo missing from transaction' };
  }

  if (memoType !== 'hash') {
    return { valid: false, reason: `Memo must be hash type, got: ${memoType}` };
  }

  // Compute expected memo hash
  const expectedMemoHash = hash(Buffer.from(`AI-BORA:${serviceId}`)).toString('base64');

  // Verify memo matches expected value
  if (memoValue !== expectedMemoHash) {
    return { valid: false, reason: `Memo mismatch for service ${serviceId}` };
  }

  // Check Firestore for replay (memo already used)
  const db = getFirestore();
  const usedMemosRef = collection(db, 'used_memos');
  const memoDocId = Buffer.from(memoValue, 'base64').toString('hex').slice(0, 32);

  try {
    const docSnap = await getDoc(doc(usedMemosRef, memoDocId));

    if (docSnap.exists()) {
      return {
        valid: false,
        reason: `Memo already used at ${docSnap.data().usedAt.toDate().toISOString()}`,
      };
    }

    // Record this memo as used (first time seeing it)
    await setDoc(doc(usedMemosRef, memoDocId), {
      memoHash: memoValue,
      serviceId,
      usedAt: Timestamp.now(),
      firstTxHash: '', // Will be updated when tx is confirmed
    });

    return { valid: true };
  } catch (error: any) {
    console.error('[MemoVerification] Firestore error:', error);
    return { valid: false, reason: 'Memo verification service unavailable' };
  }
}

/**
 * Update the used_memo record with the confirmed transaction hash after payment succeeds.
 */
export async function recordMemoTransaction(memoValue: string, txHash: string): Promise<void> {
  const db = getFirestore();
  const memoDocId = Buffer.from(memoValue, 'base64').toString('hex').slice(0, 32);

  try {
    await db.collection('used_memos').doc(memoDocId).update({
      firstTxHash: txHash,
    });
  } catch (error) {
    console.error('[MemoVerification] Failed to record tx hash:', error);
  }
}
