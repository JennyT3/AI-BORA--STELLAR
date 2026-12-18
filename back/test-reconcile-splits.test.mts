import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { mock, beforeEach, test } from 'node:test';
import { fileURLToPath } from 'node:url';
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

type InvoiceSeed = { id: string; data: Record<string, unknown> };
let invoices: InvoiceSeed[] = [];
let queries: Array<{ status: string; limit: number }> = [];

const mockDb = {
  collection(name: string) {
    if (name !== 'invoices') throw new Error(`Unexpected collection ${name}`);
    return {
      where(field: string, operator: string, value: string) {
        if (field !== 'splitStatus' || operator !== '==') throw new Error('Unexpected query');
        return {
          limit(limit: number) {
            return {
              async get() {
                queries.push({ status: value, limit });
                return {
                  docs: invoices
                    .filter((invoice) => invoice.data.splitStatus === value)
                    .slice(0, limit)
                    .map((invoice) => ({
                      id: invoice.id,
                      data: () => invoice.data,
                    })),
                };
              },
            };
          },
        };
      },
    };
  },
};

const mockGetDb = mock.fn(() => mockDb);
const mockReconcileInvoiceById = mock.fn(async (_db: unknown, invoiceId: string) => ({
  invoiceId,
  attempted: true,
  splitStatus: 'succeeded',
  txHash: 'a'.repeat(64),
  error: null as string | null,
}));
const mockRetryFailedSplit = mock.fn(async (_db: unknown, invoiceId: string) => ({
  invoiceId,
  attempted: true,
  splitStatus: 'succeeded',
  txHash: 'b'.repeat(64),
  error: null as string | null,
}));

function mockHasInternalApiKey(req: any): boolean {
  const expected = process.env.INTERNAL_API_KEY;
  const provided = req.headers['x-api-key'];
  return Boolean(expected) && typeof provided === 'string' && provided === expected;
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

mock.module('./api/_lib/firebaseAdmin.ts', {
  namedExports: { getFirebaseAdminDb: mockGetDb },
});
mock.module('./api/stellar-pay.ts', {
  namedExports: {
    reconcileInvoiceById: mockReconcileInvoiceById,
    retryFailedSplit: mockRetryFailedSplit,
  },
});
mock.module('./api/_lib/security.ts', {
  namedExports: {
    applyCors: () => {},
    checkRateLimit: () => true,
    hasInternalApiKey: mockHasInternalApiKey,
    requireJsonBody: mockRequireJsonBody,
  },
});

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
  'INTERNAL_API_KEY',
  'CRON_SECRET',
  'SPLIT_STALE_MS',
  'SPLIT_PENDING_ALERT_MS',
  'SPLIT_RECONCILE_LIMIT',
  'SPLIT_ALERT_WEBHOOK_URL',
] as const;

const originalEnv: Record<string, string | undefined> = {};
for (const key of MANAGED_ENV_KEYS) originalEnv[key] = process.env[key];

