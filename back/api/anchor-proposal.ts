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
import * as StellarSdk from '@stellar/stellar-sdk';
import { initializeApp, cert, getApps } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import { applyCors, verifyFirebaseIdToken, requireInternalApiKey, PRIVILEGED_ROLES, checkRateLimit } from './_lib/security.js';
import { hashEmailForChain } from './_lib/privacy.js';

const NETWORK_PASSPHRASE = 'Test SDF Network ; September 2015';
const RPC_URL = 'https://soroban-testnet.stellar.org';
const CONTRACT_ID = process.env.PROPOSAL_REGISTRY_CONTRACT || 'CBUTZRV7YSJAYQTVSP3NSEDW3URRVCH3WDJQOXYASYQRNZFSLSIGROU5';
const SERVER_SECRET = process.env.VENDOR_SECRET || process.env.STELLAR_ADMIN_SECRET;

const RATE_LIMIT = { name: 'anchor-proposal', limit: 20, windowMs: 60_000 } as const;

if (!getApps().length) {
  initializeApp({
    credential: cert({
      projectId: process.env.FIREBASE_PROJECT_ID,
      clientEmail: process.env.FIREBASE_CLIENT_EMAIL,
      privateKey: process.env.FIREBASE_PRIVATE_KEY?.replace(/\\n/g, '\n'),
    }),
  });
}

const db = getFirestore();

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

  // H8 fix: anchoring writes permanent on-chain data and burns the server
  // account's XLM. Require a privileged role (admin/salesRep, server-assigned
  // claim) or the internal API key for server-to-server callers.
  const session = await verifyFirebaseIdToken(req);
  const privileged = session && PRIVILEGED_ROLES.includes(session.role as never);
  if (!privileged && !requireInternalApiKey(req, res)) return;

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
  const snap = await db.collection('proposals').doc(proposalId).get();
  if (!snap.exists) {
    return res.status(404).json({ success: false, error: 'Proposal not found' });
  }
  const proposal = snap.data() || {};

  const storedHash = typeof proposal.pdfHash === 'string' ? proposal.pdfHash.toLowerCase() : '';
  const providedHash = pdfHash.toLowerCase().replace(/^0x/, '');
  if (!/^[0-9a-f]{64}$/.test(providedHash)) {
    return res.status(400).json({ error: 'pdfHash must be a 64-hex SHA-256' });
  }
  if (storedHash !== providedHash) {
    return res.status(403).json({
      success: false,
      error: 'pdfHash mismatch',
      message: 'The hash provided does not match the proposal stored in Firestore.',
    });
  }

  const amount = Number(proposal.amount) || 0;
  if (amount <= 0) {
    return res.status(422).json({ success: false, error: 'Proposal has no valid amount' });
  }
  // Never write the plaintext email to the public ledger (see _lib/privacy.ts).
  const clientRef = hashEmailForChain(typeof proposal.email === 'string' ? proposal.email : 'unknown');

  try {
    const server = new StellarSdk.SorobanRpc.Server(RPC_URL);
    const keypair = StellarSdk.Keypair.fromSecret(SERVER_SECRET);
    const adminAddress = keypair.publicKey();

    let account: StellarSdk.Account;
    try {
      account = await server.getAccount(adminAddress);
    } catch {
      return res.status(502).json({
        success: false,
        error: 'Server account not found on testnet. Fund it via friendbot.',
        publicKey: adminAddress,
      });
    }

    const hashBytes = hexToBytes(providedHash);
    if (hashBytes.length !== 32) {
      return res.status(400).json({ error: 'pdfHash must be 32 bytes' });
    }

    const contract = new StellarSdk.Contract(CONTRACT_ID);
    const operationCall = contract.call(
      'store_proposal',
      StellarSdk.nativeToScVal(proposalId, { type: 'string' }),
      StellarSdk.nativeToScVal(clientRef, { type: 'string' }),
      StellarSdk.nativeToScVal(hashBytes, { type: 'bytes' }),
      StellarSdk.nativeToScVal(BigInt(Math.round(amount * 1e7)), { type: 'i128' }),
    );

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
      explorerUrl: `https://stellar.expert/explorer/testnet/tx/${txHash}`,
      status: finalStatus,
      contractId: CONTRACT_ID,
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

function hexToBytes(hex: string): Uint8Array {
  const clean = hex.startsWith('0x') ? hex.slice(2) : hex;
  const bytes = new Uint8Array(clean.length / 2);
  for (let i = 0; i < clean.length; i += 2) {
    bytes[i / 2] = parseInt(clean.substring(i, i + 2), 16);
  }
  return bytes;
}
