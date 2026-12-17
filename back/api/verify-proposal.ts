/**
 * API Endpoint: Public, read-only verification of a document hash.
 *
 * (Bloque 3 fix)
 *
 * BEFORE: /verify/:hash accepted ANY 64-hex string and fabricated
 * `anchorTxHash: 'demo-tx-...'` — verification was theater.
 *
 * NOW: queries the deployed ProposalRegistry contract... except the deployed
 * registry stores proposals keyed by ID, not by hash, so there is no
 * on-chain index to look up a hash directly. The honest, real verification
 * chain is therefore:
 *
 *   1. Look up the proposal(s) in Firestore whose pdfHash matches.
 *   2. For each match, read the on-chain record via
 *      ProposalRegistry.get_proposal(id) on Soroban RPC.
 *   3. Verify the on-chain pdf_hash matches too (double verification:
 *      Firestore AND chain). If the chain record exists and matches, the
 *      document is genuinely anchored: respond with the real stored txHash
 *      (from the proposal record) and contract data.
 *
 * No writes, no auth: verification must be publicly checkable.
 */

import type { VercelRequest, VercelResponse } from '@vercel/node';
import * as StellarSdk from '@stellar/stellar-sdk';
import { initializeApp, cert, getApps } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import { applyCors, checkRateLimit } from './_lib/security.js';

const NETWORK_PASSPHRASE = 'Test SDF Network ; September 2015';
const RPC_URL = 'https://soroban-testnet.stellar.org';
const CONTRACT_ID = process.env.PROPOSAL_REGISTRY_CONTRACT || 'CBUTZRV7YSJAYQTVSP3NSEDW3URRVCH3WDJQOXYASYQRNZFSLSIGROU5';

const RATE_LIMIT = { name: 'verify-proposal', limit: 30, windowMs: 60_000 } as const;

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

interface ChainProposal {
  client_email: string;
  pdf_hash: Uint8Array | { data?: number[] };
  amount: unknown;
  status: string;
  created_at: string | number;
}

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

/**
 * Converts the pdf_hash returned by scValToNative() to lowercase hex.
 * scValToNative() decodes ScBytes as a Uint8Array/Buffer; older shapes may
 * expose a data() accessor or a { data: number[] } object, so all are handled.
 */
export function scValBytesToHex(val: unknown): string | null {
  try {
    if (val instanceof Uint8Array) {
      return val.length ? bytesToHex(val) : null;
    }
    const maybe = val as { data?: unknown } | null | undefined;
    if (typeof maybe?.data === 'function') {
      const u8 = (maybe.data as () => Uint8Array)();
      if (u8 && u8.length) return bytesToHex(new Uint8Array(u8));
    }
    if (Array.isArray(maybe?.data) && maybe.data.length) {
      return bytesToHex(Uint8Array.from(maybe.data as number[]));
    }
  } catch {
    /* fallthrough */
  }
  return null;
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (req.method === 'OPTIONS') {
    applyCors(req, res);
    return res.status(200).end();
  }
  if (req.method !== 'GET' && req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  applyCors(req, res);
  if (!checkRateLimit(req, res, RATE_LIMIT)) return;

  const rawHash = (req.method === 'GET' ? req.query.hash : req.body?.hash) as string | undefined;
  if (!rawHash || typeof rawHash !== 'string') {
    return res.status(400).json({ error: 'hash is required' });
  }
  const hash = rawHash.toLowerCase().replace(/^0x/, '');
  if (!/^[0-9a-f]{64}$/.test(hash)) {
    return res.status(400).json({ error: 'hash must be a 64-hex SHA-256' });
  }

  try {
    // 1) Firestore lookup by pdfHash
    const snap = await db
      .collection('proposals')
      .where('pdfHash', '==', hash)
      .limit(5)
      .get();

    if (snap.empty) {
      return res.status(200).json({
        status: 'not_found',
        documentHash: hash,
        message: 'No proposal with this hash is registered.',
      });
    }

    // 2) On-chain read per candidate
    const server = new StellarSdk.SorobanRpc.Server(RPC_URL);
    const contract = new StellarSdk.Contract(CONTRACT_ID);
    let firstPending: Record<string, unknown> | null = null;

    for (const docSnap of snap.docs) {
      const proposalId = docSnap.id;
      const data = docSnap.data() as {
        anchorTxHash?: string;
        anchoredAt?: string;
        amount?: number;
        status?: string;
      };

      let chainProposal: ChainProposal | null = null;

      // On-chain read: build a sourceless read-only call and simulate it.
      try {
        const callTx = new StellarSdk.TransactionBuilder(
          new StellarSdk.Account(
            'GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF',
            '0'
          ),
          { fee: '0', networkPassphrase: NETWORK_PASSPHRASE }
        )
          .addOperation(contract.call('get_proposal', StellarSdk.nativeToScVal(proposalId, { type: 'string' })))
          .setTimeout(30)
          .build();

        const simulated = await server.simulateTransaction(callTx);
        // SDK 12 exposes results as an array of { retval } where retval is a
        // base64 XDR string (older shapes returned an ScVal directly).
        const results = (simulated as unknown as {
          results?: { retval?: unknown }[];
        }).results;
        const retvalRaw = results?.[0]?.retval;
        if (retvalRaw) {
          const scVal =
            typeof retvalRaw === 'string'
              ? StellarSdk.xdr.ScVal.fromXDR(retvalRaw, 'base64')
              : (retvalRaw as StellarSdk.xdr.ScVal);
          const parsed = StellarSdk.scValToNative(scVal) as ChainProposal;
          if (parsed && parsed.pdf_hash) chainProposal = parsed;
        }
      } catch {
        /* proposal not on chain — treated below */
      }

      const chainHash = chainProposal ? scValBytesToHex(chainProposal.pdf_hash) : null;
      const chainVerified = chainHash === hash;

      // Public endpoint: never return client PII (name, email) here.
      const body = {
        status: chainVerified ? 'verified' : 'pending',
        documentHash: hash,
        proposalId,
        // Real stored tx hash (empty string until anchoring succeeded)
        anchorTxHash: data.anchorTxHash || '',
        anchoredAt: data.anchoredAt || '',
        explorerUrl: data.anchorTxHash
          ? `https://stellar.expert/explorer/testnet/tx/${data.anchorTxHash}`
          : '',
        contractId: CONTRACT_ID,
        contractVerified: chainVerified,
        contractStatus: chainProposal?.status ?? null,
        message: chainVerified
          ? 'Hash matches both the registry record and the on-chain proposal.'
          : 'Hash registered in the platform but the on-chain anchor has not been confirmed yet.',
      };

      // Check every candidate: return the first one confirmed on-chain.
      if (chainVerified) return res.status(200).json(body);
      firstPending ??= body;
    }

    return res.status(200).json(firstPending ?? { status: 'not_found', documentHash: hash });
  } catch (error: any) {
    console.error('[VerifyProposal] Error:', error);
    return res.status(500).json({ error: 'Verification failed' });
  }
}
