import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { assertFails, assertSucceeds, initializeTestEnvironment, type RulesTestEnvironment } from '@firebase/rules-unit-testing';
import {
  collection, deleteDoc, doc, getDoc, getDocs, query, serverTimestamp,
  setDoc, setLogLevel, updateDoc, where,
} from 'firebase/firestore';

jest.setTimeout(30_000);

let environment: RulesTestEnvironment;

const projectId = 'demo-ai-bora';

const wallet = (address = 'G' + 'A'.repeat(55)) => ({
  address,
  network: 'testnet',
  createdAt: serverTimestamp(),
});

const minimalPayment = (payerId = 'payer-1') => ({
  payerId,
  payeeId: 'payee-1',
  amount: 10,
  status: 'pending',
});

const richPayment = (payerId = 'payer-1') => ({
  ...minimalPayment(payerId),
  amount: 25.5,
  asset: 'USDC',
  assetCode: 'USDC',
  assetIssuer: 'G' + 'B'.repeat(55),
  memo: 'invoice-42',
  reference: 'ref-42',
  paymentReference: 'pay-ref-42',
  txHash: 'a'.repeat(64),
  invoiceId: 'invoice-1',
  paymentLinkId: 'link-1',
  createdAt: serverTimestamp(),
});

const clientEntry = (overrides: Record<string, unknown> = {}) => ({
  clientId: 'client-1',
  clientName: 'Acme Lda',
  taxId: 'PT123456789',
  email: 'billing@acme.test',
  salesRepAtualId: 'rep-other',
  ...overrides,
});

const delegationPayload = (requesterId = 'rep-1', overrides: Record<string, unknown> = {}) => {
  const clientsRequested = [clientEntry()];
  return {
    id: 'delegation-1',
    salesRepRequesterId: requesterId,
    salesRepRequesterName: 'Rep One',
    status: 'pending',
    clientsRequested,
    totalClients: clientsRequested.length,
    requestDate: serverTimestamp(),
    ...overrides,
  };
};

beforeAll(async () => {
  setLogLevel('error');
  const emulator = process.env.FIRESTORE_EMULATOR_HOST;
  if (!emulator) throw new Error('Run the Firestore emulator before running rule tests.');
  const url = new URL('http://' + emulator);
  environment = await initializeTestEnvironment({
    projectId,
    firestore: {
      rules: readFileSync(join(__dirname, 'firestore.rules'), 'utf8'),
      host: url.hostname,
      port: Number(url.port),
    },
  });
});

afterEach(async () => environment?.clearFirestore());
afterAll(async () => environment?.cleanup());

function admin(uid = 'admin-1') {
  return environment.authenticatedContext(uid, { role: 'admin' }).firestore();
}

function salesRep(uid = 'rep-1') {
  return environment.authenticatedContext(uid, { role: 'salesRep' }).firestore();
}

function clientUser(uid = 'payer-1') {
  return environment.authenticatedContext(uid, { role: 'client' }).firestore();
}

async function seed(path: string, data: Record<string, unknown>) {
  await environment.withSecurityRulesDisabled((context) => setDoc(doc(context.firestore(), path), data));
}

