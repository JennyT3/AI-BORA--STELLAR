import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { before, beforeEach, mock, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import * as sdk from '@stellar/stellar-sdk';
import { createRequest } from './test-support/http.ts';
import { memoDocumentId, paymentMemo } from './api/_lib/memoVerification.ts';

// Vercel resolves these imports during compilation. For Node's TypeScript
// runner, resolve the emitted .js specifiers to their source files.
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (context.parentURL?.startsWith('file:') && specifier.startsWith('.') && specifier.endsWith('.js')) {
      const source = new URL(specifier.replace(/\.js$/, '.ts'), context.parentURL);
      if (existsSync(fileURLToPath(source))) return nextResolve(source.href, context);
    }
    return nextResolve(specifier, context);
  },
});

const mockDeleteField = Symbol('delete-field');
const mockGetDb = mock.fn();
let session: { uid: string; role: string } | null;
function unexpectedNetworkCall() {
  throw new Error('The fixture must supply a response for Stellar requests');
}
const mockHorizonSubmit = mock.method(sdk.Horizon.Server.prototype, 'submitTransaction', unexpectedNetworkCall);
const mockHorizonRecord = mock.fn();
mock.method(sdk.Horizon.Server.prototype, 'transactions', () => ({
  transaction: (hash: string) => ({ call: () => mockHorizonRecord(hash) }),
}));
mock.method(sdk.rpc.Server.prototype, 'getAccount', async (address: string) => new sdk.Account(address, '2'));
const mockLatestLedger = mock.method(sdk.rpc.Server.prototype, 'getLatestLedger', unexpectedNetworkCall);
const mockPrepareSplit = mock.method(sdk.rpc.Server.prototype, 'prepareTransaction', unexpectedNetworkCall);
const mockSendSplit = mock.method(sdk.rpc.Server.prototype, 'sendTransaction', unexpectedNetworkCall);
const mockGetSplit = mock.method(sdk.rpc.Server.prototype, 'getTransaction', unexpectedNetworkCall);
const mockContractInstance = mock.method(sdk.rpc.Server.prototype, 'getContractInstance', unexpectedNetworkCall);
const mockContractWasm = mock.method(sdk.rpc.Server.prototype, 'getContractWasmByHash', unexpectedNetworkCall);
const mockFetch = mock.method(globalThis, 'fetch', unexpectedNetworkCall);

mock.module('firebase-admin/firestore', { namedExports: { FieldValue: { delete: () => mockDeleteField } } });
mock.module('./api/_lib/firebaseAdmin.ts', { namedExports: { getFirebaseAdminDb: mockGetDb } });
mock.module('./api/_lib/security.ts', { namedExports: {
  applyCors: () => {},
  checkRateLimit: () => true,
  checkSharedRateLimit: async () => true,
  requireJsonBody: () => true,
  verifyFirebaseIdToken: async () => session,
} });
mock.module('./services/pollar.ts', { namedExports: {
  isPollarConfigured: () => false,
  registerPollarUser: () => { throw new Error('The fixture supplies a collaborator wallet'); },
} });

type Data = Record<string, unknown>;

function firestoreFixture(seed: Record<string, Data> = {}) {
  const rows = new Map(Object.entries(seed).map(([path, data]) => [path, { data, version: 1 }]));
  const commits: string[][] = [];

  function create(path: string, data: Data) {
    if (rows.has(path)) throw Object.assign(new Error('Document exists'), { code: 6 });
    rows.set(path, { data, version: 1 });
  }

  function update(path: string, patch: Data) {
    const current = rows.get(path);
    if (!current) throw new Error(`Missing document ${path}`);
    const data = { ...current.data };
    for (const [key, value] of Object.entries(patch)) {
      if (value === mockDeleteField) delete data[key];
      else data[key] = value;
    }
    rows.set(path, { data, version: current.version + 1 });
  }

  function ref(path: string) {
    return {
      path,
      get: async () => snapshot(path),
      create: async (data: Data) => create(path, data),
      update: async (data: Data) => update(path, data),
    };
  }

  function snapshot(path: string) {
    const row = rows.get(path);
    return {
      id: path.split('/').at(-1),
      ref: ref(path),
      exists: !!row,
      data: () => row?.data,
      get: (key: string) => key.split('.').reduce<unknown>((value, part) => (value as Data)?.[part], row?.data),
      updateTime: row ? { version: row.version, isEqual: (other: { version: number }) => row.version === other.version } : undefined,
    };
  }

  return {
    commits,
    collection: (name: string) => ({ doc: (id: string) => ref(`${name}/${id}`) }),
    data: (path: string) => rows.get(path)?.data,
    async runTransaction<T>(callback: (transaction: {
      get: (doc: ReturnType<typeof ref>) => ReturnType<typeof snapshot>;
      create: (doc: ReturnType<typeof ref>, data: Data) => void;
      update: (doc: ReturnType<typeof ref>, data: Data) => void;
    }) => Promise<T>) {
      const writes: Array<{ path: string; apply: () => void }> = [];
      const result = await callback({
        get: (doc) => snapshot(doc.path),
        create: (doc, data) => { writes.push({ path: doc.path, apply: () => create(doc.path, data) }); },
        update: (doc, data) => { writes.push({ path: doc.path, apply: () => update(doc.path, data) }); },
      });
      for (const write of writes) write.apply();
      commits.push(writes.map(({ path }) => path));
      return result;
    },
  };
}

