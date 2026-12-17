import { createHash } from 'node:crypto';

export function paymentMemo(preimage: string): Buffer {
  return createHash('sha256').update(preimage).digest();
}

export function memoDocumentId(memo: Buffer): string {
  return memo.toString('hex');
}
