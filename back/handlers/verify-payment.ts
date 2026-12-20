import type { VercelRequest, VercelResponse } from '@vercel/node';
import { getFirebaseAdminDb } from '../api/_lib/firebaseAdmin.js';
import { memoDocumentId, paymentMemo } from '../api/_lib/memoVerification.js';
import { applyCors, checkRateLimit, checkSharedRateLimit, requireJsonBody } from '../api/_lib/security.js';
import { HORIZON_URL, NETWORK, NETWORK_PASSPHRASE } from '../api/_lib/stellarNetwork.js';

const RATE_LIMIT = { name: 'verify-payment', limit: 30, windowMs: 60_000 } as const;
const PRICES = new Map([
  ['marketing-plan', '0.0500000'],
  ['sales-script', '0.0300000'],
  ['contract-draft', '0.1000000'],
]);
const ORDER_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

export default async function handler(req: VercelRequest, res: VercelResponse) {
  applyCors(req, res);
  if (req.method === 'OPTIONS') return res.status(200).end();
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
  if (!checkRateLimit(req, res, RATE_LIMIT) || !requireJsonBody(req, res)) return;

  const { serviceId, orderId, txHash } = req.body;
  const price = typeof serviceId === 'string' ? PRICES.get(serviceId) : undefined;
  if (!price || typeof orderId !== 'string' || !ORDER_ID_PATTERN.test(orderId) ||
      typeof txHash !== 'string' || !/^[0-9a-f]{64}$/.test(txHash)) {
    return res.status(400).json({ error: 'A valid serviceId, orderId and txHash are required' });
  }

  const vendor = process.env.VENDOR_PUBLIC;
  if (!vendor || !/^G[A-Z2-7]{55}$/.test(vendor)) {
    return res.status(503).json({ error: 'Server configuration error' });
  }

  try {
    // Load stellar-sdk dynamically to avoid CJS→ESM conflicts with its dependencies.
    const { Horizon, NotFoundError, Transaction, TransactionBuilder } = await import('@stellar/stellar-sdk');
    const db = getFirebaseAdminDb();
    if (!await checkSharedRateLimit(req, res, RATE_LIMIT)) return;
    const horizon = new Horizon.Server(HORIZON_URL);
    const record = await horizon.transactions().transaction(txHash).call();
    const tx = TransactionBuilder.fromXDR(record.envelope_xdr, NETWORK_PASSPHRASE);
    const expectedMemo = paymentMemo(`AI-BORA:${serviceId}:${orderId}`);

    if (!record.successful || !(tx instanceof Transaction) || tx.operations.length !== 1 ||
        tx.memo.type !== 'hash' || !Buffer.from(tx.memo.value as Uint8Array).equals(expectedMemo)) {
      return res.status(422).json({ error: 'Transaction does not match the order' });
    }

    const operation = tx.operations[0];
    if (operation.type !== 'payment' || !operation.asset.isNative() ||
        operation.destination !== vendor || operation.amount !== price) {
      return res.status(422).json({ error: 'Transaction does not match the service payment' });
    }

    await db.collection('used_memos').doc(memoDocumentId(expectedMemo)).create({
      serviceId,
      orderId,
      txHash,
      usedAt: new Date(),
    });

    return res.status(200).json({ success: true, serviceId, orderId, txHash });
  } catch (error) {
    const { NotFoundError } = await import('@stellar/stellar-sdk').catch(() => ({ NotFoundError: null }));
    const failure = error as { code?: unknown };
    if (failure.code === 6 || failure.code === 'already-exists') {
      return res.status(409).json({ success: false, error: 'Payment already verified' });
    }
    if (NotFoundError && error instanceof NotFoundError) {
      return res.status(404).json({ success: false, error: `Transaction not found on Stellar ${NETWORK}` });
    }
    console.error('[VerifyPayment] Could not verify payment:', error);
    return res.status(503).json({ success: false, error: 'Payment verification unavailable' });
  }
}
