import { getFirestore } from 'firebase-admin/firestore';

const db = getFirestore();

/** Atomically creates a per-wallet fund lock. Returns true if lock was acquired, false if already locked/funded. */
export async function acquirePollarFundLock(walletAddress: string, source: string): Promise<boolean> {
  const lockRef = db.collection('pollar_fund_locks').doc(walletAddress);
  return db.runTransaction(async (txn) => {
    const lock = await txn.get(lockRef);
    if (lock.exists) return false;
    txn.set(lockRef, { startedAt: new Date().toISOString(), source });
    return true;
  });
}

/** Releases the per-wallet fund lock (call on failure to allow retry). */
export async function releasePollarFundLock(walletAddress: string): Promise<void> {
  await db.collection('pollar_fund_locks').doc(walletAddress).delete().catch(() => {});
}