const BASELINE_ENV: Record<string, string> = {
  STELLAR_NETWORK: 'testnet',
  INTERNAL_API_KEY: 'test-internal-key',
  CRON_SECRET: 'test-cron-secret',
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

const logs: string[] = [];
const errors: string[] = [];
mock.method(console, 'log', (...args: unknown[]) => {
  logs.push(args.map(String).join(' '));
});
mock.method(console, 'error', (...args: unknown[]) => {
  errors.push(args.map(String).join(' '));
});
const mockFetch = mock.method(globalThis, 'fetch', async () => {
  throw new Error('Unexpected network fetch');
});

applyEnv();
const handler = (await import('./handlers/reconcile-splits.ts')).default;

beforeEach(() => {
  applyEnv();
  invoices = [];
  queries = [];
  logs.length = 0;
  errors.length = 0;
  mockGetDb.mock.resetCalls();
  mockGetDb.mock.mockImplementation(() => mockDb);
  mockReconcileInvoiceById.mock.resetCalls();
  mockReconcileInvoiceById.mock.mockImplementation(async (_db: unknown, invoiceId: string) => ({
    invoiceId,
    attempted: true,
    splitStatus: 'succeeded',
    txHash: 'a'.repeat(64),
    error: null as string | null,
  }));
  mockRetryFailedSplit.mock.resetCalls();
  mockRetryFailedSplit.mock.mockImplementation(async (_db: unknown, invoiceId: string) => ({
    invoiceId,
    attempted: true,
    splitStatus: 'succeeded',
    txHash: 'b'.repeat(64),
    error: null as string | null,
  }));
  mockFetch.mock.resetCalls();
  mockFetch.mock.mockImplementation(async () => {
    throw new Error('Unexpected network fetch');
  });
});

function request(options: {
  method?: string;
  headers?: Record<string, string>;
  query?: Record<string, string>;
  body?: unknown;
} = {}) {
  return createRequest({
    method: options.method ?? 'GET',
    headers: {
      'x-api-key': 'test-internal-key',
      ...options.headers,
    },
    query: options.query ?? {},
    ...(options.body !== undefined ? { body: options.body } : {}),
  });
}

function pendingInvoice(id: string, ageMs: number, extra: Record<string, unknown> = {}): InvoiceSeed {
  return {
    id,
    data: {
      status: 'paid',
      splitStatus: 'pending',
      paidAt: new Date(Date.now() - ageMs),
      paymentTxHash: 'd'.repeat(64),
      ...extra,
    },
  };
}

test('requires CRON_SECRET or INTERNAL_API_KEY and rejects unauthenticated calls', async () => {
  const unauthenticated = createRequest({ method: 'GET', headers: {} });
  await handler(unauthenticated.request, unauthenticated.response);
  assert.equal(unauthenticated.sent.status, 401);
  assert.deepEqual(unauthenticated.sent.body, { error: 'Unauthorized' });

  const wrongKey = request({ headers: { 'x-api-key': 'wrong-key' } });
  await handler(wrongKey.request, wrongKey.response);
  assert.equal(wrongKey.sent.status, 401);

  applyEnv({ CRON_SECRET: undefined, INTERNAL_API_KEY: undefined });
  const disabled = createRequest({
    method: 'GET',
    headers: { 'x-vercel-cron': '1', 'x-api-key': 'test-internal-key' },
  });
  await handler(disabled.request, disabled.response);
  assert.equal(disabled.sent.status, 503);
  assert.equal((disabled.sent.body as any).error, 'Endpoint disabled');
  assert.equal(mockReconcileInvoiceById.mock.callCount(), 0);
});

test('accepts Vercel cron bearer secret or internal API key; rejects other methods', async () => {
  const cron = createRequest({
    method: 'GET',
    headers: {
      authorization: 'Bearer test-cron-secret',
      'x-vercel-cron': '1',
    },
  });
  await handler(cron.request, cron.response);
  assert.equal(cron.sent.status, 200);
  assert.equal((cron.sent.body as any).success, true);

  const internal = request();
  await handler(internal.request, internal.response);
  assert.equal(internal.sent.status, 200);

  const patch = createRequest({ method: 'PATCH' });
  await handler(patch.request, patch.response);
  assert.equal(patch.sent.status, 405);
  assert.deepEqual(patch.sent.body, { error: 'Method not allowed' });

  const preflight = createRequest({ method: 'OPTIONS' });
  await handler(preflight.request, preflight.response);
  assert.equal(preflight.sent.status, 200);
});

test('retries a stale pending split once and skips fresh pending invoices', async () => {
  applyEnv({ SPLIT_STALE_MS: '300000', SPLIT_PENDING_ALERT_MS: '600000' });
  invoices = [
    pendingInvoice('stale-pending', 10 * 60_000),
    pendingInvoice('fresh-pending', 60_000),
    {
      id: 'failed-invoice',
      data: {
        status: 'paid',
        splitStatus: 'failed',
        paidAt: new Date(Date.now() - 2 * 60_000),
      },
    },
  ];

  const { request: req, response, sent } = request();
  await handler(req, response);

  assert.equal(sent.status, 200);
  const body = sent.body as Record<string, any>;
  assert.equal(body.success, true);
  assert.equal(mockReconcileInvoiceById.mock.callCount(), 1);
  assert.deepEqual(mockReconcileInvoiceById.mock.calls[0].arguments, [mockDb, 'stale-pending']);
  assert.equal(mockRetryFailedSplit.mock.callCount(), 0);

  assert.partialDeepStrictEqual(body.metrics, {
    pendingCount: 2,
    stalePendingCount: 1,
    failedCount: 1,
    retriedCount: 1,
    succeededCount: 1,
    failedRetryCount: 0,
    errorCount: 0,
  });
  assert.ok(body.metrics.oldestPendingAgeMs >= 9 * 60_000);
  assert.deepEqual(body.retried, [
    {
      invoiceId: 'stale-pending',
      trigger: 'stale_pending',
      attempted: true,
      splitStatus: 'succeeded',
      txHash: 'a'.repeat(64),
      error: null,
    },
  ]);
  const alertCodes = body.alerts.map((alert: { code: string }) => alert.code);
  assert.ok(alertCodes.includes('SPLIT_FAILED'));
  assert.ok(alertCodes.includes('SPLIT_STALE_PENDING'));

  const metricsLog = logs.find((line) => line.includes('"event":"split_reconcile"'));
  assert.ok(metricsLog);
  const parsedMetrics = JSON.parse(metricsLog);
  assert.partialDeepStrictEqual(parsedMetrics.metrics, {
    pendingCount: 2,
    stalePendingCount: 1,
    failedCount: 1,
    retriedCount: 1,
    succeededCount: 1,
  });
  const alertLog = errors.find((line) => line.startsWith('[ALERT] '));
  assert.ok(alertLog);
  const alertPayload = JSON.parse(alertLog.slice('[ALERT] '.length));
  assert.equal(alertPayload.event, 'split_reconcile_alert');
  const loggedAlertCodes = alertPayload.alerts.map((alert: { code: string }) => alert.code);
  assert.ok(loggedAlertCodes.includes('SPLIT_FAILED'));
  assert.ok(loggedAlertCodes.includes('SPLIT_STALE_PENDING'));

  const allLogs = [...logs, ...errors].join('\n');
  assert.ok(!allLogs.includes('test-internal-key'));
  assert.ok(!allLogs.includes('test-cron-secret'));
});

test('fresh pending invoices are not retried and emit no alert', async () => {
  applyEnv({ SPLIT_STALE_MS: '300000', SPLIT_PENDING_ALERT_MS: '600000' });
  invoices = [pendingInvoice('fresh-pending', 30_000)];

  const { request: req, response, sent } = request();
  await handler(req, response);

  assert.equal(sent.status, 200);
  const body = sent.body as Record<string, any>;
  assert.equal(mockReconcileInvoiceById.mock.callCount(), 0);
  assert.partialDeepStrictEqual(body.metrics, {
    pendingCount: 1,
    stalePendingCount: 0,
    failedCount: 0,
    retriedCount: 0,
    succeededCount: 0,
    failedRetryCount: 0,
  });
  assert.deepEqual(body.retried, []);
  assert.deepEqual(body.alerts, []);
  assert.equal(errors.filter((line) => line.startsWith('[ALERT] ')).length, 0);
});

test('repeated runs are idempotent and never double-retry an already reconciled invoice', async () => {
  applyEnv({ SPLIT_STALE_MS: '1000' });
  invoices = [pendingInvoice('stale-once', 10_000)];
  let reconcileCalls = 0;
  mockReconcileInvoiceById.mock.mockImplementation(async (_db: unknown, invoiceId: string) => {
    reconcileCalls += 1;
    const invoice = invoices.find((item) => item.id === invoiceId);
    if (invoice) invoice.data.splitStatus = 'succeeded';
    return {
      invoiceId,
      attempted: true,
      splitStatus: 'succeeded',
      txHash: 'c'.repeat(64),
      error: null as string | null,
    };
  });

  const first = request();
  await handler(first.request, first.response);
  assert.equal(first.sent.status, 200);
  assert.equal(reconcileCalls, 1);

  const second = request();
  await handler(second.request, second.response);
  assert.equal(second.sent.status, 200);
  assert.equal(reconcileCalls, 1);
  assert.equal((second.sent.body as any).metrics.retriedCount, 0);
  assert.equal((second.sent.body as any).metrics.pendingCount, 0);
});

test('retryFailed is opt-in and only retries failed invoices via the guarded helper', async () => {
  invoices = [
    {
      id: 'failed-1',
      data: {
        status: 'paid',
        splitStatus: 'failed',
        paidAt: new Date(Date.now() - 10 * 60_000),
      },
    },
  ];

  const withoutOptIn = request();
  await handler(withoutOptIn.request, withoutOptIn.response);
  assert.equal(withoutOptIn.sent.status, 200);
  assert.equal(mockRetryFailedSplit.mock.callCount(), 0);
  assert.equal((withoutOptIn.sent.body as any).metrics.failedCount, 1);
  assert.ok(errors.some((line) => line.includes('SPLIT_FAILED')));

  const withOptIn = request({
    method: 'POST',
    body: { retryFailed: true },
  });
  await handler(withOptIn.request, withOptIn.response);
  assert.equal(withOptIn.sent.status, 200);
  assert.equal(mockRetryFailedSplit.mock.callCount(), 1);
  assert.deepEqual(mockRetryFailedSplit.mock.calls[0].arguments, [mockDb, 'failed-1']);
  const body = withOptIn.sent.body as Record<string, any>;
  assert.equal(body.metrics.retriedCount, 1);
  assert.equal(body.metrics.succeededCount, 1);
  assert.deepEqual(body.retried, [
    {
      invoiceId: 'failed-1',
      trigger: 'retry_failed',
      attempted: true,
      splitStatus: 'succeeded',
      txHash: 'b'.repeat(64),
      error: null,
    },
  ]);
});

test('reconciliation errors are returned, alerted and still trigger the optional webhook', async () => {
  applyEnv({
    SPLIT_STALE_MS: '1000',
    SPLIT_ALERT_WEBHOOK_URL: 'https://alerts.example.test/split',
  });
  invoices = [pendingInvoice('error-invoice', 60_000)];
  mockReconcileInvoiceById.mock.mockImplementation(async (_db: unknown, invoiceId: string) => ({
    invoiceId,
    attempted: true,
    splitStatus: 'pending',
    txHash: null,
    error: 'RPC timeout',
  }));
  mockFetch.mock.mockImplementation(async () => ({ ok: true }));

  const { request: req, response, sent } = request();
  await handler(req, response);

  assert.equal(sent.status, 200);
  const body = sent.body as Record<string, any>;
  assert.equal(body.metrics.errorCount, 1);
  assert.deepEqual(body.errors, [
    { invoiceId: 'error-invoice', trigger: 'stale_pending', error: 'RPC timeout' },
  ]);
  const alertCodes = body.alerts.map((alert: { code: string }) => alert.code);
  assert.ok(alertCodes.includes('SPLIT_RECONCILE_FAILURES'));
  assert.equal(mockFetch.mock.callCount(), 1);
  const [url, options] = mockFetch.mock.calls[0].arguments;
  assert.equal(url, 'https://alerts.example.test/split');
  assert.equal((options as any).method, 'POST');
  const payload = JSON.parse(String((options as any).body));
  assert.equal(payload.event, 'split_reconcile_alert');
  const payloadAlertCodes = payload.alerts.map((alert: { code: string }) => alert.code);
  assert.ok(payloadAlertCodes.includes('SPLIT_RECONCILE_FAILURES'));
  assert.ok(!JSON.stringify(payload).includes('test-internal-key'));
});

test('webhook failures are swallowed and alert url is not logged', async () => {
  applyEnv({
    SPLIT_PENDING_ALERT_MS: '1000',
    SPLIT_ALERT_WEBHOOK_URL: 'https://alerts.example.test/split',
  });
  invoices = [pendingInvoice('aged-fresh', 10_000)];
  mockFetch.mock.mockImplementation(async () => {
    throw new Error('Webhook unavailable');
  });

  const { request: req, response, sent } = request();
  await handler(req, response);
  assert.equal(sent.status, 200);
  const body = sent.body as Record<string, any>;
  const alertCodes = body.alerts.map((alert: { code: string }) => alert.code);
  assert.ok(alertCodes.includes('SPLIT_PENDING_AGE'));
  assert.ok(errors.some((line) => line.includes('split_reconcile_alert_webhook_failed')));
  assert.ok(!errors.join('\n').includes('https://alerts.example.test/split'));
});