const vendor = sdk.Keypair.random();
const payer = sdk.Keypair.random();
const issuer = sdk.Keypair.random().publicKey();
const collaborator = sdk.Keypair.random().publicKey();
const splitter = sdk.StrKey.encodeContract(Buffer.alloc(32, 1));
const token = new sdk.Asset('USDC', issuer).contractId(sdk.Networks.TESTNET);
let settleInvoice: typeof import('./api/stellar-pay.ts').default;
let verifyAgentPayment: typeof import('./handlers/verify-payment.ts').default;

// XDR ABI entries extracted from the repo-compiled PaymentSplitter Wasm.
const ATOMIC_SPEC = 'AAAAAAAAAERSZWdpc3RlciBhbmQgZGlzdHJpYnV0ZSBhIHBheW1lbnQgaW4gb25lIGF0b21pYyBjb250cmFjdCBpbnZvY2F0aW9uLgAAABhjcmVhdGVfYW5kX2V4ZWN1dGVfc3BsaXQAAAAGAAAAAAAAAAVhZG1pbgAAAAAAABMAAAAAAAAAAmlkAAAAAAAQAAAAAAAAAAx0b3RhbF9hbW91bnQAAAALAAAAAAAAAA50b2tlbl9jb250cmFjdAAAAAAAEwAAAAAAAAANYWRtaW5fYWRkcmVzcwAAAAAAABMAAAAAAAAAFGNvbGxhYm9yYXRvcl9hZGRyZXNzAAAAEwAAAAEAAAPtAAAAAgAAAAsAAAAL';
const LEGACY_SPEC = 'AAAAAAAAAEJDcmVhdGUgYSBwYXltZW50IHJlY29yZC4gQW1vdW50cyBhcmUgaW4gdGhlIHRva2VuJ3Mgc21hbGxlc3QgdW5pdC4AAAAAAA5jcmVhdGVfcGF5bWVudAAAAAAABgAAAAAAAAAFYWRtaW4AAAAAAAATAAAAAAAAAAJpZAAAAAAAEAAAAAAAAAAMdG90YWxfYW1vdW50AAAACwAAAAAAAAAOdG9rZW5fY29udHJhY3QAAAAAABMAAAAAAAAADWFkbWluX2FkZHJlc3MAAAAAAAATAAAAAAAAABRjb2xsYWJvcmF0b3JfYWRkcmVzcwAAABMAAAABAAAAEA==';

function wasmWithSpec(spec: string) {
  const sectionName = Buffer.from('contractspecv0');
  const section = Buffer.concat([Buffer.from([sectionName.length]), sectionName, Buffer.from(spec, 'base64')]);
  const size = [];
  for (let value = section.length; value; value >>= 7) {
    size.push((value & 0x7f) | (value >= 128 ? 0x80 : 0));
  }
  const header = Buffer.from([0, 97, 115, 109, 1, 0, 0, 0, 0, ...size]);
  return Buffer.concat([header, section]);
}

function contractInstance(id: string, admin = vendor.publicKey()) {
  if (id === token) return new sdk.xdr.ScContractInstance({
    executable: sdk.xdr.ContractExecutable.contractExecutableStellarAsset(), storage: null,
  });
  return new sdk.xdr.ScContractInstance({
    executable: sdk.xdr.ContractExecutable.contractExecutableWasm(new sdk.xdr.Hash(Buffer.alloc(32, 1))),
    storage: [new sdk.xdr.ScMapEntry({
      key: sdk.xdr.ScVal.scvVec([sdk.nativeToScVal('Admin', { type: 'symbol' })]),
      val: new sdk.Address(admin).toScVal(),
    })],
  });
}

before(async () => {
  Object.assign(process.env, {
    VENDOR_PUBLIC: vendor.publicKey(),
    VENDOR_SECRET: vendor.secret(),
    USDC_ISSUER: issuer,
    PAYMENT_SPLITTER_CONTRACT: splitter,
    USDC_CONTRACT_ID: token,
  });
  settleInvoice = (await import('./api/stellar-pay.ts')).default;
  verifyAgentPayment = (await import('./handlers/verify-payment.ts')).default;
});

beforeEach(() => {
  session = { uid: 'client:client-1', role: 'client' };
  mockLatestLedger.mock.mockImplementation(async () => ({ sequence: 100 }));
  mockContractInstance.mock.mockImplementation(async id => contractInstance(String(id)));
  mockContractWasm.mock.mockImplementation(async () => wasmWithSpec(ATOMIC_SPEC));
  mockFetch.mock.mockImplementation(unexpectedNetworkCall);
});

