/**
 * POST /api/register-agent
 *
 * Registers an AI agent in the on-chain AgentRegistry (Soroban contract).
 * Called once per agent address at agent startup or admin provisioning.
 *
 * Body:
 *   agentPublicKey  — Stellar G... account that will sign as the agent
 *   agentName       — human label stored in the contract
 *   services        — map of service IDs to prices in USDC micro-stroops
 *                     e.g. { "marketing-plan": 50000, "sales-script": 30000 }
 *
 * Auth: requires admin Firebase ID token OR INTERNAL_API_KEY.
 *
 * The endpoint is the server-side initiator: it DOES NOT sign on behalf of
 * the agent account (the agent must have already authorized itself on-chain
 * via auth.require_auth() — which is enforced by the contract). We submit
 * an unsigned invocation and rely on mock_all_auths in test; on testnet the
 * agent keypair must sign the simulated transaction before submission, so
 * the body also accepts an optional `agentSecret` for testnet use only.
 */

import type { VercelRequest, VercelResponse } from '@vercel/node';
import * as StellarSdk from '@stellar/stellar-sdk';
import { applyCors, checkRateLimit, verifyFirebaseIdToken, PRIVILEGED_ROLES } from './_lib/security.js';

const RATE_LIMIT = { name: 'register-agent', limit: 10, windowMs: 60_000 } as const;

const RPC_URL = process.env.SOROBAN_RPC_URL || 'https://soroban-testnet.stellar.org';
const NETWORK_PASSPHRASE = process.env.STELLAR_NETWORK_PASSPHRASE || StellarSdk.Networks.TESTNET;
const AGENT_REGISTRY_CONTRACT =
  process.env.AGENT_REGISTRY_CONTRACT || 'CCXDYLNIWJJB7VNTUWBWJOH26LUZOXKE24JWOPE7Y2E3MOTX2TC66T7M';

const SERVICE_ENUM: Record<string, number> = {
  'marketing-analysis': 0,
  'sales-script': 1,
  'contract-draft': 2,
  'custom': 3,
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

  const session = await verifyFirebaseIdToken(req);
  const isPrivileged = session && PRIVILEGED_ROLES.includes(session.role as never);
  const internalKey = req.headers['x-api-key'];
  const configured = process.env.INTERNAL_API_KEY;
  const keyOk = configured && internalKey === configured;

  if (!isPrivileged && !keyOk) {
    return res.status(401).json({ error: 'Admin role or internal API key required' });
  }

  const { agentPublicKey, agentName, services, agentSecret } = req.body ?? {};

  if (!agentPublicKey || typeof agentPublicKey !== 'string') {
    return res.status(400).json({ error: 'agentPublicKey is required' });
  }
  if (!StellarSdk.StrKey.isValidEd25519PublicKey(agentPublicKey)) {
    return res.status(400).json({ error: 'agentPublicKey is not a valid Stellar public key' });
  }
  if (!agentName || typeof agentName !== 'string' || agentName.trim().length === 0) {
    return res.status(400).json({ error: 'agentName is required' });
  }

  const rawServices: Record<string, number> = typeof services === 'object' && services ? services : {};

  try {
    const server = new StellarSdk.SorobanRpc.Server(RPC_URL);
    const contract = new StellarSdk.Contract(AGENT_REGISTRY_CONTRACT);

    const agentAddress = new StellarSdk.Address(agentPublicKey);

    const servicesMap = new StellarSdk.Map<StellarSdk.xdr.ScVal, StellarSdk.xdr.ScVal>();
    for (const [serviceId, price] of Object.entries(rawServices)) {
      const enumIndex = SERVICE_ENUM[serviceId] ?? SERVICE_ENUM['custom'];
      servicesMap.set(
        StellarSdk.xdr.ScVal.scvVec([StellarSdk.xdr.ScVal.scvU32(enumIndex)]),
        StellarSdk.nativeToScVal(BigInt(price), { type: 'i128' })
      );
    }

    const registerOp = contract.call(
      'register_agent',
      StellarSdk.nativeToScVal(agentAddress, { type: 'address' }),
      StellarSdk.nativeToScVal(agentName.trim(), { type: 'string' }),
      StellarSdk.xdr.ScVal.scvMap(servicesMap.entries().map(([k, v]) => new StellarSdk.xdr.ScMapEntry({ key: k, val: v })))
    );

    const sourceKey = agentSecret
      ? StellarSdk.Keypair.fromSecret(agentSecret)
      : null;

    const sourcePublic = sourceKey?.publicKey() ?? agentPublicKey;

    let account: StellarSdk.Account;
    try {
      account = await server.getAccount(sourcePublic);
    } catch {
      return res.status(502).json({
        error: 'Agent account not found on network',
        hint: 'Fund the agent account via friendbot before registering.',
        publicKey: sourcePublic,
      });
    }

    const tx = new StellarSdk.TransactionBuilder(account, {
      fee: '200000',
      networkPassphrase: NETWORK_PASSPHRASE,
    })
      .addOperation(registerOp)
      .setTimeout(60)
      .build();

    const simulated = await server.simulateTransaction(tx);
    if ('error' in simulated && simulated.error) {
      return res.status(400).json({
        error: 'Simulation failed',
        details: simulated.error,
      });
    }

    const prepared = await server.prepareTransaction(tx);

    if (!sourceKey) {
      const xdr = prepared.toXDR();
      return res.status(202).json({
        status: 'unsigned',
        message: 'Transaction prepared but not submitted. Sign the XDR with the agent keypair and submit via /api/stellar-pay or Horizon.',
        xdr,
        contractId: AGENT_REGISTRY_CONTRACT,
      });
    }

    prepared.sign(sourceKey);
    const result = await server.sendTransaction(prepared);

    if (result.status === 'ERROR') {
      return res.status(502).json({
        error: 'Transaction submission failed',
        details: result.errorResult,
      });
    }

    let finalStatus = 'NOT_FOUND';
    for (let i = 0; i < 20; i++) {
      await sleep(2000);
      const poll = await server.getTransaction(result.hash);
      if (poll.status !== 'NOT_FOUND') {
        finalStatus = poll.status;
        break;
      }
    }

    return res.status(200).json({
      success: finalStatus === 'SUCCESS',
      txHash: result.hash,
      explorerUrl: `https://stellar.expert/explorer/testnet/tx/${result.hash}`,
      contractId: AGENT_REGISTRY_CONTRACT,
      agentPublicKey,
      agentName: agentName.trim(),
      status: finalStatus,
    });
  } catch (error: any) {
    console.error('[RegisterAgent] Error:', error);
    const safe = error?.message?.includes('secret') ? 'Internal error' : (error?.message ?? 'Unknown error');
    return res.status(500).json({ error: safe });
  }
}

function sleep(ms: number) {
  return new Promise<void>((r) => setTimeout(r, ms));
}
