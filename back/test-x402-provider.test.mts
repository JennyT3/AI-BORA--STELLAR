import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { before, beforeEach, mock, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import * as sdk from '@stellar/stellar-sdk';
import { createRequest } from './test-support/http.ts';
import { memoDocumentId, paymentMemo } from './api/_lib/memoVerification.ts';

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (context.parentURL?.startsWith('file:') && specifier.startsWith('.') && specifier.endsWith('.js')) {
      const source = new URL(specifier.replace(/\.js$/, '.ts'), context.parentURL);
      if (existsSync(fileURLToPath(source))) return nextResolve(source.href, context);
    }
    return nextResolve(specifier, context);
  },
});

const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const vendor = sdk.Keypair.random();
const payer = sdk.Keypair.random();
const usdcIssuer = sdk.Keypair.random().publicKey();

type Data = Record<string, unknown>;

function firestoreFixture() {
  const rows = new Map<string, Data>();

  function ref(path: string) {
    return {
      path,
      async create(data: Data) {
        if (rows.has(path)) throw Object.assign(new Error('Document exists'), { code: 6 });
        rows.set(path, data);
      },
      async get() {
        const data = rows.get(path);
        return { exists: !!data, data: () => data };
      },
    };
  }

  return {
    data: (path: string) => rows.get(path),
    rows,
    collection: (name: string) => ({ doc: (id: string) => ref(`${name}/${id}`) }),
  };
}

let db = firestoreFixture();
const mockGetDb = mock.fn(() => db);
const mockHorizonRecord = mock.fn(async (_hash: string) => {
  throw new Error('The fixture must supply a response for Stellar requests');
});

mock.method(sdk.Horizon.Server.prototype, 'transactions', () => ({
  transaction: (hash: string) => ({ call: () => mockHorizonRecord(hash) }),
}));

mock.module('./api/_lib/firebaseAdmin.ts', { namedExports: { getFirebaseAdminDb: mockGetDb } });
mock.module('./api/_lib/security.ts', { namedExports: {
  applyCors: (req: { headers?: Record<string, unknown> }, res: { setHeader(name: string, value: string): void }) => {
    const origin = req.headers?.origin;
    if (typeof origin !== 'string') return null;
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-Api-Key, Authorization');
    return origin;
  },
  checkRateLimit: () => true,
  checkSharedRateLimit: async () => true,
  requireJsonBody: () => true,
} });

let x402: typeof import('./handlers/x402-provider.ts').default;

before(async () => {
  Object.assign(process.env, {
    STELLAR_NETWORK: 'testnet',
    VENDOR_PUBLIC: vendor.publicKey(),
  });
  x402 = (await import('./handlers/x402-provider.ts')).default;
});

beforeEach(() => {
  delete process.env.LLM_API_KEY;
  delete process.env.OPENAI_API_KEY;
  db = firestoreFixture();
  mockGetDb.mock.mockImplementation(() => db);
  mockHorizonRecord.mock.mockImplementation(async () => {
    throw new Error('The fixture must supply a response for Stellar requests');
  });
});

function getRequest(url: string, headers: Record<string, string> = {}, query: Record<string, string> = {}) {
  return createRequest({ method: 'GET', url, headers, query });
}

function paymentTx(asset: sdk.Asset, amount: string, memo: Buffer, destination = vendor.publicKey()) {
  const tx = new sdk.TransactionBuilder(new sdk.Account(payer.publicKey(), '1'), {
    fee: '100',
    networkPassphrase: sdk.Networks.TESTNET,
  }).addOperation(sdk.Operation.payment({ destination, asset, amount }))
    .addMemo(sdk.Memo.hash(memo))
    .setTimeout(60)
    .build();
  tx.sign(payer);
  return tx;
}

async function challengeAndPay(
  serviceId: string,
  url: string,
  options: { orderInQuery?: boolean; amount?: string; memoOverride?: Buffer; asset?: sdk.Asset; destination?: string; successful?: boolean } = {},
) {
  const challenge = getRequest(url);
  await x402(challenge.request, challenge.response);
  assert.equal(challenge.sent.status, 402, `expected 402 for ${url}`);
  const orderId = challenge.sent.headers.get('x-payment-order-id')!;
  const amount = options.amount ?? challenge.sent.headers.get('x-payment-amount')!;
  const memo = options.memoOverride ?? paymentMemo(`AI-BORA:${serviceId}:${orderId}`);
  const tx = paymentTx(options.asset ?? sdk.Asset.native(), amount, memo, options.destination);
  const txHash = Buffer.from(tx.hash()).toString('hex');
  mockHorizonRecord.mock.mockImplementation(async (hash: string) => {
    assert.equal(hash, txHash);
    return { successful: options.successful ?? true, envelope_xdr: tx.toXDR() };
  });
  const headers: Record<string, string> = { 'x-payment': txHash };
  if (!options.orderInQuery) headers['x-payment-order-id'] = orderId;
  const paidUrl = options.orderInQuery ? `${url}?orderId=${orderId}` : url;
  const paid = getRequest(paidUrl, headers, options.orderInQuery ? { orderId } : {});
  await x402(paid.request, paid.response);
  return { challenge, paid, orderId, txHash, memo };
}