function signedPayment(asset: sdk.Asset, amount: string, memo: Buffer) {
  const tx = new sdk.TransactionBuilder(new sdk.Account(payer.publicKey(), '1'), {
    fee: '100',
    networkPassphrase: sdk.Networks.TESTNET,
  }).addOperation(sdk.Operation.payment({ asset, amount, destination: vendor.publicKey() }))
    .addMemo(sdk.Memo.hash(memo))
    .setTimeout(60)
    .build();
  tx.sign(payer);
  return tx;
}

test('claims and settles a USDC invoice, then submits one atomic 70/30 split', async () => {
  const invoiceId = 'inv-1';
  const memo = paymentMemo(`AI-BORA:invoice:${invoiceId}`);
  const memoPath = `used_memos/${memoDocumentId(memo)}`;
  const invoicePath = `invoices/${invoiceId}`;
  const tx = signedPayment(new sdk.Asset('USDC', issuer), '12.5000000', memo);
  const txHash = Buffer.from(tx.hash()).toString('hex');
  const db = firestoreFixture({
    [invoicePath]: { clientId: 'client-1', status: 'pending', totalAmount: 12.5, taskId: 'task-1', collaboratorAddress: collaborator },
    'payment_links/link-1': { invoiceId, clientId: 'client-1', status: 'pending' },
    'tasks/task-1': { clientId: 'client-1', status: 'approved' },
  });
  mockGetDb.mock.mockImplementation(() => db);
  const read = createRequest({ method: 'GET', query: { paymentLinkId: 'link-1' } });
  await settleInvoice(read.request, read.response);
  assert.equal(read.sent.status, 200);
  const specReads = mockContractWasm.mock.callCount();
  assert.equal(specReads, 1);
  mockHorizonSubmit.mock.mockImplementation(async (payment: sdk.Transaction) => {
    assert.equal(Buffer.from(payment.hash()).toString('hex'), txHash);
    assert.partialDeepStrictEqual(db.data(memoPath), { invoiceId, txHash, status: 'confirming' });
    assert.partialDeepStrictEqual(db.data(invoicePath), {
      paymentAttempt: { txHash, splitConfig: { vendor: vendor.publicKey(), contractId: splitter, tokenContractId: token } },
    });
    return { hash: txHash };
  });
  mockPrepareSplit.mock.mockImplementation(async (transaction: sdk.Transaction) => {
    assert.equal(db.data(memoPath)?.status, 'paid');
    assert.partialDeepStrictEqual(db.data(invoicePath), { status: 'paid', paymentTxHash: txHash });
    const body = transaction.toEnvelope().v1.tx.operations[0].body;
    if (body.type !== 'invokeHostFunction') throw new Error('Expected a split contract invocation');
    const fn = body.invokeHostFunctionOp.hostFunction;
    if (fn.type !== 'hostFunctionTypeInvokeContract') throw new Error('Expected a split function');
    assert.equal(transaction.operations.length, 1);
    assert.equal(fn.invokeContract.functionName.toString(), 'create_and_execute_split');
    assert.deepEqual(fn.invokeContract.args.map(sdk.scValToNative), [
      vendor.publicKey(), invoiceId, 125000000n, token, vendor.publicKey(), collaborator,
    ]);
    return transaction;
  });
  mockSendSplit.mock.mockImplementation(async (transaction: sdk.Transaction) => {
    const hash = Buffer.from(transaction.hash()).toString('hex');
    assert.equal(db.data(invoicePath)?.splitAttemptTxHash, hash);
    assert.equal(db.data('invoice_split_jobs/inv-1')?.attempt?.envelope, transaction.toXDR());
    return { status: 'PENDING', hash };
  });
  mockGetSplit.mock.mockImplementation(async () => ({ status: 'SUCCESS' }));

  const { request, response, sent } = createRequest({
    body: { paymentLinkId: 'link-1', clientAddress: payer.publicKey(), txSignedXdr: tx.toXDR() },
  });
  await settleInvoice(request, response);

  const splitTxHash = mockGetSplit.mock.calls[0]?.arguments[0];
  assert.match(splitTxHash, /^[a-f0-9]{64}$/);
  assert.partialDeepStrictEqual(sent, { status: 200, body: { status: 'paid', txHash, splitTxHash, splitStatus: 'succeeded' } });
  assert.equal(db.data(invoicePath)?.paymentAttempt, undefined);
  assert.equal(db.data('payment_links/link-1')?.status, 'paid');
  assert.equal(db.data('tasks/task-1')?.status, 'paid');
  assert.deepEqual(db.commits.slice(0, 2), [
    [memoPath, invoicePath],
    ['invoice_split_jobs/inv-1', invoicePath, memoPath, 'payment_links/link-1', 'tasks/task-1'],
  ]);
  assert.equal(mockHorizonSubmit.mock.callCount(), 1);
  assert.equal(mockSendSplit.mock.callCount(), 1);
  assert.equal(mockContractWasm.mock.callCount(), specReads);
});

