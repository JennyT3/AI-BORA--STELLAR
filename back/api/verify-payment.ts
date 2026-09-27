import type { VercelRequest, VercelResponse } from '@vercel/node';
import { verifyPaymentMemo, recordMemoTransaction } from './_lib/memoVerification.js';
import { applyCors, checkRateLimit } from './_lib/security.js';

/**
 * Webhook to verify incoming Stellar payments and prevent replay attacks.
 *
 * Called when a payment is detected (from Horizon webhook or polling).
 * Validates:
 * 1. Memo is present and is hash type (not text)
 * 2. Memo matches the service ID
 * 3. Memo has never been used before (replay protection)
 *
 * Returns 200 + success if valid and new payment.
 * Returns 409 + error if replay detected.
 * Returns 400 + error if memo is missing/malformed.
 */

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

  // Verify memo is valid and has not been replayed
  const verification = await verifyPaymentMemo(serviceId, memoValue, memoType);

  if (!verification.valid) {
    const statusCode = verification.reason?.includes('already used') ? 409 : 400;
    return res.status(statusCode).json({
      success: false,
      error: verification.reason || 'Invalid payment memo',
    });
  }

  // Record this transaction hash with the memo (for audit)
  try {
    await recordMemoTransaction(memoValue, txHash);
  } catch (error) {
    console.error('[VerifyPayment] Failed to record transaction:', error);
  }

  // Payment is valid and new — proceed with service delivery
  return res.status(200).json({
    success: true,
    message: 'Payment verified and recorded',
    serviceId,
    txHash,
  });
}