// ============================================
// stellar_wallets/{walletId}
// ============================================
describe('stellar_wallets', () => {
  test('owner can create, read, update mutable metadata and delete their own wallet', async () => {
    const owner = clientUser('user-1');
    await assertSucceeds(setDoc(doc(owner, 'stellar_wallets/user-1'), wallet()));
    await assertSucceeds(getDoc(doc(owner, 'stellar_wallets/user-1')));
    await assertSucceeds(updateDoc(doc(owner, 'stellar_wallets/user-1'), {
      network: 'mainnet',
      updatedAt: serverTimestamp(),
    }));
    await assertSucceeds(deleteDoc(doc(owner, 'stellar_wallets/user-1')));
  });

  test('owner cannot read, write or delete another user wallet, but can write their own', async () => {
    const other = clientUser('user-2');
    await seed('stellar_wallets/user-1', { address: 'G' + 'A'.repeat(55), network: 'testnet' });
    await assertFails(getDoc(doc(other, 'stellar_wallets/user-1')));
    await assertFails(setDoc(doc(other, 'stellar_wallets/user-1'), wallet('G' + 'C'.repeat(55))));
    await assertFails(deleteDoc(doc(other, 'stellar_wallets/user-1')));
    await assertSucceeds(setDoc(doc(other, 'stellar_wallets/user-2'), wallet()));
  });

  test('admin can read and write wallets and unauthenticated callers are denied', async () => {
    const adminDb = admin();
    await assertSucceeds(setDoc(doc(adminDb, 'stellar_wallets/user-9'), wallet()));
    await assertSucceeds(getDoc(doc(adminDb, 'stellar_wallets/user-9')));
    const publicDb = environment.unauthenticatedContext().firestore();
    await assertFails(getDoc(doc(publicDb, 'stellar_wallets/user-9')));
    await assertFails(setDoc(doc(publicDb, 'stellar_wallets/user-9'), wallet()));
  });

  test('rejects unknown keys, invalid field types and malformed values', async () => {
    const owner = clientUser('user-1');
    const path = 'stellar_wallets/user-1';
    await assertFails(setDoc(doc(owner, path), { ...wallet(), secretKey: 'S' + 'A'.repeat(55) }));
    await assertFails(setDoc(doc(owner, path), { address: 42 }));
    await assertFails(setDoc(doc(owner, path), { address: '' }));
    await assertFails(setDoc(doc(owner, path), { ...wallet(), network: 'devnet' }));
    await assertFails(setDoc(doc(owner, path), { ...wallet(), network: 7 }));
    await assertFails(setDoc(doc(owner, path), { address: 'G' + 'A'.repeat(55), createdAt: 'yesterday' }));
    await assertFails(setDoc(doc(owner, path), { address: 'G' + 'A'.repeat(55), createdAt: { seconds: 1 } }));
    await assertFails(setDoc(doc(owner, path), { network: 'testnet' }));
  });

  test('address and createdAt are immutable on update', async () => {
    const owner = clientUser('user-1');
    await seed('stellar_wallets/user-1', {
      address: 'G' + 'A'.repeat(55),
      network: 'testnet',
      createdAt: '2026-01-01T00:00:00.000Z',
    });
    await assertFails(updateDoc(doc(owner, 'stellar_wallets/user-1'), {
      address: 'G' + 'D'.repeat(55),
    }));
    await assertFails(updateDoc(doc(owner, 'stellar_wallets/user-1'), {
      createdAt: serverTimestamp(),
    }));
    await assertFails(updateDoc(doc(owner, 'stellar_wallets/user-1'), {
      extra: 'not-allowed',
    }));
  });
});

