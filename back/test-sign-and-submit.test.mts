import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { mock, beforeEach, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import * as sdk from '@stellar/stellar-sdk';
import { createRequest } from './test-support/http.ts';

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (context.parentURL?.startsWith('file:') && specifier.startsWith('.') && specifier.endsWith('.js')) {
      const source = new URL(specifier.replace(/\.js$/, '.ts'), context.parentURL);
      if (existsSync(fileURLToPath(source))) return nextResolve(source.href, context);
    }
    return nextResolve(specifier, context);
  },
});

function contractId(seed: number): string {
  return sdk.StrKey.encodeContract(Buffer.alloc(32, seed));
}

const vendor = sdk.Keypair.random();
const admin = sdk.Keypair.random();
const BASELINE_ENV: Record<string, string> = {
  STELLAR_NETWORK: 'testnet',
  INTERNAL_API_KEY: 'test-internal-key',
  VENDOR_SECRET: vendor.secret(),
  VENDOR_PUBLIC: vendor.publicKey(),
  PROPOSAL_REGISTRY_CONTRACT: contractId(31),
  PAYMENT_SPLITTER_CONTRACT: contractId(32),
  USDC_CONTRACT_ID: contractId(33),
  AGENT_REGISTRY_CONTRACT: contractId(34),
  USDC_ISSUER: sdk.Keypair.random().publicKey(),
  ALLOW_MAINNET_SIGNING: 'false',
};

const MANAGED_ENV_KEYS = [
  ...Object.keys(BASELINE_ENV),
  'STELLAR_HORIZON_URL',
  'STELLAR_SOROBAN_RPC_URL',
  'STELLAR_NETWORK_PASSPHRASE',
  'STELLAR_EXPLORER_BASE',
  'STELLAR_ADMIN_PUBLIC',
  'STELLAR_ADMIN_SECRET',
] as const;

const originalEnv: Record<string, string | undefined> = {};
for (const key of MANAGED_ENV_KEYS) originalEnv[key] = process.env[key];

function applyEnv(overrides: Record<string, string | undefined> = {}): void {
  for (const key of MANAGED_ENV_KEYS) {
    if (originalEnv[key] === undefined) delete process.env[key];
    else process.env[key] = originalEnv[key];
  }
  for (const [key, value] of Object.entries({ ...BASELINE_ENV, ...overrides })) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
}

const consoleLogs: string[] = [];
const consoleErrors: string[] = [];
mock.method(console, 'log', (...args: unknown[]) => {
  consoleLogs.push(args.map(String).join(' '));
});
mock.method(console, 'error', (...args: unknown[]) => {
  consoleErrors.push(args.map(String).join(' '));
});

const mockWriteAudit = mock.fn(async (_entry: Record<string, unknown>) => {});
let localAllowed = true;
let sharedAllowed = true;
const mockCheckRateLimit = mock.fn((_req: unknown, res: any) => {
  if (localAllowed) return true;
  res.status(429).json({ error: 'Too many requests' });
  return false;
});
const mockCheckSharedRateLimit = mock.fn(async (_req: unknown, res: any) => {
  if (sharedAllowed) return true;
  res.status(429).json({ error: 'Too many requests' });
  return false;
});

function mockRequireInternalApiKey(req: any, res: any): boolean {
  const expected = process.env.INTERNAL_API_KEY;
  if (!expected) {
    res.status(503).json({
      error: 'Endpoint disabled',
      message: 'INTERNAL_API_KEY is not configured on the server.',
    });
    return false;
  }
  const provided = req.headers['x-api-key'];
  if (typeof provided !== 'string' || provided !== expected) {
    res.status(401).json({ error: 'Unauthorized' });
    return false;
  }
  return true;
}

function mockRequireJsonBody(req: any, res: any): boolean {
  const contentType = req.headers['content-type'];
  if (typeof contentType !== 'string' ||
      contentType.split(';')[0].trim().toLowerCase() !== 'application/json') {
    res.status(415).json({ error: 'Content-Type must be application/json' });
    return false;
  }
  if (req.body && typeof req.body === 'object' && !Array.isArray(req.body)) return true;
  res.status(400).json({ error: 'Request body must be a JSON object' });
  return false;
}

