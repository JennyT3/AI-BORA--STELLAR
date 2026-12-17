import type { VercelRequest, VercelResponse } from '@vercel/node';
import * as StellarSdk from '@stellar/stellar-sdk';
import { verifyPaymentMemo, recordMemoTransaction } from './_lib/memoVerification.js';
import { applyCors, checkRateLimit } from './_lib/security.js';

const HORIZON_URL = 'https://horizon-testnet.stellar.org';
const RATE_LIMIT = { name: 'verify-payment', limit: 30, windowMs: 60_000 } as const;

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

  const { serviceId, txHash, memoValue, memoType } = req.body;

  if (!serviceId || !txHash) {
    return res.status(400).json({ error: 'serviceId and txHash required' });
  }
  if (typeof txHash !== 'string' || !/^[0-9a-f]{64}$/i.test(txHash)) {
    return res.status(400).json({ error: 'txHash must be a 64-hex transaction hash' });
  }

  // Verify the transaction actually exists on Horizon (prevents fake txHash claims)
  let horizonTx: any;
  try {
    const server = new StellarSdk.Horizon.Server(HORIZON_URL);
    horizonTx = await server.transactions().transaction(txHash).call();
  } catch {
    return res.status(404).json({
      success: false,
      error: 'Transaction not found on Horizon. Submit the transaction before calling verify.',
    });
  }

  if (!horizonTx.successful) {
    return res.status(422).json({ success: false, error: 'Transaction failed on-chain' });
  }

  // Validate memo matches the service (replay protection)
  const resolvedMemoValue = memoValue ?? horizonTx.memo;
  const resolvedMemoType = memoType ?? horizonTx.memo_type;

  const verification = await verifyPaymentMemo(serviceId, resolvedMemoValue, resolvedMemoType);

  if (!verification.valid) {
    const statusCode = verification.reason?.includes('already used') ? 409 : 400;
    return res.status(statusCode).json({
      success: false,
      error: verification.reason || 'Invalid payment memo',
    });
  }

  try {
    await recordMemoTransaction(resolvedMemoValue, txHash);
  } catch (error) {
    console.error('[VerifyPayment] Failed to record transaction:', error);
  }

  return res.status(200).json({
    success: true,
    message: 'Payment verified and recorded',
    serviceId,
    txHash,
  });
}
