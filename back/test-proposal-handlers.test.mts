import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { beforeEach, mock, test } from 'node:test';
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

const LEGACY = 'CBUTZRV7YSJAYQTVSP3NSEDW3URRVCH3WDJQOXYASYQRNZFSLSIGROU5';
const signer = sdk.Keypair.random();

function contractId(seed: number): string {
  return sdk.StrKey.encodeContract(Buffer.alloc(32, seed));
}

const MANAGED_ENV_KEYS = [
  'STELLAR_NETWORK',
  'STELLAR_HORIZON_URL',
  'STELLAR_SOROBAN_RPC_URL',
  'STELLAR_NETWORK_PASSPHRASE',
  'STELLAR_EXPLORER_BASE',
  'USDC_ISSUER',
  'USDC_CONTRACT_ID',
  'PROPOSAL_REGISTRY_CONTRACT',
  'PAYMENT_SPLITTER_CONTRACT',
  'AGENT_REGISTRY_CONTRACT',
  'VENDOR_PUBLIC',
  'VENDOR_SECRET',
  'STELLAR_ADMIN_PUBLIC',
  'STELLAR_ADMIN_SECRET',
] as const;

const originalEnv: Record<string, string | undefined> = {};
for (const key of MANAGED_ENV_KEYS) originalEnv[key] = process.env[key];

const BASELINE_ENV: Record<string, string> = {
  STELLAR_NETWORK: 'testnet',
  VENDOR_PUBLIC: signer.publicKey(),
  VENDOR_SECRET: signer.secret(),
};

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

type Data = Record<string, unknown>;

let proposals: Record<string, Data> = {};
let whereDocs: Array<{ id: string; data: Data }> = [];

const mockGetDb = mock.fn(() => ({
  collection: (_name: string) => ({
    doc: (id: string) => ({
      get: async () => {
        const data = proposals[id];
        return { id, exists: !!data, data: () => data };
      },
    }),
    where: (_field: string, _op: string, _value: unknown) => ({
      limit: (_n: number) => ({
        get: async () => ({
          empty: whereDocs.length === 0,
          docs: whereDocs.map((entry) => ({ id: entry.id, data: () => entry.data })),
        }),
      }),
    }),
  }),
}));

mock.module('./api/_lib/firebaseAdmin.ts', {
  namedExports: { getFirebaseAdminDb: mockGetDb },
});
mock.module('./api/_lib/security.ts', {
  namedExports: {
    applyCors: () => {},
    checkRateLimit: () => true,
    checkSharedRateLimit: async () => true,
    requireJsonBody: () => true,
    requireInternalApiKey: () => true,
    verifyFirebaseIdToken: async () => ({ uid: 'staff-1', role: 'admin' }),
    PRIVILEGED_ROLES: ['admin', 'salesRep'],
  },
});

const mockGetAccount = mock.method(sdk.rpc.Server.prototype, 'getAccount', async (address: string) => {
  throw new Error(`Unexpected getAccount(${address})`);
});
const mockSimulate = mock.method(sdk.rpc.Server.prototype, 'simulateTransaction', async () => {
  throw new Error('Unexpected simulateTransaction');
});
const mockPrepare = mock.method(sdk.rpc.Server.prototype, 'prepareTransaction', async () => {
  throw new Error('Unexpected prepareTransaction');
});
const mockSend = mock.method(sdk.rpc.Server.prototype, 'sendTransaction', async () => {
  throw new Error('Unexpected sendTransaction');
});
const mockGetTransaction = mock.method(sdk.rpc.Server.prototype, 'getTransaction', async () => {
  throw new Error('Unexpected getTransaction');
});

const warnings: string[] = [];
const errors: string[] = [];
mock.method(console, 'warn', (...args: unknown[]) => {
  warnings.push(args.map(String).join(' '));
});
mock.method(console, 'error', (...args: unknown[]) => {
  errors.push(args.map(String).join(' '));
});

applyEnv();
const { proposalClientRef } = await import('./api/_lib/proposalContract.ts');
const anchorHandler = (await import('./handlers/anchor-proposal.ts')).default;
const verifyHandler = (await import('./handlers/verify-proposal.ts')).default;

function simulationSuccess(retval: sdk.xdr.ScVal) {
  return {
    id: 'fixture',
    latestLedger: 1,
    events: [],
    _parsed: true,
    minResourceFee: '0',
    transactionData: new sdk.SorobanDataBuilder(),
    result: { auth: [], retval },
  };
}

function optionWrapped(value: sdk.xdr.ScVal): sdk.xdr.ScVal {
  return sdk.xdr.ScVal.scvVec([value]);
}

function invokedContract(tx: sdk.Transaction) {
  const body = tx.toEnvelope().v1.tx.operations[0].body;
  if (body.type !== 'invokeHostFunction') throw new Error('Expected a contract invocation');
  const fn = body.invokeHostFunctionOp.hostFunction;
  if (fn.type !== 'hostFunctionTypeInvokeContract') throw new Error('Expected a contract call');
  return {
    contractId: sdk.Address.fromScAddress(fn.invokeContract.contractAddress).toString(),
    name: fn.invokeContract.functionName.toString(),
    args: fn.invokeContract.args.map(sdk.scValToNative),
  };
}