mock.module('./api/_lib/audit.ts', {
  namedExports: { writeAuditLog: mockWriteAudit },
});
mock.module('./api/_lib/security.ts', {
  namedExports: {
    applyCors: () => {},
    checkRateLimit: mockCheckRateLimit,
    checkSharedRateLimit: mockCheckSharedRateLimit,
    requireInternalApiKey: mockRequireInternalApiKey,
    requireJsonBody: mockRequireJsonBody,
  },
});

const mockGetAccount = mock.method(sdk.rpc.Server.prototype, 'getAccount', async () => {
  throw new Error('Unexpected RPC network call');
});
const mockSimulate = mock.method(sdk.rpc.Server.prototype, 'simulateTransaction', async () => {
  throw new Error('Unexpected RPC network call');
});
const mockPrepare = mock.method(sdk.rpc.Server.prototype, 'prepareTransaction', async () => {
  throw new Error('Unexpected RPC network call');
});
const mockSend = mock.method(sdk.rpc.Server.prototype, 'sendTransaction', async () => {
  throw new Error('Unexpected RPC network call');
});
const mockGetTransaction = mock.method(sdk.rpc.Server.prototype, 'getTransaction', async () => {
  throw new Error('Unexpected RPC network call');
});

applyEnv();
const handler = (await import('./handlers/sign-and-submit.ts')).default;

beforeEach(() => {
  applyEnv();
  consoleLogs.length = 0;
  consoleErrors.length = 0;
  mockWriteAudit.mock.resetCalls();
  mockWriteAudit.mock.mockImplementation(async () => {});
  mockCheckRateLimit.mock.resetCalls();
  mockCheckSharedRateLimit.mock.resetCalls();
  localAllowed = true;
  sharedAllowed = true;
  const unexpected = async () => {
    throw new Error('Unexpected RPC network call');
  };
  mockGetAccount.mock.mockImplementation(unexpected);
  mockSimulate.mock.mockImplementation(unexpected);
  mockPrepare.mock.mockImplementation(unexpected);
  mockSend.mock.mockImplementation(unexpected);
  mockGetTransaction.mock.mockImplementation(unexpected);
});

function request(
  body: Record<string, unknown>,
  headers: Record<string, string> = {},
) {
  return createRequest({
    method: 'POST',
    body,
    headers: {
      'content-type': 'application/json',
      'x-api-key': 'test-internal-key',
      ...headers,
    },
  });
}

function validBody(overrides: Record<string, unknown> = {}) {
  return {
    operation: 'store_proposal',
    proposalId: 'proposal-1',
    pdfHash: 'ab'.repeat(32),
    amount: 12.5,
    ...overrides,
  };
}

function lastAudit(): Record<string, unknown> {
  assert.ok(mockWriteAudit.mock.calls.length > 0, 'expected an audit log write');
  return mockWriteAudit.mock.calls.at(-1)!.arguments[0] as Record<string, unknown>;
}

function auditJson(): string {
  return JSON.stringify(mockWriteAudit.mock.calls.map((call) => call.arguments[0]));
}

test('missing INTERNAL_API_KEY keeps the endpoint disabled and audited', async () => {
  delete process.env.INTERNAL_API_KEY;
  const { request: req, response, sent } = request(validBody());
  await handler(req, response);
  assert.equal(sent.status, 503);
  assert.partialDeepStrictEqual(lastAudit(), {
    event: 'sign-and-submit',
    actor: 'unauthenticated',
    success: false,
    status: 'failure',
    reason: 'missing_api_key',
    statusCode: 503,
  });
  assert.equal(typeof lastAudit().timestamp, 'string');
});

