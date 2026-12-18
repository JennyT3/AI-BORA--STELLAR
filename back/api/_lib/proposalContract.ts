import { createHash } from 'node:crypto';
import * as StellarSdk from '@stellar/stellar-sdk';
import { isMainnet, resolveStellarConfig } from './stellarNetwork.js';

// Environment overrides are validated in resolveStellarConfig() so a malformed
// PROPOSAL_REGISTRY_CONTRACT fails before any signing or RPC call.
const STELLAR_CONFIG = resolveStellarConfig(process.env, { requireMainnetReady: false });

// The legacy registry only exists on testnet; mainnet must configure its own.
export const LEGACY_PROPOSAL_REGISTRY = isMainnet
  ? ''
  : 'CBUTZRV7YSJAYQTVSP3NSEDW3URRVCH3WDJQOXYASYQRNZFSLSIGROU5';
export const PROPOSAL_REGISTRY = STELLAR_CONFIG.proposalRegistryContract;

export function writableProposalRegistry() {
  return PROPOSAL_REGISTRY && (!LEGACY_PROPOSAL_REGISTRY || PROPOSAL_REGISTRY !== LEGACY_PROPOSAL_REGISTRY)
    ? PROPOSAL_REGISTRY
    : undefined;
}

export function storeProposalOperation(
  contractId: string,
  admin: string,
  proposalId: string,
  pdfHash: string,
  amount: number,
) {
  // Each proposal has its own reference. Deriving it from the proposal ID
  // keeps personal information out of both transaction arguments and storage.
  const clientRef = createHash('sha256').update(`aibora/proposal-client-ref/v1:${proposalId}`).digest('hex');
  return new StellarSdk.Contract(contractId).call(
    'store_proposal',
    new StellarSdk.Address(admin).toScVal(),
    StellarSdk.nativeToScVal(proposalId, { type: 'string' }),
    StellarSdk.nativeToScVal(clientRef, { type: 'string' }),
    StellarSdk.nativeToScVal(Buffer.from(pdfHash, 'hex'), { type: 'bytes' }),
    StellarSdk.nativeToScVal(BigInt(Math.round(amount * 10_000_000)), { type: 'i128' }),
  );
}

// Legacy registries stored status as a lowercase String ("pending"). Newer
// registries store a `#[contracttype]` enum, which decodes through
// scValToNative as a one-element array containing the variant symbol
// ("Pending"). Normalize both representations to the lowercase API status.
function decodeProposalStatus(value: unknown): string | null {
  if (typeof value === 'string') return value.toLowerCase();
  if (Array.isArray(value) && value.length === 1 && typeof value[0] === 'string') {
    return value[0].toLowerCase();
  }
  return null;
}

export function readProposalHash(result: StellarSdk.rpc.Api.SimulateTransactionResponse) {
  if (!StellarSdk.rpc.Api.isSimulationSuccess(result) || !result.result) return null;
  const proposal = StellarSdk.scValToNative(result.result.retval) as {
    pdf_hash?: unknown;
    status?: unknown;
  } | null;
  if (!(proposal?.pdf_hash instanceof Uint8Array) || proposal.pdf_hash.length !== 32) return null;
  return {
    hash: Buffer.from(proposal.pdf_hash).toString('hex'),
    status: decodeProposalStatus(proposal.status),
  };
}