async function checkoutWithConfig(name: string, config: Record<string, string | undefined>) {
  const original = Object.fromEntries(Object.keys(config).map(key => [key, process.env[key]]));
  function set(values: Record<string, string | undefined>) {
    for (const [key, value] of Object.entries(values)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
  try {
    set(config);
    const { default: handler } = await import(`./api/stellar-pay.ts?fixture=${name}`);
    return handler as typeof settleInvoice;
  } finally {
    set(original);
  }
}

test('blocks a collaborator invoice before accepting a deposit if the deployed ABI lacks atomic splitting', async () => {
  const legacy = sdk.StrKey.encodeContract(Buffer.alloc(32, 3));
  const handler = await checkoutWithConfig('legacy-abi', { PAYMENT_SPLITTER_CONTRACT: legacy });
  mockContractWasm.mock.mockImplementation(async () => wasmWithSpec(LEGACY_SPEC));
  const invoiceId = 'legacy-abi-invoice';
  const db = firestoreFixture({
    [`invoices/${invoiceId}`]: { clientId: 'client-1', status: 'pending', totalAmount: 12.5, collaboratorAddress: collaborator },
    'payment_links/link-1': { invoiceId, clientId: 'client-1', status: 'pending' },
  });
  mockGetDb.mock.mockImplementation(() => db);

  const reads = mockContractWasm.mock.callCount();
  const checkout = createRequest({ method: 'GET', query: { paymentLinkId: 'link-1' } });
  await handler(checkout.request, checkout.response);
  assert.partialDeepStrictEqual(checkout.sent, { status: 503, body: { code: 'split_unavailable' } });

  const tx = signedPayment(new sdk.Asset('USDC', issuer), '12.5000000', paymentMemo(`AI-BORA:invoice:${invoiceId}`));
  const submission = createRequest({ body: { paymentLinkId: 'link-1', clientAddress: payer.publicKey(), txSignedXdr: tx.toXDR() } });
  const sends = mockHorizonSubmit.mock.callCount();
  await handler(submission.request, submission.response);
  assert.partialDeepStrictEqual(submission.sent, { status: 503, body: { code: 'split_unavailable' } });
  assert.equal(mockHorizonSubmit.mock.callCount(), sends);
  assert.equal(mockContractWasm.mock.callCount(), reads + 1);
  assert.deepEqual(db.commits, []);
});

test('validates signer, canonical token and deployed admin before offering collaborator checkout', async () => {
  const invoiceId = 'collaborator-preflight';
  mockGetDb.mock.mockImplementation(() => firestoreFixture({
    [`invoices/${invoiceId}`]: { clientId: 'client-1', status: 'pending', totalAmount: 12.5, collaboratorAddress: collaborator },
    'payment_links/link-1': { invoiceId, clientId: 'client-1', status: 'pending' },
  }));
  const otherContract = sdk.StrKey.encodeContract(Buffer.alloc(32, 4));
  mockContractInstance.mock.mockImplementation(async id => contractInstance(String(id), collaborator));
  const reads = mockContractInstance.mock.callCount();
  const specs = mockContractWasm.mock.callCount();
  for (const [name, config] of [
    ['missing-signer', { VENDOR_SECRET: undefined }],
    ['wrong-signer', { VENDOR_SECRET: payer.secret() }],
    ['wrong-token', { USDC_CONTRACT_ID: otherContract }],
    ['wrong-admin', { PAYMENT_SPLITTER_CONTRACT: otherContract }],
  ] as const) {
    const handler = await checkoutWithConfig(name, config);
    const checkout = createRequest({ method: 'GET', query: { paymentLinkId: 'link-1' } });
    await handler(checkout.request, checkout.response);
    assert.partialDeepStrictEqual(checkout.sent, { status: 503, body: { code: 'split_unavailable' } });
  }
  assert.equal(mockContractInstance.mock.callCount(), reads + 2);
  assert.equal(mockContractWasm.mock.callCount(), specs);
});

test('ordinary checkout and an existing split recovery bypass new-deposit checks', async () => {
  const handler = await checkoutWithConfig('no-split-configuration', {
    VENDOR_SECRET: undefined, PAYMENT_SPLITTER_CONTRACT: undefined, USDC_CONTRACT_ID: undefined,
  });
  const ordinary = 'invoices/ordinary-invoice';
  const legacy = 'invoices/legacy-paid-invoice';
  const legacySplitHash = '1'.repeat(64);
  const db = firestoreFixture({
    [ordinary]: { clientId: 'client-1', status: 'pending', totalAmount: 12.5 },
    'payment_links/link-1': { invoiceId: 'ordinary-invoice', clientId: 'client-1', status: 'pending' },
    [legacy]: { clientId: 'client-1', status: 'paid', splitStatus: 'pending', splitAttemptTxHash: legacySplitHash },
  });
  mockGetDb.mock.mockImplementation(() => db);
  const reads = mockContractInstance.mock.callCount();
  const checkout = createRequest({ method: 'GET', query: { paymentLinkId: 'link-1' } });
  await handler(checkout.request, checkout.response);
  assert.equal(checkout.sent.status, 200);
  const tx = signedPayment(new sdk.Asset('USDC', issuer), '12.5000000', paymentMemo('AI-BORA:invoice:ordinary-invoice'));
  mockHorizonSubmit.mock.mockImplementation(async () => ({ hash: Buffer.from(tx.hash()).toString('hex') }));
  const submission = createRequest({ body: { paymentLinkId: 'link-1', clientAddress: payer.publicKey(), txSignedXdr: tx.toXDR() } });
  await handler(submission.request, submission.response);
  assert.partialDeepStrictEqual(submission.sent, { status: 200, body: { status: 'paid', splitStatus: 'not_required' } });

  mockGetSplit.mock.mockImplementation(async () => ({ status: 'SUCCESS' }));
  const recovery = createRequest({ body: { action: 'check', invoiceId: 'legacy-paid-invoice' } });
  await handler(recovery.request, recovery.response);
  assert.partialDeepStrictEqual(recovery.sent, { status: 200, body: { splitStatus: 'succeeded', splitTxHash: legacySplitHash } });
  assert.equal(mockContractInstance.mock.callCount(), reads);
});

const recoveryInvoice = 'invoices/recovery-1';
const recoveryJob = 'invoice_split_jobs/recovery-1';
const depositHash = 'a'.repeat(64);

function recoveryFixture(job: Data = {}, invoice: Data = {}) {
  return firestoreFixture({
    [recoveryInvoice]: {
      clientId: 'client-1', status: 'paid', paymentTxHash: depositHash,
      totalAmount: 12.5, splitStatus: 'pending', splitContractId: splitter, ...invoice,
    },
    [recoveryJob]: {
      depositHash, vendor: vendor.publicKey(), contractId: splitter, tokenContractId: token,
      amountStroops: 125000000, collaboratorAddress: collaborator,
      collaboratorExternalId: '', collaboratorEmail: null, attempts: 0, ...job,
    },
  });
}

async function checkRecovery() {
  const { request, response, sent } = createRequest({ body: { action: 'check', invoiceId: 'recovery-1' } });
  await settleInvoice(request, response);
  assert.equal(sent.status, 200);
  return sent.body;
}

test('resumes an interrupted split and submits the persisted envelope after an uncertain send', async () => {
  const db = recoveryFixture({ lease: { id: 'interrupted-worker', expiresAt: Date.now() + 60_000 } });
  mockGetDb.mock.mockImplementation(() => db);
  mockPrepareSplit.mock.mockImplementation(async (tx: sdk.Transaction) => tx);
  const deposits = mockHorizonSubmit.mock.callCount();
  const prepared = mockPrepareSplit.mock.callCount();
  const sends = mockSendSplit.mock.callCount();
  const job = db.collection('invoice_split_jobs').doc('recovery-1');

  assert.partialDeepStrictEqual(await checkRecovery(), { status: 'paid', splitStatus: 'pending' });
  assert.equal(mockPrepareSplit.mock.callCount(), prepared);
  await job.update({ lease: { id: 'interrupted-worker', expiresAt: 0 } });

  let storedEnvelope = '';
  mockSendSplit.mock.mockImplementation(async (tx: sdk.Transaction) => {
    storedEnvelope = tx.toXDR();
    assert.equal(db.data(recoveryJob)?.attempt?.envelope, storedEnvelope);
    throw new Error('RPC submission outcome unknown');
  });
  assert.partialDeepStrictEqual(await checkRecovery(), { status: 'paid', splitStatus: 'pending' });
  const attempt = db.data(recoveryJob)?.attempt as Data;
  assert.equal(attempt.envelope, storedEnvelope);
  assert.equal(mockPrepareSplit.mock.callCount(), prepared + 1);

  await job.update({ attempt: { ...attempt, nextSubmissionAt: 0 } });
  let submitted = false;
  mockGetSplit.mock.mockImplementation(async () => submitted
    ? { status: 'SUCCESS' }
    : { status: 'NOT_FOUND', oldestLedger: 80, latestLedger: 105 });
  mockSendSplit.mock.mockImplementation(async (tx: sdk.Transaction) => {
    assert.equal(tx.toXDR(), storedEnvelope);
    submitted = true;
    return { status: 'PENDING' };
  });

  assert.partialDeepStrictEqual(await checkRecovery(), {
    status: 'paid', txHash: depositHash, splitStatus: 'succeeded', splitTxHash: attempt.txHash,
  });
  assert.equal(mockPrepareSplit.mock.callCount(), prepared + 1);
  assert.equal(mockSendSplit.mock.callCount(), sends + 2);
  assert.equal(mockHorizonSubmit.mock.callCount(), deposits);
});

test('only replaces an expired signed attempt if RPC history covers its valid ledger range', async () => {
  const txHash = 'b'.repeat(64);
  const expired = { txHash, envelope: 'expired', minLedger: 100, maxLedger: 124, expiresAt: 1, nextSubmissionAt: 0 };
  const job = { attempt: expired, attempts: 1, destination: { address: collaborator, pollar: false } };
  const sends = mockSendSplit.mock.callCount();
  const prepared = mockPrepareSplit.mock.callCount();
  const unseen = recoveryFixture(job, { splitAttemptTxHash: txHash });
  mockGetDb.mock.mockImplementation(() => unseen);
  mockGetSplit.mock.mockImplementation(async () => ({ status: 'NOT_FOUND', oldestLedger: 125, latestLedger: 145 }));

  assert.partialDeepStrictEqual(await checkRecovery(), { status: 'paid', splitStatus: 'failed' });
  assert.deepEqual(unseen.data(recoveryJob)?.attempt, expired);
  assert.equal(mockSendSplit.mock.callCount(), sends);

  const covered = recoveryFixture(job, { splitAttemptTxHash: txHash });
  mockGetDb.mock.mockImplementation(() => covered);
  mockGetSplit.mock.mockImplementation(async () => ({ status: 'NOT_FOUND', oldestLedger: 80, latestLedger: 145 }));
  assert.partialDeepStrictEqual(await checkRecovery(), { status: 'paid', splitStatus: 'pending' });
  assert.equal(covered.data(recoveryJob)?.attempt, undefined);
  assert.equal(mockSendSplit.mock.callCount(), sends);

  mockLatestLedger.mock.mockImplementation(async () => ({ sequence: 145 }));
  mockPrepareSplit.mock.mockImplementation(async (tx: sdk.Transaction) => tx);
  mockGetSplit.mock.mockImplementation(async () => ({ status: 'SUCCESS' }));
  mockSendSplit.mock.mockImplementation(async (tx: sdk.Transaction) => ({ status: 'PENDING', hash: tx.hash() }));
  assert.partialDeepStrictEqual(await checkRecovery(), { status: 'paid', splitStatus: 'succeeded' });
  assert.notEqual(covered.data(recoveryInvoice)?.splitTxHash, txHash);
  assert.equal(covered.data(recoveryInvoice)?.splitContractId, splitter);
  assert.equal(mockPrepareSplit.mock.callCount(), prepared + 1);
  assert.equal(mockSendSplit.mock.callCount(), sends + 1);
});

test('reconciles a legacy recorded split hash without rebuilding a payment', async () => {
  const txHash = 'c'.repeat(64);
  const db = firestoreFixture({
    [recoveryInvoice]: {
      clientId: 'client-1', status: 'paid', paymentTxHash: depositHash,
      splitStatus: 'pending', splitAttemptTxHash: txHash,
    },
  });
  mockGetDb.mock.mockImplementation(() => db);
  const sends = mockSendSplit.mock.callCount();
  mockGetSplit.mock.mockImplementation(async () => ({ status: 'NOT_FOUND' }));
  assert.partialDeepStrictEqual(await checkRecovery(), { status: 'paid', splitStatus: 'pending' });
  mockGetSplit.mock.mockImplementation(async () => ({ status: 'SUCCESS' }));
  assert.partialDeepStrictEqual(await checkRecovery(), { status: 'paid', splitStatus: 'succeeded', splitTxHash: txHash });
  assert.equal(mockSendSplit.mock.callCount(), sends);
  assert.equal(db.data(recoveryJob), undefined);
});

test('discloses checkout details only to the invoice owner or staff with the admin role', async () => {
  const invoiceId = 'inv-1';
  const db = firestoreFixture({
    'invoices/inv-1': { clientId: 'client-1', status: 'pending', totalAmount: 12.5 },
    'payment_links/link-1': { invoiceId, clientId: 'client-1', status: 'pending' },
  });
  mockGetDb.mock.mockImplementation(() => db);

  for (const [identity, expected] of [
    [null, 401],
    [{ uid: 'client:client-2', role: 'client' }, 403],
    [{ uid: 'staff', role: 'salesRep' }, 403],
    [{ uid: 'staff', role: 'admin' }, 200],
    [{ uid: 'client:client-1', role: 'client' }, 200],
  ] as const) {
    session = identity;
    const { request, response, sent } = createRequest({ method: 'GET', query: { paymentLinkId: 'link-1' } });
    await settleInvoice(request, response);
    assert.equal(sent.status, expected);
    if (expected === 200) assert.partialDeepStrictEqual(sent.body, { invoiceId, recipient: vendor.publicKey() });
  }
  assert.deepEqual(db.commits, []);
});

test('uses a Firestore-safe memo key and rejects an invoice memo mismatch before submission', async () => {
  const memo = Buffer.alloc(32, 255);
  assert.ok(memo.toString('base64').includes('/'));
  assert.match(memoDocumentId(memo), /^[a-f0-9]{64}$/);

  const db = firestoreFixture({
    'invoices/inv-2': { clientId: 'client-1', status: 'pending', totalAmount: 12.5 },
  });
  mockGetDb.mock.mockImplementation(() => db);
  const tx = signedPayment(new sdk.Asset('USDC', issuer), '12.5000000', memo);
  const { request, response, sent } = createRequest({
    body: { invoiceId: 'inv-2', clientAddress: payer.publicKey(), txSignedXdr: tx.toXDR() },
  });
  const submitted = mockHorizonSubmit.mock.callCount();
  await settleInvoice(request, response);
  assert.equal(sent.status, 422);
  assert.equal(mockHorizonSubmit.mock.callCount(), submitted);
  assert.deepEqual(db.commits, []);
});

function coinbaseQuote(amount: string) {
  return new Response(JSON.stringify({
    data: { amount, base: 'EUR', currency: 'USD' },
  }), { status: 200, headers: { 'Content-Type': 'application/json' } });
}

const eurInvoice = {
  clientId: 'client-1',
  status: 'pending',
  currency: 'EUR',
  totalAmount: 100,
  amountEUR: 100,
  amountUSDC: 110,
  exchangeRate: 1.1,
  rateTimestamp: '2026-12-18T10:00:00.000Z',
  rateSource: 'coinbase',
};

test('EUR invoices are quoted and charged in converted USDC, rejecting the unconverted amount', async () => {
  const invoiceId = 'eur-invoice-1';
  const memo = paymentMemo(`AI-BORA:invoice:${invoiceId}`);
  const db = firestoreFixture({
    [`invoices/${invoiceId}`]: eurInvoice,
    'payment_links/eur-link-1': { invoiceId, clientId: 'client-1', status: 'pending' },
  });
  mockGetDb.mock.mockImplementation(() => db);
  // 1.11 is within 2% of the stored 1.10 invoice rate.
  mockFetch.mock.mockImplementation(async () => coinbaseQuote('1.11'));

  const checkout = createRequest({ method: 'GET', query: { paymentLinkId: 'eur-link-1' } });
  await settleInvoice(checkout.request, checkout.response);
  assert.equal(checkout.sent.status, 200);
  assert.partialDeepStrictEqual(checkout.sent.body, {
    invoiceId,
    currency: 'EUR',
    totalAmount: 110,
    amountUSDC: 110,
    amountEUR: 100,
    exchangeRate: 1.1,
    rateTimestamp: '2026-12-18T10:00:00.000Z',
    rateSource: 'coinbase',
  });
  assert.equal((checkout.sent.body as Data).amount, '110.0000000');

  const submittedBefore = mockHorizonSubmit.mock.callCount();
  const legacyAmountTx = signedPayment(new sdk.Asset('USDC', issuer), '100.0000000', memo);
  const legacyAmount = createRequest({
    body: { paymentLinkId: 'eur-link-1', clientAddress: payer.publicKey(), txSignedXdr: legacyAmountTx.toXDR() },
  });
  await settleInvoice(legacyAmount.request, legacyAmount.response);
  assert.equal(legacyAmount.sent.status, 422);
  assert.deepEqual(legacyAmount.sent.body, { error: 'Transaction does not match the invoice' });
  assert.equal(mockHorizonSubmit.mock.callCount(), submittedBefore);

  const tx = signedPayment(new sdk.Asset('USDC', issuer), '110.0000000', memo);
  const txHash = Buffer.from(tx.hash()).toString('hex');
  mockHorizonSubmit.mock.mockImplementation(async () => ({ hash: txHash }));
  const submission = createRequest({
    body: { paymentLinkId: 'eur-link-1', clientAddress: payer.publicKey(), txSignedXdr: tx.toXDR() },
  });
  await settleInvoice(submission.request, submission.response);
  assert.partialDeepStrictEqual(submission.sent, {
    status: 200,
    body: { status: 'paid', txHash, splitStatus: 'not_required' },
  });
  assert.equal(db.data(`invoices/${invoiceId}`)?.status, 'paid');
});

test('rejects EUR checkout and payment when the live rate moved more than 2%', async () => {
  const invoiceId = 'eur-invoice-drift';
  const memo = paymentMemo(`AI-BORA:invoice:${invoiceId}`);
  const db = firestoreFixture({
    [`invoices/${invoiceId}`]: eurInvoice,
    'payment_links/eur-link-drift': { invoiceId, clientId: 'client-1', status: 'pending' },
  });
  mockGetDb.mock.mockImplementation(() => db);
  // 1.20 is ~9.09% above the stored 1.10 rate.
  mockFetch.mock.mockImplementation(async () => coinbaseQuote('1.20'));

  const checkout = createRequest({ method: 'GET', query: { paymentLinkId: 'eur-link-drift' } });
  await settleInvoice(checkout.request, checkout.response);
  assert.equal(checkout.sent.status, 409);
  assert.partialDeepStrictEqual(checkout.sent.body, { code: 'exchange_rate_changed' });
  assert.match(String((checkout.sent.body as Data).error), /9\.09%/);

  const sent = mockHorizonSubmit.mock.callCount();
  const tx = signedPayment(new sdk.Asset('USDC', issuer), '110.0000000', memo);
  const submission = createRequest({
    body: { paymentLinkId: 'eur-link-drift', clientAddress: payer.publicKey(), txSignedXdr: tx.toXDR() },
  });
  await settleInvoice(submission.request, submission.response);
  assert.equal(submission.sent.status, 409);
  assert.partialDeepStrictEqual(submission.sent.body, { code: 'exchange_rate_changed' });
  assert.equal(mockHorizonSubmit.mock.callCount(), sent);
  assert.deepEqual(db.commits, []);
});

test('rejects EUR invoices with missing or inconsistent exchange rate data', async () => {
  const db = firestoreFixture({
    'invoices/eur-missing-rate': {
      clientId: 'client-1', status: 'pending', currency: 'EUR', totalAmount: 100, amountEUR: 100,
    },
    'invoices/eur-wrong-usdc': {
      ...eurInvoice, amountUSDC: 100,
    },
    'payment_links/eur-missing-link': { invoiceId: 'eur-missing-rate', clientId: 'client-1', status: 'pending' },
    'payment_links/eur-wrong-link': { invoiceId: 'eur-wrong-usdc', clientId: 'client-1', status: 'pending' },
  });
  mockGetDb.mock.mockImplementation(() => db);

  const fetches = mockFetch.mock.callCount();
  const missing = createRequest({ method: 'GET', query: { paymentLinkId: 'eur-missing-link' } });
  await settleInvoice(missing.request, missing.response);
  assert.equal(missing.sent.status, 422);
  assert.deepEqual(missing.sent.body, {
    error: 'Invoice is missing valid EUR/USD exchange rate data',
    code: 'invalid_exchange_rate',
  });

  const wrong = createRequest({ method: 'GET', query: { paymentLinkId: 'eur-wrong-link' } });
  await settleInvoice(wrong.request, wrong.response);
  assert.equal(wrong.sent.status, 422);
  assert.deepEqual(wrong.sent.body, {
    error: 'Invoice stored USDC amount does not match its exchange rate',
    code: 'invalid_exchange_rate',
  });
  assert.equal(mockFetch.mock.callCount(), fetches);
});

test('legacy USD invoices remain 1:1 and never call the exchange rate feed', async () => {
  const invoiceId = 'legacy-usd-invoice';
  const db = firestoreFixture({
    [`invoices/${invoiceId}`]: { clientId: 'client-1', status: 'pending', totalAmount: 12.5 },
    'payment_links/legacy-usd-link': { invoiceId, clientId: 'client-1', status: 'pending' },
  });
  mockGetDb.mock.mockImplementation(() => db);

  const fetches = mockFetch.mock.callCount();
  const checkout = createRequest({ method: 'GET', query: { paymentLinkId: 'legacy-usd-link' } });
  await settleInvoice(checkout.request, checkout.response);
  assert.equal(checkout.sent.status, 200);
  assert.partialDeepStrictEqual(checkout.sent.body, {
    currency: 'USD',
    totalAmount: 12.5,
    amountUSDC: 12.5,
    amountEUR: null,
    exchangeRate: 1,
    rateTimestamp: null,
  });
  assert.equal(mockFetch.mock.callCount(), fetches);
});

test('verifies an XLM agent payment and creates the order claim', async () => {
  const serviceId = 'marketing-plan';
  const orderId = '19ea94fa-5e7b-4fc7-9721-168a65b07c35';
  const memo = paymentMemo(`AI-BORA:${serviceId}:${orderId}`);
  const tx = signedPayment(sdk.Asset.native(), '0.0500000', memo);
  const txHash = Buffer.from(tx.hash()).toString('hex');
  const db = firestoreFixture();
  mockGetDb.mock.mockImplementation(() => db);
  mockHorizonRecord.mock.mockImplementation(async () => ({ successful: true, envelope_xdr: tx.toXDR() }));

  const { request, response, sent } = createRequest({ body: { serviceId, orderId, txHash } });
  await verifyAgentPayment(request, response);

  assert.deepEqual(mockHorizonRecord.mock.calls[0]?.arguments, [txHash]);
  assert.partialDeepStrictEqual(sent, { status: 200, body: { success: true, serviceId, orderId, txHash } });
  const claim = db.data(`used_memos/${memoDocumentId(memo)}`);
  assert.partialDeepStrictEqual(claim, { serviceId, orderId, txHash });
  assert.ok(claim?.usedAt instanceof Date);

  const duplicate = createRequest({ body: { serviceId, orderId, txHash } });
  await verifyAgentPayment(duplicate.request, duplicate.response);
  assert.equal(duplicate.sent.status, 409);

  const nextOrder = '28384278-b4b5-420c-87af-220261595762';
  const nextMemo = paymentMemo(`AI-BORA:${serviceId}:${nextOrder}`);
  const nextTx = signedPayment(sdk.Asset.native(), '0.0500000', nextMemo);
  const nextHash = Buffer.from(nextTx.hash()).toString('hex');
  mockHorizonRecord.mock.mockImplementation(async () => ({ successful: true, envelope_xdr: nextTx.toXDR() }));
  const nextPayment = createRequest({ body: { serviceId, orderId: nextOrder, txHash: nextHash } });
  await verifyAgentPayment(nextPayment.request, nextPayment.response);
  assert.equal(nextPayment.sent.status, 200);
});