// ============================================
// payments/{paymentId}
// ============================================
describe('payments', () => {
  test('payer can create minimal and fully populated pending payments', async () => {
    const payer = clientUser('payer-1');
    await assertSucceeds(setDoc(doc(payer, 'payments/payment-minimal'), minimalPayment()));
    await assertSucceeds(setDoc(doc(payer, 'payments/payment-rich'), richPayment()));
    await assertSucceeds(setDoc(doc(payer, 'payments/payment-object-asset'), {
      ...minimalPayment(),
      asset: { code: 'USDC', issuer: 'G' + 'B'.repeat(55), type: 'credit_alphanum4' },
    }));
  });

  test('rejects spoofed payerId, invalid amounts/status, unknown keys and invalid types on create', async () => {
    const payer = clientUser('payer-1');
    const path = 'payments/payment-1';
    await assertFails(setDoc(doc(payer, path), minimalPayment('someone-else')));
    await assertFails(setDoc(doc(payer, path), { ...minimalPayment(), amount: 0 }));
    await assertFails(setDoc(doc(payer, path), { ...minimalPayment(), amount: -5 }));
    await assertFails(setDoc(doc(payer, path), { ...minimalPayment(), amount: '10' }));
    await assertFails(setDoc(doc(payer, path), { ...minimalPayment(), amount: 1000000000 }));
    await assertFails(setDoc(doc(payer, path), { ...minimalPayment(), status: 'paid' }));
    await assertFails(setDoc(doc(payer, path), { ...minimalPayment(), status: 'completed' }));
    await assertFails(setDoc(doc(payer, path), { payerId: 'payer-1', amount: 10, status: 'pending' }));
    await assertFails(setDoc(doc(payer, path), { ...minimalPayment(), payeeId: 9 }));
    await assertFails(setDoc(doc(payer, path), { ...minimalPayment(), admin: true }));
    await assertFails(setDoc(doc(payer, path), { ...minimalPayment(), paidAt: serverTimestamp() }));
    await assertFails(setDoc(doc(payer, path), { ...minimalPayment(), failureReason: 'nope' }));
    await assertFails(setDoc(doc(payer, path), { ...minimalPayment(), memo: 42 }));
    await assertFails(setDoc(doc(payer, path), { ...minimalPayment(), createdAt: { bad: true } }));
    await assertFails(setDoc(doc(payer, path), { ...minimalPayment(), asset: '' }));
    await assertFails(setDoc(doc(payer, path), { ...minimalPayment(), asset: { issuer: 'G' } }));
    await assertFails(setDoc(doc(payer, path), { ...minimalPayment(), asset: { code: 'USDC', extra: true } }));
    await assertFails(setDoc(doc(payer, path), { ...minimalPayment(), id: 'different-payment-id' }));
    const publicDb = environment.unauthenticatedContext().firestore();
    await assertFails(setDoc(doc(publicDb, path), minimalPayment()));
  });

  test('only payer, payee and admin can read a payment', async () => {
    await seed('payments/payment-1', minimalPayment());
    await assertSucceeds(getDoc(doc(clientUser('payer-1'), 'payments/payment-1')));
    await assertSucceeds(getDoc(doc(clientUser('payee-1'), 'payments/payment-1')));
    await assertSucceeds(getDoc(doc(admin(), 'payments/payment-1')));
    await assertFails(getDoc(doc(clientUser('payer-2'), 'payments/payment-1')));
    await assertFails(getDoc(doc(environment.unauthenticatedContext().firestore(), 'payments/payment-1')));
  });

  test('valid pending status transitions succeed for payer and admin', async () => {
    await seed('payments/payment-1', minimalPayment());
    const payer = clientUser('payer-1');
    await assertSucceeds(updateDoc(doc(payer, 'payments/payment-1'), {
      status: 'paid',
      paidAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    }));
    await seed('payments/payment-2', minimalPayment());
    await assertSucceeds(updateDoc(doc(admin(), 'payments/payment-2'), { status: 'cancelled' }));
    await seed('payments/payment-3', minimalPayment());
    await assertSucceeds(updateDoc(doc(payer, 'payments/payment-3'), { status: 'failed', failureReason: 'declined' }));
    await seed('payments/payment-4', minimalPayment());
    await assertSucceeds(updateDoc(doc(payer, 'payments/payment-4'), { updatedAt: serverTimestamp() }));
  });

  test('rejects invalid transitions and terminal-state rewrites', async () => {
    await seed('payments/payment-1', minimalPayment());
    const payer = clientUser('payer-1');
    const adminDb = admin();
    await assertFails(updateDoc(doc(payer, 'payments/payment-1'), { status: 'completed' }));
    await assertFails(updateDoc(doc(payer, 'payments/payment-1'), { status: 'approved' }));
    await seed('payments/payment-paid', { ...minimalPayment(), status: 'paid' });
    await assertFails(updateDoc(doc(payer, 'payments/payment-paid'), { status: 'pending' }));
    await assertFails(updateDoc(doc(adminDb, 'payments/payment-paid'), { status: 'cancelled' }));
    await assertFails(updateDoc(doc(payer, 'payments/payment-paid'), { updatedAt: serverTimestamp() }));
  });

  test('rejects immutable field tampering and unauthorized updates', async () => {
    await seed('payments/payment-1', richPayment());
    const payer = clientUser('payer-1');
    const adminDb = admin();
    const path = 'payments/payment-1';
    await assertFails(updateDoc(doc(payer, path), { payerId: 'someone-else', status: 'paid' }));
    await assertFails(updateDoc(doc(payer, path), { payeeId: 'attacker', status: 'paid' }));
    await assertFails(updateDoc(doc(payer, path), { amount: 999, status: 'paid' }));
    await assertFails(updateDoc(doc(payer, path), { asset: 'XLM', status: 'paid' }));
    await assertFails(updateDoc(doc(payer, path), { assetCode: 'XLM', status: 'paid' }));
    await assertFails(updateDoc(doc(payer, path), { memo: 'tampered', status: 'paid' }));
    await assertFails(updateDoc(doc(payer, path), { reference: 'tampered', status: 'paid' }));
    await assertFails(updateDoc(doc(payer, path), { paymentReference: 'tampered', status: 'paid' }));
    await assertFails(updateDoc(doc(payer, path), { txHash: 'b'.repeat(64), status: 'paid' }));
    await assertFails(updateDoc(doc(payer, path), { invoiceId: 'other-invoice', status: 'paid' }));
    await assertFails(updateDoc(doc(payer, path), { createdAt: serverTimestamp(), status: 'paid' }));
    await assertFails(updateDoc(doc(adminDb, path), { extra: 'not-allowed', status: 'paid' }));
    await assertSucceeds(updateDoc(doc(payer, path), { status: 'paid' }));
    await assertFails(updateDoc(doc(clientUser('unrelated'), path), { status: 'paid' }));
    await assertFails(updateDoc(doc(clientUser('payee-1'), path), { status: 'paid' }));
  });

  test('only admin can delete a payment', async () => {
    await seed('payments/payment-1', minimalPayment());
    await assertFails(deleteDoc(doc(clientUser('payer-1'), 'payments/payment-1')));
    await assertSucceeds(deleteDoc(doc(admin(), 'payments/payment-1')));
  });
});