async function withoutSleep<T>(fn: () => Promise<T>): Promise<T> {
  const original = globalThis.setTimeout;
  globalThis.setTimeout = ((callback: (...args: unknown[]) => void) => {
    callback();
    return 0;
  }) as typeof setTimeout;
  try {
    return await fn();
  } finally {
    globalThis.setTimeout = original;
  }
}

beforeEach(() => {
  applyEnv();
  proposals = {};
  whereDocs = [];
  warnings.length = 0;
  errors.length = 0;
  mockGetAccount.mock.resetCalls();
  mockSimulate.mock.resetCalls();
  mockPrepare.mock.resetCalls();
  mockSend.mock.resetCalls();
  mockGetTransaction.mock.resetCalls();
  mockGetAccount.mock.mockImplementation(async (address: string) => new sdk.Account(address, '1'));
  mockSimulate.mock.mockImplementation(async () => {
    throw new Error('Unexpected simulateTransaction');
  });
  mockPrepare.mock.mockImplementation(async (transaction: sdk.Transaction) => {
    throw new Error('Unexpected prepareTransaction');
  });
  mockSend.mock.mockImplementation(async () => {
    throw new Error('Unexpected sendTransaction');
  });
  mockGetTransaction.mock.mockImplementation(async () => {
    throw new Error('Unexpected getTransaction');
  });
});

async function runAnchor(body: Record<string, unknown>) {
  let prepared: sdk.Transaction | undefined;
  mockSimulate.mock.mockImplementation(async () => ({}));
  mockPrepare.mock.mockImplementation(async (transaction: sdk.Transaction) => {
    prepared = transaction;
    return transaction;
  });
  mockSend.mock.mockImplementation(async (transaction: sdk.Transaction) => ({
    status: 'PENDING',
    hash: Buffer.from(transaction.hash()).toString('hex'),
  }));
  mockGetTransaction.mock.mockImplementation(async () => ({ status: 'SUCCESS' }));

  const { request, response, sent } = createRequest({
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: 'Bearer staff-token' },
    body,
  });
  await withoutSleep(() => anchorHandler(request, response));
  return { sent, prepared };
}

test('anchor-proposal falls back to the legacy testnet registry with a hashed client reference when unset', async () => {
  const hash = 'ab'.repeat(32);
  proposals = {
    'prop-legacy': { pdfHash: hash, amount: 1.25, clientEmail: 'client@example.com' },
  };

  const { sent, prepared } = await runAnchor({ proposalId: 'prop-legacy', pdfHash: hash });

  assert.equal(sent.status, 200);
  assert.partialDeepStrictEqual(sent.body, {
    success: true,
    status: 'SUCCESS',
    contractId: LEGACY,
    registryKind: 'legacy',
  });
  assert.ok(prepared);
  const invocation = invokedContract(prepared!);
  assert.equal(invocation.contractId, LEGACY);
  assert.equal(invocation.name, 'store_proposal');
  assert.equal(invocation.args.length, 4);
  assert.equal(invocation.args[0], 'prop-legacy');
  assert.equal(invocation.args[1], proposalClientRef('prop-legacy'));
  assert.match(invocation.args[1], /^[a-f0-9]{64}$/);
  assert.equal(Buffer.from(invocation.args[2]).toString('hex'), hash);
  assert.equal(invocation.args[3], 12_500_000n);
  const serializedArgs = JSON.stringify(invocation.args, (_key, value) =>
    typeof value === 'bigint' ? value.toString() : value);
  assert.ok(!serializedArgs.includes('client@example.com'));
  assert.ok(!serializedArgs.includes('@'));
  assert.ok(warnings.some((line) =>
    line.includes('[AnchorProposal] Using legacy testnet ProposalRegistry') &&
    line.includes(LEGACY) &&
    line.includes('PROPOSAL_REGISTRY_CONTRACT unset')));
});

test('anchor-proposal keeps the configured current registry 5-arg call unchanged', async () => {
  const current = contractId(51);
  applyEnv({ PROPOSAL_REGISTRY_CONTRACT: current });
  const hash = 'cd'.repeat(32);
  proposals = { 'prop-current': { pdfHash: hash, amount: 2 } };

  const { sent, prepared } = await runAnchor({ proposalId: 'prop-current', pdfHash: hash });

  assert.equal(sent.status, 200);
  assert.partialDeepStrictEqual(sent.body, {
    success: true,
    contractId: current,
    registryKind: 'current',
  });
  assert.ok(prepared);
  const invocation = invokedContract(prepared!);
  assert.equal(invocation.contractId, current);
  assert.equal(invocation.name, 'store_proposal');
  assert.equal(invocation.args.length, 5);
  assert.equal(invocation.args[0], signer.publicKey());
  assert.equal(invocation.args[1], 'prop-current');
  assert.equal(invocation.args[2], proposalClientRef('prop-current'));
  assert.equal(invocation.args[3] && Buffer.from(invocation.args[3]).toString('hex'), hash);
  assert.equal(invocation.args[4], 20_000_000n);
  assert.ok(!warnings.some((line) => line.includes('Using legacy testnet ProposalRegistry')));
});

