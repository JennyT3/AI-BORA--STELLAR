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
 * - Requests may select the expected network via `body.network` or the
 *   `x-stellar-network` header. It must match the configured STELLAR_NETWORK;
 *   unsupported networks are rejected before any RPC call.
 * - Mainnet signing additionally requires explicit
 *   `ALLOW_MAINNET_SIGNING=true` opt-in.
 * - CORS is restricted to known origins (no more `*`).
 * - Local + shared persistent rate limits cap authenticated request bursts.
 * - Every POST outcome is written best-effort to `audit_logs` without secrets,
 *   tokens, private keys or signed envelopes.
 * - This remains a FALLBACK only for the testnet. For production, prefer
 *   user-managed wallets (Freighter, Albedo) or server-side trusted flows.
 */

import type { VercelRequest, VercelResponse } from '@vercel/node';
import { createHash } from 'node:crypto';
import * as StellarSdk from '@stellar/stellar-sdk';
import { writeAuditLog } from '../api/_lib/audit.js';
import {
  applyCors,
  checkRateLimit,
  checkSharedRateLimit,
  requireInternalApiKey,
  requireJsonBody,
} from '../api/_lib/security.js';
import { resolveProposalRegistry, storeProposalOperationForRegistry } from '../api/_lib/proposalContract.js';
import {
  resolveStellarConfig,
  validateStellarNetworkConfig,
  type StellarConfig,
  type StellarNetwork,
} from '../api/_lib/stellarNetwork.js';

const RATE_LIMIT = { name: 'sign-and-submit', limit: 20, windowMs: 60_000 } as const;
const AUDIT_TIMEOUT_MS = 1000;
const SUPPORTED_OPERATIONS = ['store_proposal'] as const;

interface SignRequest {
  proposalId?: string;
  pdfHash?: string;
  amount?: number;
  operation?: 'store_proposal';
  network?: unknown;
}

type AuditOutcome = {
  success: boolean;
  reason?: string | null;
  statusCode: number;
  txHash?: string | null;
  error?: string | null;
};

function safeErrorMessage(error: unknown): string {
  if (error instanceof Error) return error.message.slice(0, 200);
  try {
    return String(error).slice(0, 200);
  } catch {
    return 'unknown error';
  }
}

function safeAuditString(value: unknown, maxLength = 128): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  return trimmed.slice(0, maxLength);
}

function normalizePdfHash(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const normalized = value.trim().toLowerCase().replace(/^0x/, '');
  return /^[a-f0-9]{64}$/.test(normalized) ? normalized : null;
}

function keyFingerprint(secret: string | undefined | null): string | null {
  if (!secret) return null;
  return createHash('sha256').update(secret).digest('hex').slice(0, 12);
}

function safeBody(value: unknown): Record<string, unknown> {
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    return value as Record<string, unknown>;
  }
  return {};
}

function parseSupportedNetwork(value: string): StellarNetwork | null {
  const normalized = value.trim().toLowerCase();
  if (normalized === 'testnet' || normalized === 'mainnet') return normalized;
  return null;
}

