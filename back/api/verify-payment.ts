import type { VercelRequest, VercelResponse } from '@vercel/node';
import * as StellarSdk from '@stellar/stellar-sdk';
import { verifyPaymentMemo, recordMemoTransaction } from './_lib/memoVerification.js';
import { applyCors, checkRateLimit } from './_lib/security.js';

const HORIZON_URL = 'https://horizon-testnet.stellar.org';
const RATE_LIMIT = { name: 'verify-payment', limit: 30, windowMs: 60_000 } as const;
const VENDOR_PUBLIC = process.env.VENDOR_PUBLIC;
const USDC_ISSUER = process.env.USDC_ISSUER || 'GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5';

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

  // expectedAmount: decimal USDC or XLM (e.g. 0.05), expectedAsset: 'USDC' | 'XLM'
  const { serviceId, txHash, memoValue, memoType, expectedAmount, expectedAsset } = req.body;

  if (!serviceId || !txHash) {
    return res.status(400).json({ error: 'serviceId and txHash required' });
  }
  if (typeof txHash !== 'string' || !/^[0-9a-f]{64}$/i.test(txHash)) {
    return res.status(400).json({ error: 'txHash must be a 64-hex transaction hash' });
  }

  // Verify the transaction actually exists on Horizon (prevents fake txHash claims)
  const server = new StellarSdk.Horizon.Server(HORIZON_URL);
  let horizonTx: any;
  try {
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

  // Verify destination, asset, and amount by inspecting the payment operations.
  let opsPage: any;
  try {
    opsPage = await server.operations().forTransaction(txHash).call();
  } catch {
    return res.status(502).json({ success: false, error: 'Failed to load transaction operations from Horizon' });
  }

  const paymentOps: any[] = (opsPage.records ?? []).filter((op: any) => op.type === 'payment');

  // Destination check: at least one payment must go to the vendor account.
  if (VENDOR_PUBLIC) {
    const toVendor = paymentOps.find((op: any) => op.to === VENDOR_PUBLIC);
    if (!toVendor) {
      return res.status(403).json({
        success: false,
        error: 'No payment to vendor found in transaction',
        expected: VENDOR_PUBLIC,
      });
    }

    // Asset check: validate asset code and issuer.
    if (expectedAsset) {
      const assetCode = expectedAsset.toUpperCase();
      const assetOk = assetCode === 'XLM'
        ? toVendor.asset_type === 'native'
        : toVendor.asset_code === assetCode && toVendor.asset_issuer === USDC_ISSUER;

      if (!assetOk) {
        return res.status(403).json({
          success: false,
          error: `Expected asset ${assetCode}, got ${toVendor.asset_code ?? 'native'}`,
        });
      }
    }

    // Amount check: ensure paid amount is at least the expected amount.
    if (expectedAmount !== undefined && expectedAmount !== null) {
      const paidAmount = parseFloat(toVendor.amount ?? '0');
      const required = parseFloat(String(expectedAmount));
      if (!isNaN(required) && paidAmount < required) {
        return res.status(403).json({
          success: false,
          error: `Insufficient payment: expected ${required}, got ${paidAmount}`,
        });
      }
    }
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
