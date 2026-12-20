import { createHash } from 'node:crypto';
import type * as StellarSdk from '@stellar/stellar-sdk';
import { isMainnet, resolveStellarConfig } from './stellarNetwork.js';

// Environment overrides are validated in resolveStellarConfig() so a malformed
// PROPOSAL_REGISTRY_CONTRACT fails before any signing or RPC call.
const STELLAR_CONFIG = resolveStellarConfig(process.env, { requireMainnetReady: false });

// Legacy testnet registry ID (older ABI: store_proposal(id, client_email,
// pdf_hash: BytesN<32>, amount) -> String, no admin parameter). It only exists
// on testnet; mainnet must configure and deploy its own current-ABI contract.
export const LEGACY_PROPOSAL_REGISTRY_ID = 'CBUTZRV7YSJAYQTVSP3NSEDW3URRVCH3WDJQOXYASYQRNZFSLSIGROU5';
export const LEGACY_PROPOSAL_REGISTRY = isMainnet ? '' : LEGACY_PROPOSAL_REGISTRY_ID;
export const PROPOSAL_REGISTRY = STELLAR_CONFIG.proposalRegistryContract;

export type ProposalRegistryKind = 'current' | 'legacy';

export interface ProposalRegistryResolution {
  contractId: string;
  kind: ProposalRegistryKind;
  network: 'testnet' | 'mainnet';
  /** True when the legacy compatibility contract is used on testnet. */
  fallback: boolean;
  /** True when PROPOSAL_REGISTRY_CONTRACT was explicitly present in env. */
  configured: boolean;
}

type Env = Record<string, string | undefined>;

/**
 * Resolve which ProposalRegistry write target to use.
 *
 * - Testnet with a non-legacy PROPOSAL_REGISTRY_CONTRACT: use that current
 *   contract (unchanged behavior).
 * - Testnet with PROPOSAL_REGISTRY_CONTRACT unset or equal to the legacy ID:
 *   use the deployed legacy testnet registry with explicit compatibility
 *   (`kind: 'legacy'`).
 * - Mainnet: never fall back to the legacy testnet contract. A non-legacy
 *   configured contract ID is required, otherwise `null` is returned (callers
 *   respond 503 `proposal_registry_unavailable`).
 */
export function resolveProposalRegistry(
  env: Env = process.env,
): ProposalRegistryResolution | null {
  const config = resolveStellarConfig(env, { requireMainnetReady: false });
  const configured = config.proposalRegistryContract;

  if (config.isMainnet) {
    if (!configured || configured === LEGACY_PROPOSAL_REGISTRY_ID) return null;
    return {
      contractId: configured,
      kind: 'current',
      network: 'mainnet',
      fallback: false,
      configured: true,
    };
  }

  if (configured && configured !== LEGACY_PROPOSAL_REGISTRY_ID) {
    return {
      contractId: configured,
      kind: 'current',
      network: 'testnet',
      fallback: false,
      configured: true,
    };
  }

  return {
    contractId: LEGACY_PROPOSAL_REGISTRY_ID,
    kind: 'legacy',
    network: 'testnet',
    fallback: true,
    configured: Boolean(configured),
  };
}

/**
 * Contract IDs that verify-proposal should read. On testnet this includes the
 * configured current registry (when present) and the legacy registry; on
 * mainnet only a configured non-legacy registry is read.
 */
export function readableProposalRegistries(env: Env = process.env): string[] {
  const config = resolveStellarConfig(env, { requireMainnetReady: false });
  const configured = config.proposalRegistryContract;
  if (config.isMainnet) {
    return configured && configured !== LEGACY_PROPOSAL_REGISTRY_ID ? [configured] : [];
  }
  const ids: string[] = [];
  if (configured && configured !== LEGACY_PROPOSAL_REGISTRY_ID) ids.push(configured);
  ids.push(LEGACY_PROPOSAL_REGISTRY_ID);
  return [...new Set(ids)];
}

/** Backward-compatible helper: returns the executable registry ID or undefined. */
export function writableProposalRegistry(env: Env = process.env): string | undefined {
  return resolveProposalRegistry(env)?.contractId;
}

export function proposalClientRef(proposalId: string): string {
  return createHash('sha256').update(`aibora/proposal-client-ref/v1:${proposalId}`).digest('hex');
}

