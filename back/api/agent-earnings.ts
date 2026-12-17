/**
 * GET /api/agent-earnings?agentPublicKey=G...
 *
 * Reads an agent's on-chain profile from the AgentRegistry Soroban contract.
 * Returns name, registered services, total earned, and active status.
 * Read-only: no signing or auth required.
 */

import type { VercelRequest, VercelResponse } from '@vercel/node';
import * as StellarSdk from '@stellar/stellar-sdk';
import { applyCors, checkRateLimit } from './_lib/security.js';

const RATE_LIMIT = { name: 'agent-earnings', limit: 60, windowMs: 60_000 } as const;

const RPC_URL = process.env.SOROBAN_RPC_URL || 'https://soroban-testnet.stellar.org';
const NETWORK_PASSPHRASE = process.env.STELLAR_NETWORK_PASSPHRASE || StellarSdk.Networks.TESTNET;
const AGENT_REGISTRY_CONTRACT =
  process.env.AGENT_REGISTRY_CONTRACT || 'CCXDYLNIWJJB7VNTUWBWJOH26LUZOXKE24JWOPE7Y2E3MOTX2TC66T7M';

const SERVICE_NAMES: Record<string, string> = {
  MarketingAnalysis: 'marketing-analysis',
  SalesScript: 'sales-script',
  ContractDraft: 'contract-draft',
  Custom: 'custom',
};

function scValToNative(val: StellarSdk.xdr.ScVal): unknown {
  try {
    return StellarSdk.scValToNative(val);
  } catch {
    return null;
  }
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (req.method === 'OPTIONS') {
    applyCors(req, res);
    return res.status(200).end();
  }
  if (req.method !== 'GET') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  applyCors(req, res);
  if (!checkRateLimit(req, res, RATE_LIMIT)) return;

  const agentPublicKey = typeof req.query.agentPublicKey === 'string' ? req.query.agentPublicKey : null;

  if (!agentPublicKey) {
    return res.status(400).json({ error: 'agentPublicKey query param is required' });
  }
  if (!StellarSdk.StrKey.isValidEd25519PublicKey(agentPublicKey)) {
    return res.status(400).json({ error: 'Invalid Stellar public key' });
  }

  try {
    const server = new StellarSdk.SorobanRpc.Server(RPC_URL);
    const contract = new StellarSdk.Contract(AGENT_REGISTRY_CONTRACT);

    const agentAddress = new StellarSdk.Address(agentPublicKey);
    const getAgentOp = contract.call(
      'get_agent',
      StellarSdk.nativeToScVal(agentAddress, { type: 'address' })
    );

    const feeAccount = process.env.VENDOR_PUBLIC;
    if (!feeAccount || !StellarSdk.StrKey.isValidEd25519PublicKey(feeAccount)) {
      return res.status(503).json({ error: 'Server fee account not configured (VENDOR_PUBLIC)' });
    }

    const account = await server.getAccount(feeAccount);

    const tx = new StellarSdk.TransactionBuilder(account, {
      fee: '100000',
      networkPassphrase: NETWORK_PASSPHRASE,
    })
      .addOperation(getAgentOp)
      .setTimeout(30)
      .build();

    const simulated = await server.simulateTransaction(tx);

    if ('error' in simulated && simulated.error) {
      return res.status(400).json({ error: 'Contract simulation failed', details: simulated.error });
    }

    if (!('result' in simulated) || !simulated.result) {
      return res.status(404).json({ found: false, agentPublicKey });
    }

    const raw = simulated.result.xdr;
    const scVal = StellarSdk.xdr.ScVal.fromXDR(raw, 'base64');
    const native = scValToNative(scVal) as Record<string, unknown> | null;

    if (!native) {
      return res.status(404).json({ found: false, agentPublicKey });
    }

    const servicesRaw = native.services as Map<unknown, unknown> | Record<string, unknown> | null;
    const services: Record<string, number> = {};
    if (servicesRaw instanceof Map) {
      for (const [k, v] of servicesRaw.entries()) {
        // Keys are encoded as ScvVec([ScvSymbol("VariantName")]) → decoded as ["VariantName"]
        const symbol = Array.isArray(k) ? String(k[0]) : String(k);
        const name = SERVICE_NAMES[symbol] ?? symbol;
        services[name] = Number(v);
      }
    }

    return res.status(200).json({
      found: true,
      agentPublicKey,
      contractId: AGENT_REGISTRY_CONTRACT,
      name: native.name,
      totalEarned: native.total_earned,
      totalEarnedUsdc: Number(native.total_earned) / 10_000_000,
      active: native.active,
      services,
    });
  } catch (error: any) {
    console.error('[AgentEarnings] Error:', error);
    return res.status(500).json({ error: error?.message ?? 'Unknown error' });
  }
}
