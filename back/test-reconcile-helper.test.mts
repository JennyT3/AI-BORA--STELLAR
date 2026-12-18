import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { mock, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { StrKey } from '@stellar/stellar-sdk';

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
mock.module('firebase-admin/firestore', {
  namedExports: { FieldValue: { delete: () => mockDeleteField } },
});
mock.module('./api/_lib/firebaseAdmin.ts', {
  namedExports: {
    getFirebaseAdminDb: () => {
      throw new Error('Helpers use the supplied database');
    },
    getFirebaseAdminAuth: () => {
      throw new Error('Auth is not used by reconciliation helpers');
    },
  },
});
mock.module('./services/pollar.ts', {
  namedExports: {
    isPollarConfigured: () => false,
    registerPollarUser: async () => {
      throw new Error('Pollar is not used by these helper tests');
    },
  },
});

process.env.STELLAR_NETWORK = 'testnet';
for (const key of [
  'STELLAR_HORIZON_URL',
  'STELLAR_SOROBAN_RPC_URL',
  'STELLAR_NETWORK_PASSPHRASE',
  'STELLAR_EXPLORER_BASE',
  'USDC_CONTRACT_ID',
  'PROPOSAL_REGISTRY_CONTRACT',
  'PAYMENT_SPLITTER_CONTRACT',
  'AGENT_REGISTRY_CONTRACT',
  'USDC_ISSUER',
]) {
  delete process.env[key];
}

const { reconcileInvoiceById, retryFailedSplit } = await import('./api/stellar-pay.ts');

function fixture(rows: Record<string, Record<string, unknown>>) {
  const store = new Map(Object.entries(rows));
  function snapshot(path: string) {
    const data = store.get(path);
    return {
      id: path.split('/').at(-1),
      exists: !!data,
      data: () => data,
      get: (key: string) => key.split('.').reduce<unknown>(
        (value, part) => (value as Record<string, unknown> | undefined)?.[part],
        data,
      ),
      ref: {
        path,
        get: async () => snapshot(path),
      },
    };
  }
  return {
    store,
    collection(name: string) {
      return {
        doc(id: string) {
          const path = `${name}/${id}`;
          return {
            path,
            get: async () => snapshot(path),
          };
        },
      };
    },
    async runTransaction<T>(callback: (transaction: {
      get(doc: { path: string }): unknown;
    }) => Promise<T>) {
      return callback({ get: (doc) => snapshot(doc.path) });
    },
  };
}

test('reconcileInvoiceById skips terminal invoices without calling transactions', async () => {
  const db = fixture({
    'invoices/done': { status: 'paid', splitStatus: 'succeeded', splitTxHash: 'a'.repeat(64) },
  });
  const outcome = await reconcileInvoiceById(db as any, 'done');
  assert.deepEqual(outcome, {
    invoiceId: 'done',
    attempted: false,
    splitStatus: 'succeeded',
    txHash: 'a'.repeat(64),
    error: null,
  });
});

test('reconcileInvoiceById returns pending when no split job exists and makes no RPC call', async () => {
  const db = fixture({
    'invoices/no-job': { status: 'paid', splitStatus: 'pending', paymentTxHash: 'd'.repeat(64) },
  });
  const outcome = await reconcileInvoiceById(db as any, 'no-job');
  assert.deepEqual(outcome, {
    invoiceId: 'no-job',
    attempted: true,
    splitStatus: 'pending',
    txHash: null,
    error: null,
  });
});

test('retryFailedSplit refuses to reset a failed invoice without a matching job', async () => {
  const db = fixture({
    'invoices/failed-no-job': {
      status: 'paid',
      splitStatus: 'failed',
      paymentTxHash: 'd'.repeat(64),
    },
  });
  const outcome = await retryFailedSplit(db as any, 'failed-no-job');
  assert.deepEqual(outcome, {
    invoiceId: 'failed-no-job',
    attempted: false,
    splitStatus: 'failed',
    txHash: null,
    error: null,
  });
  assert.equal((db.store.get('invoices/failed-no-job') as Record<string, unknown>).splitStatus, 'failed');
});

test('retryFailedSplit refuses a job whose deposit hash or lease does not match', async () => {
  const deposit = 'd'.repeat(64);
  const vendor = StrKey.encodeEd25519PublicKey(Buffer.alloc(32, 1));
  const contractId = StrKey.encodeContract(Buffer.alloc(32, 2));
  const tokenContractId = StrKey.encodeContract(Buffer.alloc(32, 3));
  const db = fixture({
    'invoices/failed-mismatch': { status: 'paid', splitStatus: 'failed', paymentTxHash: deposit },
    'invoice_split_jobs/failed-mismatch': {
      depositHash: 'e'.repeat(64),
      vendor,
      contractId,
      tokenContractId,
    },
  });
  const mismatch = await retryFailedSplit(db as any, 'failed-mismatch');
  assert.equal(mismatch.attempted, false);
  assert.equal(mismatch.splitStatus, 'failed');
  assert.equal((db.store.get('invoices/failed-mismatch') as Record<string, unknown>).splitStatus, 'failed');

  db.store.set('invoice_split_jobs/failed-mismatch', {
    depositHash: deposit,
    vendor,
    contractId,
    tokenContractId,
    lease: { id: 'active', expiresAt: Date.now() + 60_000 },
  });
  db.store.set('invoices/failed-mismatch', {
    status: 'paid',
    splitStatus: 'failed',
    paymentTxHash: deposit,
  });
  const leased = await retryFailedSplit(db as any, 'failed-mismatch');
  assert.equal(leased.attempted, false);
  assert.equal(leased.splitStatus, 'failed');
  assert.equal((db.store.get('invoices/failed-mismatch') as Record<string, unknown>).splitStatus, 'failed');
});