export async function storeProposalOperation(
  contractId: string,
  admin: string,
  proposalId: string,
  pdfHash: string,
  amount: number,
) {
  const sdk = await import('@stellar/stellar-sdk');
  // Each proposal has its own reference. Deriving it from the proposal ID
  // keeps personal information out of both transaction arguments and storage.
  const clientRef = proposalClientRef(proposalId);
  return new sdk.Contract(contractId).call(
    'store_proposal',
    new sdk.Address(admin).toScVal(),
    sdk.nativeToScVal(proposalId, { type: 'string' }),
    sdk.nativeToScVal(clientRef, { type: 'string' }),
    sdk.nativeToScVal(Buffer.from(pdfHash, 'hex'), { type: 'bytes' }),
    sdk.nativeToScVal(BigInt(Math.round(amount * 10_000_000)), { type: 'i128' }),
  );
}

/**
 * Legacy deployed testnet ProposalRegistry compatibility call.
 *
 * Verified deployed interface (CBUTZ...):
 *   init()
 *   store_proposal(id: String, client_email: String, pdf_hash: BytesN<32>, amount: i128) -> String
 *   get_proposal(id: String) -> Option<Proposal>
 *   update_status(id: String, new_status: String)
 *
 * The second argument is named `client_email` by the legacy contract, but the
 * backend passes the same opaque SHA-256 client reference used by the current
 * contract, never the client's email/PII. The legacy contract has no admin/auth
 * parameter (simulation from an unrelated account succeeds with zero auth
 * entries), so callers must still gate anchoring server-side and rely on
 * Firestore verification; redeploying the current ABI is required for
 * admin-gated, unique on-chain writes.
 */
export async function storeLegacyProposalOperation(
  contractId: string,
  proposalId: string,
  pdfHash: string,
  amount: number,
) {
  const sdk = await import('@stellar/stellar-sdk');
  const clientRef = proposalClientRef(proposalId);
  return new sdk.Contract(contractId).call(
    'store_proposal',
    sdk.nativeToScVal(proposalId, { type: 'string' }),
    sdk.nativeToScVal(clientRef, { type: 'string' }),
    sdk.nativeToScVal(Buffer.from(pdfHash, 'hex'), { type: 'bytes' }),
    sdk.nativeToScVal(BigInt(Math.round(amount * 10_000_000)), { type: 'i128' }),
  );
}

export async function storeProposalOperationForRegistry(
  registry: ProposalRegistryResolution,
  admin: string,
  proposalId: string,
  pdfHash: string,
  amount: number,
) {
  return registry.kind === 'legacy'
    ? storeLegacyProposalOperation(registry.contractId, proposalId, pdfHash, amount)
    : storeProposalOperation(registry.contractId, admin, proposalId, pdfHash, amount);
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

function extractProposalFields(value: unknown): { pdf_hash?: unknown; status?: unknown } | null {
  if (Array.isArray(value)) {
    // `Option<Proposal>` decodes as a one-element vec for Some(proposal).
    if (value.length === 1) return extractProposalFields(value[0]);
    // Tolerate tuple encodings such as [pdf_hash, status].
    const pdfHash = value.find((entry) => entry instanceof Uint8Array && entry.length === 32);
    if (pdfHash) {
      const statusEntry = value.find((entry) =>
        entry !== pdfHash && decodeProposalStatus(entry) !== null);
      return { pdf_hash: pdfHash, status: statusEntry };
    }
    return null;
  }
  if (value && typeof value === 'object') {
    return value as { pdf_hash?: unknown; status?: unknown };
  }
  return null;
}

export async function readProposalHash(result: StellarSdk.rpc.Api.SimulateTransactionResponse) {
  const sdk = await import('@stellar/stellar-sdk');
  if (!sdk.rpc.Api.isSimulationSuccess(result) || !result.result) return null;
  const proposal = extractProposalFields(sdk.scValToNative(result.result.retval));
  if (!(proposal?.pdf_hash instanceof Uint8Array) || proposal.pdf_hash.length !== 32) return null;
  return {
    hash: Buffer.from(proposal.pdf_hash).toString('hex'),
    status: decodeProposalStatus(proposal.status),
  };
}