test('anchor-proposal rejects mainnet without a current registry and never falls back to legacy', async () => {
  for (const registry of [undefined, LEGACY]) {
    applyEnv({ STELLAR_NETWORK: 'mainnet', PROPOSAL_REGISTRY_CONTRACT: registry });
    const { sent, prepared } = await runAnchor({ proposalId: 'prop-mainnet', pdfHash: 'ef'.repeat(32) });
    assert.equal(sent.status, 503);
    assert.partialDeepStrictEqual(sent.body, {
      success: false,
      code: 'proposal_registry_unavailable',
    });
    assert.equal(prepared, undefined);
  }
});

test('verify-proposal reads the legacy Option-wrapped proposal and returns normalized status', async () => {
  const hash = '12'.repeat(32);
  const txHash = '34'.repeat(32);
  whereDocs = [{
    id: 'prop-verify',
    data: { pdfHash: hash, anchorTxHash: txHash, anchoredAt: '2026-12-18T10:00:00.000Z' },
  }];
  let simulated: sdk.Transaction | undefined;
  mockSimulate.mock.mockImplementation(async (transaction: sdk.Transaction) => {
    simulated = transaction;
    const proposal = sdk.nativeToScVal({
      amount: 12_500_000n,
      client_email: proposalClientRef('prop-verify'),
      created_at: 1_700_000_000n,
      id: 'prop-verify',
      pdf_hash: Buffer.from(hash, 'hex'),
      status: 'pending',
    });
    return simulationSuccess(optionWrapped(proposal));
  });

  const { request, response, sent } = createRequest({
    method: 'GET',
    url: `/api/verify-proposal?hash=${hash}`,
    query: { hash },
    headers: {},
  });
  await verifyHandler(request, response);

  assert.equal(sent.status, 200);
  assert.partialDeepStrictEqual(sent.body, {
    status: 'verified',
    documentHash: hash,
    anchorTxHash: txHash,
    contractId: LEGACY,
    contractVerified: true,
    contractStatus: 'pending',
  });
  assert.ok(simulated);
  const call = invokedContract(simulated!);
  assert.equal(call.contractId, LEGACY);
  assert.equal(call.name, 'get_proposal');
  assert.deepEqual(call.args, ['prop-verify']);
});

test('verify-proposal reads a configured current registry enum status', async () => {
  const current = contractId(52);
  applyEnv({ PROPOSAL_REGISTRY_CONTRACT: current });
  const hash = '56'.repeat(32);
  const txHash = '78'.repeat(32);
  whereDocs = [{
    id: 'prop-current-verify',
    data: { pdfHash: hash, anchorTxHash: txHash, anchoredAt: '2026-12-18T10:00:00.000Z' },
  }];
  const simulatedContracts: string[] = [];
  mockSimulate.mock.mockImplementation(async (transaction: sdk.Transaction) => {
    const call = invokedContract(transaction);
    simulatedContracts.push(call.contractId);
    const proposal = sdk.xdr.ScVal.scvMap([
      new sdk.xdr.ScMapEntry({
        key: sdk.xdr.ScVal.scvSymbol('pdf_hash'),
        val: sdk.nativeToScVal(Buffer.from(hash, 'hex'), { type: 'bytes' }),
      }),
      new sdk.xdr.ScMapEntry({
        key: sdk.xdr.ScVal.scvSymbol('status'),
        val: sdk.xdr.ScVal.scvVec([sdk.xdr.ScVal.scvSymbol('Accepted')]),
      }),
    ]);
    return simulationSuccess(optionWrapped(proposal));
  });

  const { request, response, sent } = createRequest({
    method: 'GET',
    url: `/api/verify-proposal?hash=${hash}`,
    query: { hash },
    headers: {},
  });
  await verifyHandler(request, response);

  assert.equal(sent.status, 200);
  assert.partialDeepStrictEqual(sent.body, {
    status: 'verified',
    documentHash: hash,
    contractId: current,
    contractVerified: true,
    contractStatus: 'accepted',
  });
  assert.equal(simulatedContracts[0], current);
});

test('verify-proposal returns proposal_registry_unavailable on mainnet without a current registry', async () => {
  applyEnv({ STELLAR_NETWORK: 'mainnet', PROPOSAL_REGISTRY_CONTRACT: LEGACY });
  const { request, response, sent } = createRequest({
    method: 'GET',
    url: `/api/verify-proposal?hash=${'ab'.repeat(32)}`,
    query: { hash: 'ab'.repeat(32) },
    headers: {},
  });
  await verifyHandler(request, response);
  assert.equal(sent.status, 503);
  assert.partialDeepStrictEqual(sent.body, {
    code: 'proposal_registry_unavailable',
  });
  assert.equal(mockSimulate.mock.callCount(), 0);
});