test('returns a real HTTP 402 with payment headers and a fresh order id', async () => {
  const first = getRequest('/api/x402/marketing-plan');
  await x402(first.request, first.response);
  assert.equal(first.sent.status, 402);
  assert.equal(first.sent.headers.get('x-payment-amount'), '0.05');
  assert.equal(first.sent.headers.get('x-payment-asset'), 'XLM');
  assert.equal(first.sent.headers.get('x-payment-destination'), vendor.publicKey());
  const orderId = first.sent.headers.get('x-payment-order-id')!;
  assert.match(orderId, UUID_V4);
  const memoHash = first.sent.headers.get('x-payment-memo-hash')!;
  assert.equal(memoHash, paymentMemo(`AI-BORA:marketing-plan:${orderId}`).toString('hex'));
  assert.partialDeepStrictEqual(first.sent.body, {
    error: 'Payment Required',
    protocol: 'x402',
    service: 'marketing-plan',
    amount: '0.05',
    asset: 'XLM',
    destination: vendor.publicKey(),
    orderId,
    memoHash,
    network: 'testnet',
  });

  const second = getRequest('/api/x402/marketing-plan');
  await x402(second.request, second.response);
  assert.equal(second.sent.status, 402);
  assert.notEqual(second.sent.headers.get('x-payment-order-id'), orderId);
});

test('supports service aliases and CORS preflight for X-Payment headers', async () => {
  const alias = getRequest('/api/x402/marketing-brief');
  await x402(alias.request, alias.response);
  assert.equal(alias.sent.status, 402);
  assert.equal(alias.sent.headers.get('x-payment-amount'), '0.05');
  assert.equal((alias.sent.body as { service?: string }).service, 'marketing-plan');

  for (const [service, price] of [['sales-script', '0.03'], ['contract-draft', '0.10']] as const) {
    const response = getRequest(`/api/x402/${service}`);
    await x402(response.request, response.response);
    assert.equal(response.sent.status, 402);
    assert.equal(response.sent.headers.get('x-payment-amount'), price);
  }

  const preflight = createRequest({
    method: 'OPTIONS',
    url: '/api/x402/marketing-plan',
    headers: { origin: 'http://localhost:5173' },
  });
  await x402(preflight.request, preflight.response);
  assert.equal(preflight.sent.status, 200);
  assert.equal(preflight.sent.headers.get('access-control-allow-origin'), 'http://localhost:5173');
  assert.match(preflight.sent.headers.get('access-control-allow-headers') ?? '', /X-Payment/);
  assert.match(preflight.sent.headers.get('access-control-expose-headers') ?? '', /X-Payment-Amount/);
});

test('rejects unsupported methods, unknown services and missing vendor config safely', async () => {
  for (const url of ['/api/x402-provider', '/api/x402/marketing-plan']) {
    const patch = createRequest({ method: 'PATCH', url, headers: {} });
    await x402(patch.request, patch.response);
    assert.equal(patch.sent.status, 405);
    assert.deepEqual(patch.sent.body, { error: 'Method not allowed' });
  }

  const unknown = getRequest('/api/x402/unknown-service');
  await x402(unknown.request, unknown.response);
  assert.equal(unknown.sent.status, 404);

  const previous = process.env.VENDOR_PUBLIC;
  delete process.env.VENDOR_PUBLIC;
  try {
    const missing = getRequest('/api/x402/marketing-plan');
    await x402(missing.request, missing.response);
    assert.equal(missing.sent.status, 503);
    assert.deepEqual(missing.sent.body, { error: 'Server configuration error' });

    process.env.VENDOR_PUBLIC = 'not-a-stellar-address';
    const invalid = getRequest('/api/x402/marketing-plan');
    await x402(invalid.request, invalid.response);
    assert.equal(invalid.sent.status, 503);
  } finally {
    process.env.VENDOR_PUBLIC = previous;
  }
});