test('invalid API key returns 401 without leaking either key into audit', async () => {
  process.env.INTERNAL_API_KEY = 'expected-secret-key';
  const { request: req, response, sent } = request(validBody(), { 'x-api-key': 'wrong-secret-key' });
  await handler(req, response);
  assert.equal(sent.status, 401);
  assert.partialDeepStrictEqual(lastAudit(), {
    actor: 'unauthenticated',
    success: false,
    reason: 'invalid_api_key',
    statusCode: 401,
  });
  assert.ok(!auditJson().includes('expected-secret-key'));
  assert.ok(!auditJson().includes('wrong-secret-key'));
});

test('unsupported or mismatched requested networks are rejected before any RPC call', async () => {
  const unsupported = request(validBody({ network: 'futurenet' }));
  await handler(unsupported.request, unsupported.response);
  assert.equal(unsupported.sent.status, 400);
  assert.equal((unsupported.sent.body as any).error, 'Unsupported Stellar network');

  const bodyMismatch = request(validBody({ network: 'mainnet' }));
  await handler(bodyMismatch.request, bodyMismatch.response);
  assert.equal(bodyMismatch.sent.status, 403);
  assert.equal((bodyMismatch.sent.body as any).error, 'Network mismatch');
  assert.partialDeepStrictEqual(lastAudit(), {
    network: 'testnet',
    requestedNetwork: 'mainnet',
    operation: 'store_proposal',
    proposalId: 'proposal-1',
    pdfHash: 'ab'.repeat(32),
    success: false,
    reason: 'network_mismatch',
    statusCode: 403,
  });

  const headerMismatch = request(validBody(), { 'x-stellar-network': 'mainnet' });
  await handler(headerMismatch.request, headerMismatch.response);
  assert.equal(headerMismatch.sent.status, 403);

  const conflicting = request(validBody({ network: 'testnet' }), { 'x-stellar-network': 'mainnet' });
  await handler(conflicting.request, conflicting.response);
  assert.equal(conflicting.sent.status, 400);
  assert.deepEqual(conflicting.sent.body, { error: 'Conflicting network selectors' });
  assert.equal(mockGetAccount.mock.callCount(), 0);
});

test('mainnet signing is disabled by default and enabled only with explicit opt-in', async () => {
  applyEnv({ STELLAR_NETWORK: 'mainnet' });
  const disabled = request(validBody({ network: 'mainnet' }));
  await handler(disabled.request, disabled.response);
  assert.equal(disabled.sent.status, 403);
  assert.equal((disabled.sent.body as any).error, 'Mainnet signing disabled');
  assert.partialDeepStrictEqual(lastAudit(), {
    network: 'mainnet',
    requestedNetwork: 'mainnet',
    success: false,
    reason: 'mainnet_signing_disabled',
    statusCode: 403,
  });

  applyEnv({
    STELLAR_NETWORK: 'mainnet',
    ALLOW_MAINNET_SIGNING: 'true',
    STELLAR_ADMIN_PUBLIC: admin.publicKey(),
    STELLAR_ADMIN_SECRET: admin.secret(),
  });
  const enabled = request(validBody({ network: 'mainnet', operation: 'evil_operation' }));
  await handler(enabled.request, enabled.response);
  assert.equal(enabled.sent.status, 400);
  assert.equal((enabled.sent.body as any).error, 'Unknown operation');
  assert.partialDeepStrictEqual(lastAudit(), {
    network: 'mainnet',
    reason: 'unknown_operation',
    success: false,
  });
  assert.equal(mockGetAccount.mock.callCount(), 0);
});

test('local and shared rate limits both gate authenticated signing attempts', async () => {
  localAllowed = false;
  const local = request(validBody());
  await handler(local.request, local.response);
  assert.equal(local.sent.status, 429);
  assert.equal(mockCheckSharedRateLimit.mock.callCount(), 0);
  assert.partialDeepStrictEqual(lastAudit(), {
    success: false,
    reason: 'local_rate_limited',
    statusCode: 429,
  });

  mockWriteAudit.mock.resetCalls();
  localAllowed = true;
  sharedAllowed = false;
  const shared = request(validBody());
  await handler(shared.request, shared.response);
  assert.equal(shared.sent.status, 429);
  assert.equal(mockCheckRateLimit.mock.callCount(), 2);
  assert.equal(mockCheckSharedRateLimit.mock.callCount(), 1);
  assert.partialDeepStrictEqual(lastAudit(), {
    success: false,
    reason: 'shared_rate_limited',
    statusCode: 429,
  });
});

