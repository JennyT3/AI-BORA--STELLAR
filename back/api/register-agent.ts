/**
 * POST /api/register-agent
 *
 * Builds and returns an unsigned Soroban transaction to register an AI agent
 * in AgentRegistry. The caller must sign it with the agent's keypair and submit.
 *
 * Body:  agentPublicKey, agentName, services (map of serviceId → micro-stroop price)
 * Auth:  admin Firebase ID token or INTERNAL_API_KEY
 * Returns: 202 { xdr } — caller signs + submits via /api/sign-and-submit or Horizon
 */

import type { VercelRequest, VercelResponse } from '@vercel/node';
import * as StellarSdk from '@stellar/stellar-sdk';
import { applyCors, checkRateLimit, verifyFirebaseIdToken, PRIVILEGED_ROLES } from './_lib/security.js';

const RATE_LIMIT = { name: 'register-agent', limit: 10, windowMs: 60_000 } as const;
const RPC_URL = process.env.SOROBAN_RPC_URL || 'https://soroban-testnet.stellar.org';
const NETWORK_PASSPHRASE = process.env.STELLAR_NETWORK_PASSPHRASE || StellarSdk.Networks.TESTNET;
const AGENT_REGISTRY_CONTRACT = process.env.AGENT_REGISTRY_CONTRACT || 'CCXDYLNIWJJB7VNTUWBWJOH26LUZOXKE24JWOPE7Y2E3MOTX2TC66T7M';

const SERVICE_SYMBOLS: Record<string, string> = {
  'marketing-analysis': 'MarketingAnalysis',
  'sales-script': 'SalesScript',
  'contract-draft': 'ContractDraft',
  'custom': 'Custom',
};

export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (req.method === 'OPTIONS') { applyCors(req, res); return res.status(200).end(); }
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });

  applyCors(req, res);
  if (!checkRateLimit(req, res, RATE_LIMIT)) return;

  const session = await verifyFirebaseIdToken(req);
  const isPrivileged = session && PRIVILEGED_ROLES.includes(session.role as never);
  const keyOk = process.env.INTERNAL_API_KEY && req.headers['x-api-key'] === process.env.INTERNAL_API_KEY;
  if (!isPrivileged && !keyOk) return res.status(401).json({ error: 'Admin role or internal API key required' });

  const { agentPublicKey, agentName, services } = req.body ?? {};

  if (!agentPublicKey || typeof agentPublicKey !== 'string') return res.status(400).json({ error: 'agentPublicKey required' });
  if (!StellarSdk.StrKey.isValidEd25519PublicKey(agentPublicKey)) return res.status(400).json({ error: 'Invalid Stellar public key' });
  if (!agentName || typeof agentName !== 'string') return res.status(400).json({ error: 'agentName required' });

  const rawServices: Record<string, number> = typeof services === 'object' && services ? services : {};

  try {
    const server = new StellarSdk.SorobanRpc.Server(RPC_URL);
    const contract = new StellarSdk.Contract(AGENT_REGISTRY_CONTRACT);

    const mapEntries = Object.entries(rawServices).map(([serviceId, price]) => {
      const symbol = SERVICE_SYMBOLS[serviceId] ?? SERVICE_SYMBOLS['custom'];
      return new StellarSdk.xdr.ScMapEntry({
        key: StellarSdk.xdr.ScVal.scvVec([StellarSdk.xdr.ScVal.scvSymbol(symbol)]),
        val: StellarSdk.nativeToScVal(BigInt(price), { type: 'i128' }),
      });
    });

    const registerOp = contract.call(
      'register_agent',
      StellarSdk.nativeToScVal(new StellarSdk.Address(agentPublicKey), { type: 'address' }),
      StellarSdk.nativeToScVal(agentName.trim(), { type: 'string' }),
      StellarSdk.xdr.ScVal.scvMap(mapEntries)
    );

    let account: StellarSdk.Account;
    try {
      account = await server.getAccount(agentPublicKey);
    } catch {
      return res.status(502).json({ error: 'Agent account not found on network. Fund via friendbot first.' });
    }

    const tx = new StellarSdk.TransactionBuilder(account, { fee: '200000', networkPassphrase: NETWORK_PASSPHRASE })
      .addOperation(registerOp)
      .setTimeout(60)
      .build();

    const simulated = await server.simulateTransaction(tx);
    if ('error' in simulated && simulated.error) {
      return res.status(400).json({ error: 'Simulation failed', details: simulated.error });
    }

    const prepared = await server.prepareTransaction(tx);

    return res.status(202).json({
      status: 'unsigned',
      message: 'Sign the XDR with the agent keypair and submit via Horizon or /api/sign-and-submit.',
      xdr: prepared.toXDR(),
      contractId: AGENT_REGISTRY_CONTRACT,
    });
  } catch (error: any) {
    console.error('[RegisterAgent] Error:', error);
    const safe = error?.message?.includes('secret') ? 'Internal error' : (error?.message ?? 'Unknown error');
    return res.status(500).json({ error: safe });
  }
}
