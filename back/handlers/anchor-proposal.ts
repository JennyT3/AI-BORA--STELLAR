/**
 * API Endpoint: Anchor a proposal PDF hash on-chain (ProposalRegistry).
 *
 * (Bloque 3 fix)
 *
 * BEFORE: Quote.tsx logged "Blockchain anchoring delegated to server-side API"
 * but nothing ever called the hardened sign-and-submit endpoint — proposals
 * were never anchored and /verify/:hash was decorative.
 *
 * NOW:
 *  - Called from Quote.tsx right after createProposal().
 *  - Server-side trust: the endpoint loads the proposal from Firestore and
 *    verifies that the pdfHash sent by the client matches the stored one.
 *    A mismatch is a tamper signal -> 403. Unknown proposal -> 404.
 *  - Amount is read from Firestore, never from the body.
 *  - Only the admin account (VENDOR_SECRET) signs; the browser never sees
 *    a secret.
 *  - Waits for Soroban confirmation (best-effort, bounded) so the caller can
 *    store the txHash. Firestore write-back is done by the CLIENT after this
 *    endpoint returns (client has session; the endpoint stays stateless).
 */

import type { VercelRequest, VercelResponse } from '@vercel/node';
import { getFirebaseAdminDb } from '../api/_lib/firebaseAdmin.js';
import { resolveProposalRegistry, storeProposalOperationForRegistry } from '../api/_lib/proposalContract.js';
import { applyCors, verifyFirebaseIdToken, requireInternalApiKey, PRIVILEGED_ROLES, checkSharedRateLimit, requireJsonBody } from '../api/_lib/security.js';
import { isTestnet, NETWORK, NETWORK_PASSPHRASE, SOROBAN_RPC_URL, explorerTxUrl, validateStellarNetworkConfig } from '../api/_lib/stellarNetwork.js';

const SERVER_SECRET = process.env.VENDOR_SECRET || process.env.STELLAR_ADMIN_SECRET;

const RATE_LIMIT = { name: 'anchor-proposal', limit: 20, windowMs: 60_000 } as const;

