/**
 * API Endpoint: Sign and Submit Transaction
 *
 * SECURITY (Phase 1 fix):
 * - Blind signing of arbitrary client XDR has been REMOVED. This endpoint no
 *   longer accepts `xdr` from the client. Building transactions from arbitrary
 *   client input let anyone drain the server wallet on Mainnet.
 * - Requests MUST provide the shared secret in the `x-api-key` header, matched
 *   against `INTERNAL_API_KEY`. If that variable is not configured, this
 *   endpoint refuses to run (safe-by-default).
 * - CORS is restricted to known origins (no more `*`).
 * - This remains a FALLBACK only for the testnet. For production, prefer
 *   user-managed wallets (Freighter, Albedo) or server-side trusted flows.
 */

import type { VercelRequest, VercelResponse } from '@vercel/node';
import * as StellarSdk from '@stellar/stellar-sdk';
import { applyCors, requireInternalApiKey, requireJsonBody } from '../api/_lib/security.js';
import { storeProposalOperation, writableProposalRegistry } from '../api/_lib/proposalContract.js';
import { isTestnet, NETWORK, NETWORK_PASSPHRASE, SOROBAN_RPC_URL, explorerTxUrl } from '../api/_lib/stellarNetwork.js';

// Server's signing key (from environment - NEVER hardcode!)
const SERVER_SECRET = process.env.VENDOR_SECRET || process.env.STELLAR_ADMIN_SECRET;
const SERVER_PUBLIC = process.env.VENDOR_PUBLIC || process.env.STELLAR_ADMIN_PUBLIC;

interface SignRequest {
  proposalId?: string;
  pdfHash?: string;
  amount?: number;
  operation?: 'store_proposal';
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  applyCors(req, res);
  if (req.method === 'OPTIONS') return res.status(200).end();
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
  if (!requireInternalApiKey(req, res) || !requireJsonBody(req, res)) return;

  // Security check: Ensure secret key is available
  if (!SERVER_SECRET || !SERVER_SECRET.startsWith('S')) {
    console.error('[SignAndSubmit] CRITICAL: SERVER_SECRET not configured or invalid');
    return res.status(500).json({
      error: 'Server configuration error',
      message: 'Signing key not available. Please use Freighter wallet for client-side signing.',
    });
  }

  const body: SignRequest = req.body;

  try {
    console.log('[SignAndSubmit] Starting...');
    console.log('[SignAndSubmit] Operation:', body.operation || 'store_proposal');
    console.log('[SignAndSubmit] Proposal ID:', body.proposalId);

    // Initialize Soroban server
    const server = new StellarSdk.rpc.Server(SOROBAN_RPC_URL);
    const keypair = StellarSdk.Keypair.fromSecret(SERVER_SECRET);
    const publicKey = keypair.publicKey();

    // Load account
    let account: StellarSdk.Account;
    try {
      account = await server.getAccount(publicKey);
      console.log('[SignAndSubmit] Account loaded, sequence:', account.sequenceNumber());
    } catch (e: any) {
      console.error('[SignAndSubmit] Account load failed:', e.message);
      return res.status(500).json({
        error: 'Account not found',
        message: isTestnet
          ? `Server account not funded on Stellar ${NETWORK}. Fund it via Friendbot.`
          : `Server account not funded on Stellar ${NETWORK}.`,
        publicKey,
      });
    }

    // SECURITY: Transactions are ALWAYS built server-side from validated
    // parameters. Arbitrary client XDR is never accepted or signed.
    const operation = body.operation || 'store_proposal';

    if (operation !== 'store_proposal') {
      return res.status(400).json({
        error: 'Unknown operation',
        supported: ['store_proposal'],
      });
    }

    if (typeof body.proposalId !== 'string' || !body.proposalId || typeof body.pdfHash !== 'string' || typeof body.amount !== 'number') {
      return res.status(400).json({
        error: 'Missing parameters for store_proposal',
        required: ['proposalId', 'pdfHash', 'amount'],
      });
    }

    const baseUnits = Math.round(body.amount * 10_000_000);
    if (!Number.isSafeInteger(baseUnits) || baseUnits <= 0) {
      return res.status(400).json({ error: 'Invalid amount' });
    }

    const pdfHash = body.pdfHash.trim().toLowerCase().replace(/^0x/, '');
    if (!/^[a-f0-9]{64}$/.test(pdfHash)) {
      return res.status(400).json({ error: 'Invalid pdfHash (expect SHA-256 hex)' });
    }

    const contractId = writableProposalRegistry();
    if (!contractId) {
      return res.status(503).json({ error: 'Configure the redeployed ProposalRegistry to anchor proposals' });
    }
    const operationCall = storeProposalOperation(contractId, publicKey, body.proposalId, pdfHash, body.amount);

    const tx = new StellarSdk.TransactionBuilder(account, {
      fee: '100000',
      networkPassphrase: NETWORK_PASSPHRASE,
    })
      .addOperation(operationCall)
      .setTimeout(60)
      .build();

    // Simulate transaction first
    const simulated = await server.simulateTransaction(tx);
    if ('error' in simulated) {
      console.error('[SignAndSubmit] Simulation failed:', simulated.error);
      return res.status(400).json({
        error: 'Transaction simulation failed',
        details: simulated.error,
      });
    }

    // Prepare transaction
    const prepared = await server.prepareTransaction(tx);

    // Sign transaction
    prepared.sign(keypair);

    // Submit transaction
    const sendResult = await server.sendTransaction(prepared);

    if (sendResult.status === 'ERROR') {
      console.error('[SignAndSubmit] Submission error:', sendResult.errorResult);
      return res.status(500).json({
        error: 'Transaction submission failed',
        details: sendResult.errorResult,
      });
    }

    const txHash = sendResult.hash;
    console.log('[SignAndSubmit] Transaction submitted:', txHash);

    // Wait for confirmation
    let finalResult = await server.getTransaction(txHash);
    let attempts = 0;
    while (finalResult.status === 'NOT_FOUND' && attempts < 30) {
      await new Promise(r => setTimeout(r, 2000));
      finalResult = await server.getTransaction(txHash);
      attempts++;
      console.log(`[SignAndSubmit] Confirmation attempt ${attempts}, status: ${finalResult.status}`);
    }

    if (finalResult.status !== 'SUCCESS') {
      console.error('[SignAndSubmit] Transaction not successful:', finalResult.status);
      return res.status(500).json({
        error: 'Transaction failed',
        status: finalResult.status,
        txHash,
      });
    }

    console.log('[SignAndSubmit] ✅ Transaction confirmed!');

    // Return success
    res.status(200).json({
      success: true,
      txHash,
      explorerUrl: explorerTxUrl(txHash),
      status: finalResult.status,
      signer: publicKey.slice(0, 10) + '...',
      method: 'server-side',
    });
  } catch (error: any) {
    console.error('[SignAndSubmit] Unexpected error:', error);

    // Sanitize error message for client
    const safeMessage = error.message?.includes('secret')
      ? 'Internal server error'
      : error.message;

    res.status(500).json({
      error: 'Transaction processing failed',
      message: safeMessage,
    });
  }
}
