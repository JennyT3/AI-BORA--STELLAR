import { getFirestore } from 'firebase-admin/firestore';

const db = getFirestore();
const LOCK_TTL_MS = 10 * 60 * 1000; // stale locks expire after 10 min, allowing retry

/**
 * Atomically acquires a per-wallet fund lock.
 * Returns false if the wallet is already funded (permanent) or a recent attempt is in progress (TTL).
 * Stale locks are overwritten so a crashed attempt can be retried after LOCK_TTL_MS.
 */
export async function acquirePollarFundLock(walletAddress: string, source: string): Promise<boolean> {
  const lockRef = db.collection('pollar_fund_locks').doc(walletAddress);
  return db.runTransaction(async (txn) => {
    const lock = await txn.get(lockRef);
    if (lock.exists) {
      const data = lock.data() ?? {};
      if (data.funded === true) return false; // permanent — money already moved
      const startedAt = data.startedAt ? new Date(data.startedAt).getTime() : 0;
      if (Date.now() - startedAt < LOCK_TTL_MS) return false; // active attempt
      // stale lock — overwrite
    }
    txn.set(lockRef, { startedAt: new Date().toISOString(), source });
    return true;
  });
}

/**
 * Marks the lock as permanently funded immediately after fundPollarWallet() succeeds.
 * Prevents any retry from double-funding even if the invoice flag write fails later.
 */
export async function markPollarFundComplete(walletAddress: string): Promise<void> {
  await db.collection('pollar_fund_locks').doc(walletAddress)
    .update({ funded: true })
    .catch(() => {});
}

/** Releases the lock. Call only on fundPollarWallet() failure (before money moves). */
export async function releasePollarFundLock(walletAddress: string): Promise<void> {
  await db.collection('pollar_fund_locks').doc(walletAddress).delete().catch(() => {});
}
