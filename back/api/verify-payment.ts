import type { VercelRequest, VercelResponse } from '@vercel/node';
import * as StellarSdk from '@stellar/stellar-sdk';
import { verifyPaymentMemo, recordMemoTransaction } from './_lib/memoVerification.js';
import { applyCors, checkRateLimit } from './_lib/security.js';

const HORIZON_URL = 'https://horizon-testnet.stellar.org';
const RATE_LIMIT = { name: 'verify-payment', limit: 30, windowMs: 60_000 } as const;
const VENDOR_PUBLIC = process.env.VENDOR_PUBLIC;
const USDC_ISSUER = process.env.USDC_ISSUER || 'GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5';

// Service price table (server-side — not supplied by client).
// Amount in XLM (native). Add USDC services with asset: 'USDC' as needed.
const SERVICE_PRICES: Record<string, { amount: number; asset: 'XLM' | 'USDC' }> = {
  'marketing-plan': { amount: 0.05, asset: 'XLM' },
  'sales-script':   { amount: 0.03, asset: 'XLM' },
  'contract-draft': { amount: 0.10, asset: 'XLM' },
};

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

  // VENDOR_PUBLIC is required: without it we cannot verify the destination.
  if (!VENDOR_PUBLIC) {
    return res.status(503).json({ error: 'VENDOR_PUBLIC not configured on server' });
  }

  const { serviceId, txHash, memoValue, memoType } = req.body;

  if (!serviceId || !txHash) {
    return res.status(400).json({ error: 'serviceId and txHash required' });
  }
  if (typeof txHash !== 'string' || !/^[0-9a-f]{64}$/i.test(txHash)) {
    return res.status(400).json({ error: 'txHash must be a 64-hex transaction hash' });
  }

  // Look up expected amount and asset from server-side table.
  const serviceSpec = SERVICE_PRICES[serviceId];
  if (!serviceSpec) {
    return res.status(400).json({ error: `Unknown serviceId: ${serviceId}`, known: Object.keys(SERVICE_PRICES) });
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

  const toVendor = paymentOps.find((op: any) => op.to === VENDOR_PUBLIC);
  if (!toVendor) {
    return res.status(403).json({
      success: false,
      error: 'No payment to vendor found in transaction',
    });
  }

  // Asset and amount checks use server-side values (not client-supplied).
  const { amount: required, asset: expectedAsset } = serviceSpec;

  const assetOk = expectedAsset === 'XLM'
    ? toVendor.asset_type === 'native'
    : toVendor.asset_code === expectedAsset && toVendor.asset_issuer === USDC_ISSUER;

  if (!assetOk) {
    return res.status(403).json({
      success: false,
      error: `Expected asset ${expectedAsset}, got ${toVendor.asset_code ?? 'native'}`,
    });
  }

  const paidAmount = parseFloat(toVendor.amount ?? '0');
  if (paidAmount < required) {
    return res.status(403).json({
      success: false,
      error: `Insufficient payment: expected ${required}, got ${paidAmount}`,
    });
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