async function writeSignAudit(entry: Record<string, unknown>): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      writeAuditLog(entry),
      new Promise<void>((resolve) => {
        timer = setTimeout(resolve, AUDIT_TIMEOUT_MS);
        timer.unref?.();
      }),
    ]);
  } catch (error) {
    // Best-effort: audit storage must never prevent a signing response.
    console.error('[SignAndSubmit] Audit write failed:', safeErrorMessage(error));
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  applyCors(req, res);
  res.setHeader('Cache-Control', 'no-store');
  if (req.method === 'OPTIONS') return res.status(200).end();
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });

  const startedAt = Date.now();
  const rawBody = safeBody(req.body);
  const headerNetworkRaw = req.headers['x-stellar-network'];
  const headerNetwork =
    typeof headerNetworkRaw === 'string' ? headerNetworkRaw : headerNetworkRaw === undefined ? null : '';
  const bodyNetworkRaw = rawBody.network;
  const auditRequestedNetworkInitial =
    safeAuditString(typeof bodyNetworkRaw === 'string' ? bodyNetworkRaw : headerNetwork, 32);

  let config: StellarConfig | null = null;
  let configError: string | null = null;
  try {
    config = resolveStellarConfig(process.env, { requireMainnetReady: false });
  } catch (error) {
    configError = safeErrorMessage(error);
  }

  const auditFields: Record<string, unknown> = {
    event: 'sign-and-submit',
    action: 'sign_and_submit',
    actor: 'unauthenticated',
    actorKeyFingerprint: null as string | null,
    operation:
      rawBody.operation === undefined
        ? 'store_proposal'
        : safeAuditString(rawBody.operation, 64),
    proposalId: safeAuditString(rawBody.proposalId, 128),
    pdfHash: normalizePdfHash(rawBody.pdfHash),
    hash: normalizePdfHash(rawBody.pdfHash),
    network: config?.network ?? null,
    requestedNetwork: auditRequestedNetworkInitial,
  };

  async function auditOutcome(
    statusCode: number,
    outcome: Omit<AuditOutcome, 'statusCode'>,
  ): Promise<void> {
    const timestamp = new Date().toISOString();
    await writeSignAudit({
      ...auditFields,
      ...outcome,
      success: outcome.success,
      status: outcome.success ? 'success' : 'failure',
      statusCode,
      txHash: outcome.txHash ?? null,
      error: outcome.error ?? null,
      reason: outcome.reason ?? null,
      timestamp,
      durationMs: Date.now() - startedAt,
    });
  }

  async function respond(
    statusCode: number,
    payload: Record<string, unknown>,
    outcome: Omit<AuditOutcome, 'statusCode'>,
  ): Promise<void> {
    await auditOutcome(statusCode, outcome);
    res.status(statusCode).json(payload);
  }

  const fail = (
    statusCode: number,
    payload: Record<string, unknown>,
    reason: string,
    extra: Partial<Omit<AuditOutcome, 'statusCode' | 'success'>> = {},
  ) => respond(statusCode, payload, { success: false, reason, ...extra });

  const apiKeyConfigured = Boolean(process.env.INTERNAL_API_KEY);
  if (!requireInternalApiKey(req, res)) {
    // requireInternalApiKey already sent the 401/503 response.
    await auditOutcome(apiKeyConfigured ? 401 : 503, {
      success: false,
      reason: apiKeyConfigured ? 'invalid_api_key' : 'missing_api_key',
    });
    return;
  }
  auditFields.actor = 'internal-api-key';
  auditFields.actorKeyFingerprint = keyFingerprint(process.env.INTERNAL_API_KEY);

  if (!requireJsonBody(req, res)) {
    // requireJsonBody already sent 400/415.
    const contentType = req.headers['content-type'];
    const isJson = typeof contentType === 'string' &&
      contentType.split(';')[0].trim().toLowerCase() === 'application/json';
    await auditOutcome(isJson ? 400 : 415, {
      success: false,
      reason: 'invalid_json_body',
    });
    return;
  }

  if (!config || configError) {
    await fail(
      503,
      { error: 'Server configuration error', message: configError ?? 'Invalid Stellar network configuration' },
      'invalid_network_configuration',
      { error: configError },
    );
    return;
  }

  const configuredNetwork = config.network;

  // Explicit network guard: optional body.network or x-stellar-network header
  // must be a supported network matching this deployment.
  let headerRequested: string | null = null;
  if (req.headers['x-stellar-network'] !== undefined) {
    if (typeof headerNetwork !== 'string' || !headerNetwork.trim()) {
      await fail(
        400,
        { error: 'Invalid x-stellar-network header', supported: ['testnet', 'mainnet'] },
        'invalid_requested_network',
      );
      return;
    }
    headerRequested = headerNetwork.trim();
  }

  let bodyRequested: string | null = null;
  if (bodyNetworkRaw !== undefined && bodyNetworkRaw !== null) {
    if (typeof bodyNetworkRaw !== 'string' || !bodyNetworkRaw.trim()) {
      await fail(
        400,
        { error: 'Invalid network parameter', supported: ['testnet', 'mainnet'] },
        'invalid_requested_network',
      );
      return;
    }
    bodyRequested = bodyNetworkRaw.trim();
  }

  const requestedRaw = bodyRequested ?? headerRequested;
  if (requestedRaw) {
    auditFields.requestedNetwork = safeAuditString(requestedRaw, 32);
    const parsedBody = bodyRequested ? parseSupportedNetwork(bodyRequested) : null;
    const parsedHeader = headerRequested ? parseSupportedNetwork(headerRequested) : null;
    if ((bodyRequested && !parsedBody) || (headerRequested && !parsedHeader)) {
      await fail(
        400,
        {
          error: 'Unsupported Stellar network',
          message: 'Supported networks are "testnet" and "mainnet".',
          supported: ['testnet', 'mainnet'],
        },
        'unsupported_requested_network',
      );
      return;
    }
    if (parsedBody && parsedHeader && parsedBody !== parsedHeader) {
      await fail(
        400,
        { error: 'Conflicting network selectors' },
        'conflicting_requested_network',
      );
      return;
    }
    const requested = parsedBody ?? parsedHeader;
    if (requested !== configuredNetwork) {
      await fail(
        403,
        {
          error: 'Network mismatch',
          message: `This endpoint is configured for Stellar ${configuredNetwork}; refusing ${requested}.`,
        },
        'network_mismatch',
      );
      return;
    }
  }

  if (config.isMainnet && process.env.ALLOW_MAINNET_SIGNING?.trim().toLowerCase() !== 'true') {
    await fail(
      403,
      {
        error: 'Mainnet signing disabled',
        message: 'Server-side mainnet signing requires explicit server opt-in.',
      },
      'mainnet_signing_disabled',
    );
    return;
  }

  try {
    validateStellarNetworkConfig(process.env);
  } catch (error) {
    const message = safeErrorMessage(error);
    let registryUnavailable = false;
    try {
      registryUnavailable = resolveProposalRegistry(process.env) === null;
    } catch {
      registryUnavailable = false;
    }
    if (registryUnavailable) {
      await fail(
        503,
        {
          error: 'ProposalRegistry is not configured for this network',
          code: 'proposal_registry_unavailable',
          message: 'Configure PROPOSAL_REGISTRY_CONTRACT with a deployed current-ABI ProposalRegistry. The legacy testnet fallback is disabled on mainnet.',
        },
        'missing_proposal_registry',
      );
      return;
    }
    console.error('[SignAndSubmit] Invalid Stellar network configuration:', message);
    await fail(
      503,
      { error: 'Server configuration error', message },
      'invalid_network_configuration',
      { error: message },
    );
    return;
  }

  if (!checkRateLimit(req, res, RATE_LIMIT)) {
    // checkRateLimit already sent 429.
    await auditOutcome(429, {
      success: false,
      reason: 'local_rate_limited',
    });
    return;
  }
  if (!await checkSharedRateLimit(req, res, RATE_LIMIT)) {
    // checkSharedRateLimit already sent 429 or 503.
    await auditOutcome(429, {
      success: false,
      reason: 'shared_rate_limited',
    });
    return;
  }

  // Security check: Ensure signing key is available and valid before any RPC.
  const serverSecret = process.env.VENDOR_SECRET || process.env.STELLAR_ADMIN_SECRET;
  if (!serverSecret || !StellarSdk.StrKey.isValidEd25519SecretSeed(serverSecret)) {
    console.error('[SignAndSubmit] CRITICAL: SERVER_SECRET not configured or invalid');
    await fail(
      500,
      {
        error: 'Server configuration error',
        message: 'Signing key not available. Please use Freighter wallet for client-side signing.',
      },
      'missing_or_invalid_signing_key',
    );
    return;
  }

  const body = rawBody as SignRequest;
  const operation = body.operation === undefined ? 'store_proposal' : body.operation;
  auditFields.operation = typeof operation === 'string' ? operation.slice(0, 64) : null;

  if (typeof operation !== 'string' ||
      !(SUPPORTED_OPERATIONS as readonly string[]).includes(operation)) {
    await fail(
      400,
      { error: 'Unknown operation', supported: [...SUPPORTED_OPERATIONS] },
      'unknown_operation',
    );
    return;
  }

  if (typeof body.proposalId !== 'string' || !body.proposalId ||
      typeof body.pdfHash !== 'string' || typeof body.amount !== 'number') {
    await fail(
      400,
      {
        error: 'Missing parameters for store_proposal',
        required: ['proposalId', 'pdfHash', 'amount'],
      },
      'invalid_parameters',
    );
    return;
  }

  const baseUnits = Math.round(body.amount * 10_000_000);
  if (!Number.isSafeInteger(baseUnits) || baseUnits <= 0) {
    await fail(400, { error: 'Invalid amount' }, 'invalid_amount');
    return;
  }

  const pdfHash = normalizePdfHash(body.pdfHash);
  if (!pdfHash) {
    await fail(400, { error: 'Invalid pdfHash (expect SHA-256 hex)' }, 'invalid_pdf_hash');
    return;
  }
  auditFields.pdfHash = pdfHash;
  auditFields.hash = pdfHash;

  let registry;
  try {
    registry = resolveProposalRegistry(process.env);
  } catch (error) {
    const message = safeErrorMessage(error);
    await fail(
      503,
      { error: 'Server configuration error', message, code: 'proposal_registry_unavailable' },
      'invalid_proposal_registry_configuration',
      { error: message },
    );
    return;
  }
  if (!registry) {
    await fail(
      503,
      {
        error: 'ProposalRegistry is not configured for this network',
        code: 'proposal_registry_unavailable',
        message: 'Configure PROPOSAL_REGISTRY_CONTRACT with a deployed current-ABI ProposalRegistry. The legacy testnet fallback is disabled on mainnet.',
      },
      'missing_proposal_registry',
    );
    return;
  }
  if (registry.kind === 'legacy') {
    console.warn(
      '[SignAndSubmit] Using legacy testnet ProposalRegistry ' + registry.contractId +
      ' (' + (registry.configured ? 'configured legacy ID' : 'PROPOSAL_REGISTRY_CONTRACT unset') +
      '); legacy compatibility has no admin auth and stores an opaque hashed client reference.',
    );
  }

  try {
    console.log('[SignAndSubmit] Starting...');
    console.log('[SignAndSubmit] Operation:', operation);
    console.log('[SignAndSubmit] Proposal ID:', body.proposalId);

    const server = new StellarSdk.rpc.Server(config.sorobanRpcUrl);
    const keypair = StellarSdk.Keypair.fromSecret(serverSecret);
    const publicKey = keypair.publicKey();

    // SECURITY: Transactions are ALWAYS built server-side from validated
    // parameters. Arbitrary client XDR is never accepted or signed.
    const operationCall = storeProposalOperationForRegistry(registry, publicKey, body.proposalId, pdfHash, body.amount);

    // Load account only after all validation/configuration checks passed.
    let account: StellarSdk.Account;
    try {
      account = await server.getAccount(publicKey);
      console.log('[SignAndSubmit] Account loaded, sequence:', account.sequenceNumber());
    } catch (error) {
      console.error('[SignAndSubmit] Account load failed:', safeErrorMessage(error));
      await fail(
        500,
        {
          error: 'Account not found',
          message: config.isTestnet
            ? `Server account not funded on Stellar ${configuredNetwork}. Fund it via Friendbot.`
            : `Server account not funded on Stellar ${configuredNetwork}.`,
          publicKey,
        },
        'account_not_found',
      );
      return;
    }

    const tx = new StellarSdk.TransactionBuilder(account, {
      fee: '100000',
      networkPassphrase: config.networkPassphrase,
    })
      .addOperation(operationCall)
      .setTimeout(60)
      .build();

    // Simulate transaction first
    const simulated = await server.simulateTransaction(tx);
    if ('error' in simulated) {
      console.error('[SignAndSubmit] Simulation failed:', simulated.error);
      await fail(
        400,
        {
          error: 'Transaction simulation failed',
          details: simulated.error,
        },
        'simulation_failed',
        { error: safeAuditString(simulated.error, 200) },
      );
      return;
    }

    // Prepare transaction
    const prepared = await server.prepareTransaction(tx);

    // Sign transaction
    prepared.sign(keypair);

    // Submit transaction
    const sendResult = await server.sendTransaction(prepared);

    if (sendResult.status === 'ERROR') {
      console.error('[SignAndSubmit] Submission error:', sendResult.errorResult);
      await fail(
        500,
        {
          error: 'Transaction submission failed',
          details: sendResult.errorResult,
        },
        'submission_failed',
      );
      return;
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
      await fail(
        500,
        {
          error: 'Transaction failed',
          status: finalResult.status,
          txHash,
        },
        'transaction_failed',
        { txHash },
      );
      return;
    }

    console.log('[SignAndSubmit] ✅ Transaction confirmed!');

    const explorerUrl = `${config.explorerBase}/tx/${txHash}`;
    const payload = {
      success: true,
      txHash,
      explorerUrl,
      status: finalResult.status,
      signer: publicKey.slice(0, 10) + '...',
      method: 'server-side',
    };
    await respond(200, payload, { success: true, txHash });
  } catch (error) {
    console.error('[SignAndSubmit] Unexpected error:', safeErrorMessage(error));
    const rawMessage = error instanceof Error ? error.message : '';
    const safeMessage = rawMessage.includes('secret') ? 'Internal server error' : safeErrorMessage(error);
    await fail(
      500,
      { error: 'Transaction processing failed', message: safeMessage || 'Transaction processing failed' },
      'unexpected_error',
      { error: safeMessage },
    );
  }
}