test('verifies a payment and returns the marketing brief, then rejects replay with 409', async () => {
  const { challenge, paid, orderId, txHash, memo } = await challengeAndPay('marketing-plan', '/api/x402/marketing-plan');
  assert.equal(paid.sent.status, 200);
  const body = paid.sent.body as Record<string, any>;
  assert.equal(body.success, true);
  assert.equal(body.service, 'marketing-plan');
  assert.equal(body.orderId, orderId);
  assert.equal(body.txHash, txHash);
  assert.equal(body.network, 'testnet');
  assert.equal(body.output, body.brief);
  assert.match(body.output, /MARKETING BRIEF/);
  assert.equal(body.content.bullets.length, 5);
  assert.equal(body.output.split('\n').filter((line: string) => line.startsWith('- ')).length, 5);
  assert.equal(body.generatedBy, 'template');
  assert.equal(body.model, null);
  assert.deepEqual(body.metadata, { generatedBy: 'template', model: null });

  const claim = db.data(`used_memos/${memoDocumentId(memo)}`) as Data | undefined;
  assert.partialDeepStrictEqual(claim, { serviceId: 'marketing-plan', orderId, txHash });
  assert.ok(claim?.usedAt instanceof Date);

  mockHorizonRecord.mock.mockImplementation(async () => ({
    successful: true,
    envelope_xdr: paymentTx(sdk.Asset.native(), challenge.sent.headers.get('x-payment-amount')!, memo).toXDR(),
  }));
  const replay = getRequest('/api/x402/marketing-plan', { 'x-payment': txHash, 'x-payment-order-id': orderId });
  await x402(replay.request, replay.response);
  assert.equal(replay.sent.status, 409);
  assert.deepEqual(replay.sent.body, { success: false, error: 'Payment already verified' });
});

test('delivers sales script and contract draft outputs and accepts order id from query', async () => {
  const sales = await challengeAndPay('sales-script', '/api/x402/sales-script', { orderInQuery: true });
  assert.equal(sales.paid.sent.status, 200);
  const salesBody = sales.paid.sent.body as Record<string, any>;
  assert.equal(salesBody.script, salesBody.output);
  assert.equal(salesBody.content.lines.length, 10);
  assert.equal(salesBody.output.split('\n').filter((line: string) => /^\d+\. /.test(line)).length, 10);

  const contract = await challengeAndPay('contract-draft', '/api/x402/contract-draft');
  assert.equal(contract.paid.sent.status, 200);
  const contractBody = contract.paid.sent.body as Record<string, any>;
  assert.equal(contractBody.agreement, contractBody.output);
  assert.match(contractBody.output, /SERVICE AGREEMENT/);
  assert.match(contractBody.output, /Signatures/);
});

test('rejects proof with missing order id, mismatched memo, amount, asset, destination or failed tx', async () => {
  const txHash = 'a'.repeat(64);

  const missingOrder = getRequest('/api/x402/marketing-plan', { 'x-payment': txHash });
  await x402(missingOrder.request, missingOrder.response);
  assert.equal(missingOrder.sent.status, 400);

  const badHash = getRequest('/api/x402/marketing-plan', {
    'x-payment': 'not-a-transaction-hash',
    'x-payment-order-id': '19ea94fa-5e7b-4fc7-9721-168a65b07c35',
  });
  await x402(badHash.request, badHash.response);
  assert.equal(badHash.sent.status, 400);

  const wrongMemo = await challengeAndPay('marketing-plan', '/api/x402/marketing-plan', {
    memoOverride: paymentMemo('AI-BORA:marketing-plan:wrong-order'),
  });
  assert.equal(wrongMemo.paid.sent.status, 422);

  const wrongAmount = await challengeAndPay('marketing-plan', '/api/x402/marketing-plan', { amount: '0.04' });
  assert.equal(wrongAmount.paid.sent.status, 422);

  const wrongAsset = await challengeAndPay('marketing-plan', '/api/x402/marketing-plan', {
    asset: new sdk.Asset('USDC', usdcIssuer),
  });
  assert.equal(wrongAsset.paid.sent.status, 422);

  const wrongDestination = await challengeAndPay('marketing-plan', '/api/x402/marketing-plan', {
    destination: sdk.Keypair.random().publicKey(),
  });
  assert.equal(wrongDestination.paid.sent.status, 422);

  const failedTx = await challengeAndPay('marketing-plan', '/api/x402/marketing-plan', { successful: false });
  assert.equal(failedTx.paid.sent.status, 422);

  assert.equal(db.rows.size, 0);
});