test('missing signing key returns a safe server error and is audited without secrets', async () => {
  applyEnv({ VENDOR_SECRET: undefined, STELLAR_ADMIN_SECRET: undefined });
  const { request: req, response, sent } = request(validBody());
  await handler(req, response);
  assert.equal(sent.status, 500);
  assert.equal((sent.body as any).error, 'Server configuration error');
  assert.partialDeepStrictEqual(lastAudit(), {
    success: false,
    reason: 'missing_or_invalid_signing_key',
    statusCode: 500,
    network: 'testnet',
  });
  assert.ok(!auditJson().includes(BASELINE_ENV.INTERNAL_API_KEY));
  assert.ok(!auditJson().includes(BASELINE_ENV.VENDOR_SECRET));
});

test('audit failures are best-effort and never prevent the response', async () => {
  mockWriteAudit.mock.mockImplementation(async () => {
    throw new Error('Firestore unavailable');
  });
  const { request: req, response, sent } = request(validBody({ network: 'mainnet' }));
  await handler(req, response);
  assert.equal(sent.status, 403);
  assert.equal((sent.body as any).error, 'Network mismatch');
  assert.ok(consoleErrors.some((line) =>
    line.includes('[SignAndSubmit] Audit write failed:') && line.includes('Firestore unavailable')));
});

test('successful signing emits complete audit fields without secrets or signed envelopes', async () => {
  let preparedTransaction: sdk.Transaction | undefined;
  mockGetAccount.mock.mockImplementation(async () => new sdk.Account(vendor.publicKey(), '1'));
  mockSimulate.mock.mockImplementation(async () => ({}));
  mockPrepare.mock.mockImplementation(async (transaction: sdk.Transaction) => {
    preparedTransaction = transaction;
    return transaction;
  });
  mockSend.mock.mockImplementation(async (transaction: sdk.Transaction) => ({
    status: 'PENDING',
    hash: Buffer.from(transaction.hash()).toString('hex'),
  }));
  mockGetTransaction.mock.mockImplementation(async () => ({ status: 'SUCCESS' }));

  const { request: req, response, sent } = request(validBody({ pdfHash: 'AB'.repeat(32) }));
  await handler(req, response);

  assert.equal(sent.status, 200);
  const body = sent.body as Record<string, any>;
  assert.equal(body.success, true);
  assert.equal(typeof body.txHash, 'string');
  assert.equal(body.explorerUrl, `https://stellar.expert/explorer/testnet/tx/${body.txHash}`);
  assert.partialDeepStrictEqual(lastAudit(), {
    event: 'sign-and-submit',
    action: 'sign_and_submit',
    actor: 'internal-api-key',
    operation: 'store_proposal',
    proposalId: 'proposal-1',
    pdfHash: 'ab'.repeat(32),
    hash: 'ab'.repeat(32),
    network: 'testnet',
    requestedNetwork: null,
    success: true,
    status: 'success',
    statusCode: 200,
    txHash: body.txHash,
  });
  assert.equal(typeof lastAudit().timestamp, 'string');

  const serialized = auditJson();
  assert.ok(!serialized.includes(BASELINE_ENV.INTERNAL_API_KEY));
  assert.ok(!serialized.includes(BASELINE_ENV.VENDOR_SECRET));
  assert.ok(preparedTransaction);
  assert.ok(!serialized.includes(preparedTransaction!.toXDR()));
  assert.ok(!serialized.toLowerCase().includes('envelope'));
  assert.ok(!serialized.toLowerCase().includes('xdr'));
});