// ============================================
// delegation_requests/{requestId}
// ============================================
describe('delegation_requests', () => {
  test('sales rep can create a pending request and read it back; admin can read any', async () => {
    const rep = salesRep('rep-1');
    await assertSucceeds(setDoc(doc(rep, 'delegation_requests/delegation-1'), delegationPayload()));
    await assertSucceeds(getDoc(doc(rep, 'delegation_requests/delegation-1')));
    await assertSucceeds(getDocs(query(
      collection(rep, 'delegation_requests'),
      where('salesRepRequesterId', '==', 'rep-1'),
    )));
    await assertSucceeds(getDoc(doc(admin(), 'delegation_requests/delegation-1')));
    await assertSucceeds(getDocs(collection(admin(), 'delegation_requests')));
  });

  test('other reps, clients and unauthenticated callers cannot read a request', async () => {
    await seed('delegation_requests/delegation-1', {
      ...delegationPayload(),
      requestDate: '2026-01-01T00:00:00.000Z',
    });
    await assertFails(getDoc(doc(salesRep('rep-2'), 'delegation_requests/delegation-1')));
    await assertFails(getDoc(doc(clientUser('client-1'), 'delegation_requests/delegation-1')));
    await assertFails(getDoc(doc(environment.unauthenticatedContext().firestore(), 'delegation_requests/delegation-1')));
  });

  test('create binds owner fields to auth uid and rejects spoofing or extra keys', async () => {
    const rep = salesRep('rep-1');
    const path = 'delegation_requests/delegation-1';
    await assertFails(setDoc(doc(rep, path), delegationPayload('rep-2', { id: 'delegation-1' })));
    await assertFails(setDoc(doc(rep, path), delegationPayload('rep-1', { createdBy: 'rep-2' })));
    await assertFails(setDoc(doc(rep, path), delegationPayload('rep-1', { requesterId: 'rep-2' })));
    await assertFails(setDoc(doc(rep, path), delegationPayload('rep-1', { adminId: 'admin-1' })));
    await assertFails(setDoc(doc(rep, path), delegationPayload('rep-1', { responseDate: serverTimestamp() })));
    await assertFails(setDoc(doc(rep, path), delegationPayload('rep-1', { reasonRejeicao: 'nope' })));
    await assertFails(setDoc(doc(rep, path), delegationPayload('rep-1', { status: 'approved' })));
    await assertFails(setDoc(doc(rep, path), delegationPayload('rep-1', { id: 'other-id' })));
    await assertFails(setDoc(doc(rep, path), delegationPayload('rep-1', { salesRepRequesterName: '' })));
    await assertFails(setDoc(doc(rep, path), delegationPayload('rep-1', { salesRepRequesterName: 42 })));
    await assertFails(setDoc(doc(clientUser('rep-1'), path), delegationPayload()));
    await assertFails(setDoc(doc(environment.unauthenticatedContext().firestore(), path), delegationPayload()));
  });

  test('create validates client list, totalClients and requestDate shape', async () => {
    const rep = salesRep('rep-1');
    const path = 'delegation_requests/delegation-1';
    await assertFails(setDoc(doc(rep, path), delegationPayload('rep-1', { clientsRequested: [], totalClients: 0 })));
    await assertFails(setDoc(doc(rep, path), delegationPayload('rep-1', { totalClients: 2 })));
    await assertFails(setDoc(doc(rep, path), delegationPayload('rep-1', { totalClients: '1' })));
    await assertFails(setDoc(doc(rep, path), delegationPayload('rep-1', {
      clientsRequested: [{ ...clientEntry(), extra: 'nope' }],
    })));
    await assertFails(setDoc(doc(rep, path), delegationPayload('rep-1', {
      clientsRequested: [{ clientName: 'Missing id', taxId: '1', email: 'a@b.co' }],
    })));
    await assertFails(setDoc(doc(rep, path), delegationPayload('rep-1', {
      clientsRequested: [clientEntry({ email: 'not-an-email' })],
    })));
    await assertFails(setDoc(doc(rep, path), delegationPayload('rep-1', {
      clientsRequested: [clientEntry({ clientId: 7 })],
    })));
    await assertFails(setDoc(doc(rep, path), delegationPayload('rep-1', {
      clientsRequested: [clientEntry({ salesRepAtualId: 7 })],
    })));
    await assertFails(setDoc(doc(rep, path), delegationPayload('rep-1', {
      clientsRequested: 'not-a-list',
    })));
    await assertFails(setDoc(doc(rep, path), delegationPayload('rep-1', { requestDate: 'yesterday' })));
    await assertFails(setDoc(doc(rep, path), delegationPayload('rep-1', { requestDate: { seconds: 1 } })));
    const tooManyClients = Array.from({ length: 6 }, (_, i) => clientEntry({ clientId: `client-${i}` }));
    await assertFails(setDoc(doc(rep, path), delegationPayload('rep-1', {
      clientsRequested: tooManyClients,
      totalClients: tooManyClients.length,
    })));
    const twoClients = [clientEntry(), clientEntry({ clientId: 'client-2', clientName: 'Beta' })];
    await assertSucceeds(setDoc(doc(rep, path), delegationPayload('rep-1', {
      clientsRequested: twoClients,
      totalClients: twoClients.length,
    })));
    const fiveClients = Array.from({ length: 5 }, (_, i) => clientEntry({ clientId: `client-${i}` }));
    await assertSucceeds(setDoc(doc(rep, 'delegation_requests/delegation-5'), delegationPayload('rep-1', {
      id: 'delegation-5',
      clientsRequested: fiveClients,
      totalClients: fiveClients.length,
    })));
  });

  test('admin can approve or reject a pending request with bound adminId and valid transitions', async () => {
    await seed('delegation_requests/delegation-1', delegationPayload());
    await assertSucceeds(updateDoc(doc(admin('admin-1'), 'delegation_requests/delegation-1'), {
      status: 'approved',
      adminId: 'admin-1',
      responseDate: serverTimestamp(),
    }));
    await seed('delegation_requests/delegation-2', delegationPayload());
    await assertSucceeds(updateDoc(doc(admin('admin-1'), 'delegation_requests/delegation-2'), {
      status: 'rejected',
      adminId: 'admin-1',
      responseDate: serverTimestamp(),
      reasonRejeicao: 'Client already owned by rep-2',
    }));
  });

  test('reps cannot self-approve, edit, or admin-tamper owner/client fields', async () => {
    await seed('delegation_requests/delegation-1', delegationPayload());
    const rep = salesRep('rep-1');
    const path = 'delegation_requests/delegation-1';
    await assertFails(updateDoc(doc(rep, path), {
      status: 'approved',
      adminId: 'rep-1',
      responseDate: serverTimestamp(),
    }));
    await assertFails(updateDoc(doc(rep, path), {
      status: 'rejected',
      adminId: 'rep-1',
      reasonRejeicao: 'self-reject',
    }));
    await assertFails(updateDoc(doc(rep, path), { salesRepRequesterName: 'Renamed' }));
    await assertFails(updateDoc(doc(rep, path), { status: 'pending' }));
    await assertFails(updateDoc(doc(salesRep('rep-2'), path), {
      status: 'approved',
      adminId: 'rep-2',
      responseDate: serverTimestamp(),
    }));
  });

  test('rejects invalid admin review updates and immutable-field tampering', async () => {
    await seed('delegation_requests/delegation-1', delegationPayload());
    const adminDb = admin('admin-1');
    const path = 'delegation_requests/delegation-1';

    await assertFails(updateDoc(doc(adminDb, path), { status: 'approved' }));
    await assertFails(updateDoc(doc(adminDb, path), {
      status: 'approved',
      adminId: 'someone-else',
      responseDate: serverTimestamp(),
    }));
    await assertFails(updateDoc(doc(adminDb, path), {
      status: 'approved',
      adminId: 'admin-1',
      responseDate: 'not-a-date',
    }));
    await assertFails(updateDoc(doc(adminDb, path), {
      status: 'approved',
      adminId: 'admin-1',
      responseDate: serverTimestamp(),
      reasonRejeicao: 42,
    }));
    await assertFails(updateDoc(doc(adminDb, path), {
      status: 'approved',
      adminId: 'admin-1',
      responseDate: serverTimestamp(),
      salesRepRequesterId: 'rep-2',
    }));
    await assertFails(updateDoc(doc(adminDb, path), {
      status: 'approved',
      adminId: 'admin-1',
      responseDate: serverTimestamp(),
      clientsRequested: [clientEntry({ clientName: 'Tampered' })],
    }));
    await assertFails(updateDoc(doc(adminDb, path), {
      status: 'approved',
      adminId: 'admin-1',
      responseDate: serverTimestamp(),
      totalClients: 2,
    }));
    await assertFails(updateDoc(doc(adminDb, path), {
      status: 'pending',
      adminId: 'admin-1',
      responseDate: serverTimestamp(),
    }));
    await assertFails(updateDoc(doc(adminDb, path), {
      status: 'cancelled',
      adminId: 'admin-1',
      responseDate: serverTimestamp(),
    }));

    await seed('delegation_requests/delegation-approved', {
      ...delegationPayload(),
      id: 'delegation-approved',
      status: 'approved',
      adminId: 'admin-1',
      responseDate: '2026-01-02T00:00:00.000Z',
    });
    await assertFails(updateDoc(doc(adminDb, 'delegation_requests/delegation-approved'), {
      status: 'rejected',
      adminId: 'admin-1',
      responseDate: serverTimestamp(),
      reasonRejeicao: 'late change',
    }));
  });

  test('owner can delete only their own pending request; admin can delete any', async () => {
    await seed('delegation_requests/delegation-1', delegationPayload());
    await assertFails(deleteDoc(doc(salesRep('rep-2'), 'delegation_requests/delegation-1')));
    await assertSucceeds(deleteDoc(doc(salesRep('rep-1'), 'delegation_requests/delegation-1')));

    await seed('delegation_requests/delegation-approved', {
      ...delegationPayload(),
      id: 'delegation-approved',
      status: 'approved',
      adminId: 'admin-1',
      responseDate: '2026-01-02T00:00:00.000Z',
    });
    await assertFails(deleteDoc(doc(salesRep('rep-1'), 'delegation_requests/delegation-approved')));
    await assertSucceeds(deleteDoc(doc(admin(), 'delegation_requests/delegation-approved')));
  });
});
