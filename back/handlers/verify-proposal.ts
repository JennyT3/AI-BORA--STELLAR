/** Public verification of a PDF hash against Firestore and ProposalRegistry. */
import type { VercelRequest, VercelResponse } from '@vercel/node';
import { getFirebaseAdminDb } from '../api/_lib/firebaseAdmin.js';
import { readProposalHash, readableProposalRegistries } from '../api/_lib/proposalContract.js';
import { applyCors, checkSharedRateLimit, requireJsonBody } from '../api/_lib/security.js';
import { NETWORK_PASSPHRASE, SOROBAN_RPC_URL, explorerTxUrl, validateStellarNetworkConfig } from '../api/_lib/stellarNetwork.js';

const RATE_LIMIT = { name: 'verify-proposal', limit: 30, windowMs: 60_000 } as const;

export default async function handler(req: VercelRequest, res: VercelResponse) {
  const StellarSdk = await import('@stellar/stellar-sdk');

  async function readChainProposal(
    server: InstanceType<typeof StellarSdk.rpc.Server>,
    contract: InstanceType<typeof StellarSdk.Contract>,
    proposalId: string,
  ) {
    try {
      const tx = new StellarSdk.TransactionBuilder(
        new StellarSdk.Account('GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF', '0'),
        { fee: '0', networkPassphrase: NETWORK_PASSPHRASE },
      )
        .addOperation(contract.call('get_proposal', StellarSdk.nativeToScVal(proposalId, { type: 'string' })))
        .setTimeout(30)
        .build();

      return await readProposalHash(await server.simulateTransaction(tx));
    } catch {
      return null;
    }
  }

  applyCors(req, res);
  if (req.method === 'OPTIONS') return res.status(200).end();
  if (req.method !== 'GET' && req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }
  if (req.method === 'POST' && !requireJsonBody(req, res)) return;
  let registries: string[];
  try {
    registries = readableProposalRegistries(process.env);
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Invalid Stellar network configuration';
    console.error('[VerifyProposal] Invalid ProposalRegistry configuration:', message);
    return res.status(503).json({ error: 'Server configuration error', message });
  }
  if (registries.length === 0) {
    return res.status(503).json({
      error: 'ProposalRegistry is not configured for this network',
      code: 'proposal_registry_unavailable',
      message: 'Configure PROPOSAL_REGISTRY_CONTRACT with a deployed current-ABI ProposalRegistry. The legacy testnet fallback is disabled on mainnet.',
    });
  }
  try {
    validateStellarNetworkConfig(process.env);
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Invalid Stellar network configuration';
    console.error('[VerifyProposal] Invalid Stellar network configuration:', message);
    return res.status(503).json({ error: 'Server configuration error', message });
  }
  if (!await checkSharedRateLimit(req, res, RATE_LIMIT)) return;

  const rawHash = req.method === 'GET' ? req.query.hash : req.body.hash;
  if (typeof rawHash !== 'string' || !rawHash) {
    return res.status(400).json({ error: 'hash is required' });
  }
  const hash = rawHash.toLowerCase().replace(/^0x/, '');
  if (!/^[0-9a-f]{64}$/.test(hash)) {
    return res.status(400).json({ error: 'hash must be a 64-hex SHA-256' });
  }

  try {
    const snap = await getFirebaseAdminDb()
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

    const server = new StellarSdk.rpc.Server(SOROBAN_RPC_URL);
    for (const contractId of registries) {
      const contract = new StellarSdk.Contract(contractId);
      const results = await Promise.all(snap.docs.map((doc) => readChainProposal(server, contract, doc.id)));
      const matchedIndex = results.findIndex((result) => result?.hash === hash);
      if (matchedIndex < 0) continue;

      const data = snap.docs[matchedIndex].data();
      const txHash = typeof data.anchorTxHash === 'string' && /^[0-9a-f]{64}$/i.test(data.anchorTxHash)
        ? data.anchorTxHash
        : '';
      return res.status(200).json({
        status: 'verified',
        documentHash: hash,
        anchorTxHash: txHash,
        anchoredAt: typeof data.anchoredAt === 'string' ? data.anchoredAt : '',
        explorerUrl: txHash ? explorerTxUrl(txHash) : '',
        contractId,
        contractVerified: true,
        contractStatus: results[matchedIndex]?.status ?? null,
        message: 'Hash matches both the registry record and the on-chain proposal.',
      });
    }

    return res.status(200).json({
      status: 'pending',
      documentHash: hash,
      contractVerified: false,
      message: 'Hash registered in the platform but the on-chain anchor has not been confirmed yet.',
    });
  } catch (error) {
    console.error('[VerifyProposal] Error:', error);
    return res.status(500).json({ error: 'Verification failed' });
  }
}