export default async function handler(req: VercelRequest, res: VercelResponse) {
  applyCors(req, res);
  if (req.method === 'OPTIONS') return res.status(200).end();
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const StellarSdk = await import('@stellar/stellar-sdk');

  if (!requireJsonBody(req, res)) return;

  let registry;
  try {
    registry = resolveProposalRegistry(process.env);
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Invalid Stellar network configuration';
    console.error('[AnchorProposal] Invalid Stellar network configuration:', message);
    return res.status(503).json({ success: false, error: 'Server configuration error', message });
  }
  if (!registry) {
    console.error('[AnchorProposal] ProposalRegistry unavailable for this network configuration');
    return res.status(503).json({
      success: false,
      code: 'proposal_registry_unavailable',
      error: 'ProposalRegistry is not configured for this network',
      message: 'Configure PROPOSAL_REGISTRY_CONTRACT with a deployed current-ABI ProposalRegistry. The legacy testnet fallback is disabled on mainnet.',
    });
  }
  try {
    validateStellarNetworkConfig(process.env);
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Invalid Stellar network configuration';
    console.error('[AnchorProposal] Invalid Stellar network configuration:', message);
    return res.status(503).json({ success: false, error: 'Server configuration error', message });
  }
  if (!await checkSharedRateLimit(req, res, RATE_LIMIT)) return;

  // H8 fix: anchoring writes permanent on-chain data and burns the server
  // account's XLM. Require a privileged role (admin/salesRep, server-assigned
  // claim) or the internal API key for server-to-server callers.
  const session = await verifyFirebaseIdToken(req);
  const privileged = session && PRIVILEGED_ROLES.includes(session.role as never);
  if (!privileged && !requireInternalApiKey(req, res)) return;

  const contractId = registry.contractId;
  if (registry.kind === 'legacy') {
    console.warn(
      '[AnchorProposal] Using legacy testnet ProposalRegistry ' + contractId +
      ' (' + (registry.configured ? 'configured legacy ID' : 'PROPOSAL_REGISTRY_CONTRACT unset') +
      '); legacy compatibility has no admin auth and stores an opaque hashed client reference. ' +
      'Deploy and configure the current-ABI ProposalRegistry for admin-gated writes.',
    );
  }
  if (!SERVER_SECRET || !SERVER_SECRET.startsWith('S')) {
    console.error('[AnchorProposal] CRITICAL: server signing key not configured');
    return res.status(500).json({
      error: 'Server configuration error',
      message: 'Signing key not available for on-chain anchoring.',
    });
  }

  const { proposalId, pdfHash } = req.body || {};

  if (!proposalId || typeof proposalId !== 'string') {
    return res.status(400).json({ error: 'proposalId is required' });
  }
  if (!pdfHash || typeof pdfHash !== 'string') {
    return res.status(400).json({ error: 'pdfHash is required' });
  }

  // -----------------------------------------------------------------
  // SERVER-SIDE VERIFICATION: hash and amount come from Firestore.
  // -----------------------------------------------------------------
  const providedHash = pdfHash.toLowerCase().replace(/^0x/, '');
  if (!/^[0-9a-f]{64}$/.test(providedHash)) {
    return res.status(400).json({ error: 'pdfHash must be a 64-hex SHA-256' });
  }

  try {
    const snap = await getFirebaseAdminDb().collection('proposals').doc(proposalId).get();
    if (!snap.exists) {
      return res.status(404).json({ success: false, error: 'Proposal not found' });
    }
    const proposal = snap.data() || {};
    const storedHash = typeof proposal.pdfHash === 'string' ? proposal.pdfHash.toLowerCase() : '';
    if (storedHash !== providedHash) {
      return res.status(403).json({
        success: false,
        error: 'pdfHash mismatch',
        message: 'The hash provided does not match the proposal stored in Firestore.',
      });
    }
    const amount = Number(proposal.amount);
    const baseUnits = Math.round(amount * 10_000_000);
    if (!Number.isSafeInteger(baseUnits) || baseUnits <= 0) {
      return res.status(422).json({ success: false, error: 'Proposal has no valid amount' });
    }

    const server = new StellarSdk.rpc.Server(SOROBAN_RPC_URL);
    const keypair = StellarSdk.Keypair.fromSecret(SERVER_SECRET);
    const adminAddress = keypair.publicKey();

    let account: Awaited<ReturnType<typeof server.getAccount>>;
    try {
      account = await server.getAccount(adminAddress);
    } catch {
      return res.status(502).json({
        success: false,
        error: isTestnet
          ? 'Server account not found on testnet. Fund it via friendbot.'
          : `Server account not found on Stellar ${NETWORK}.`,
        publicKey: adminAddress,
      });
    }

    const operationCall = await storeProposalOperationForRegistry(registry, adminAddress, proposalId, providedHash, amount);

    const tx = new StellarSdk.TransactionBuilder(account, {
      fee: '100000',
      networkPassphrase: NETWORK_PASSPHRASE,
    })
      .addOperation(operationCall)
      .setTimeout(60)
      .build();

    // Simulate first to fail fast on contract-level errors.
    const simulated = await server.simulateTransaction(tx);
    if ('error' in simulated && simulated.error) {
      return res.status(400).json({
        error: 'Transaction simulation failed',
        details: simulated.error,
      });
    }

    const prepared = await server.prepareTransaction(tx);
    prepared.sign(keypair);

    const sendResult = await server.sendTransaction(prepared);
    if (sendResult.status === 'ERROR') {
      console.error('[AnchorProposal] Submission error:', sendResult.errorResult);
      return res.status(502).json({
        error: 'Transaction submission failed',
        details: sendResult.errorResult,
      });
    }

    const txHash = sendResult.hash;

    // Bounded wait for confirmation (~40s max) so the caller can persist
    // anchorTxHash. On timeout we still return the txHash for later lookup.
    let finalStatus: string = 'NOT_FOUND';
    for (let attempts = 0; attempts < 20; attempts++) {
      await sleep(2000);
      const result = await server.getTransaction(txHash);
      if (result.status !== 'NOT_FOUND') {
        finalStatus = result.status;
        break;
      }
      finalStatus = result.status;
    }

    return res.status(200).json({
      success: finalStatus === 'SUCCESS',
      txHash,
      explorerUrl: explorerTxUrl(txHash),
      status: finalStatus,
      contractId,
      registryKind: registry.kind,
      message:
        finalStatus === 'SUCCESS'
          ? 'Proposal anchored on-chain.'
          : 'Transaction submitted; confirmation still pending. Retry getTransaction later.',
    });
  } catch (error: any) {
    console.error('[AnchorProposal] Unexpected error:', error);
    const safeMessage = error?.message?.includes('secret')
      ? 'Internal server error'
      : error?.message || 'Transaction processing failed';
    return res.status(500).json({ success: false, error: safeMessage });
  }
}

// -----------------------------------------------------------------
// Helpers
// -----------------------------------------------------------------

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
