import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { assertFails, assertSucceeds, initializeTestEnvironment, type RulesTestEnvironment } from '@firebase/rules-unit-testing';
import { collection, doc, getDoc, getDocs, query, setDoc, setLogLevel, updateDoc, where } from 'firebase/firestore';

let environment: RulesTestEnvironment;

const projectId = 'demo-ai-bora';
const invoice = { clientId: 'client-a', totalAmount: 100, status: 'pending' };
const proposal = { amount: 100, email: 'owner@example.test', status: 'pending', createdBy: 'staff' };
const serviceRequest = {
  name: 'Customer', email: 'owner@example.test', phone: '', company: '', services: ['Strategy'],
  source: 'Website - Simple Request', status: 'pending', createdAt: '2026-01-01T00:00:00.000Z',
  category: 'potential',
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

function client(id: string, email = 'owner@example.test') {
  return environment.authenticatedContext('client:' + id, { role: 'client', clientId: id, clientEmail: email }).firestore();
}

function admin() {
  return environment.authenticatedContext('staff', { role: 'admin' }).firestore();
}

async function seed(path: string, data: Record<string, unknown>) {
  await environment.withSecurityRulesDisabled((context) => setDoc(doc(context.firestore(), path), data));
}

test('invoice owner can read their invoice and cannot read another client’s invoice', async () => {
  await seed('invoices/invoice-a', invoice);
  await seed('invoices/invoice-b', { ...invoice, clientId: 'client-b' });
  await assertSucceeds(getDoc(doc(client('client-a'), 'invoices/invoice-a')));
  await assertFails(getDoc(doc(client('client-a'), 'invoices/invoice-b')));
  await assertSucceeds(getDocs(query(collection(client('client-a'), 'invoices'), where('clientId', '==', 'client-a'))));
});

test('invoice creation and manually paid status are restricted to staff and admin respectively', async () => {
  await assertFails(setDoc(doc(client('client-a'), 'invoices/unauthorized'), invoice));
  await assertSucceeds(setDoc(doc(admin(), 'invoices/legitimate'), invoice));
  const salesRep = environment.authenticatedContext('sales-rep', { role: 'salesRep' }).firestore();
  await assertFails(updateDoc(doc(salesRep, 'invoices/legitimate'), { status: 'paid' }));
  await assertSucceeds(updateDoc(doc(admin(), 'invoices/legitimate'), { status: 'paid' }));
});

test.each(['collaboratorAddress', 'collaboratorExternalId', 'collaboratorEmail', 'paymentAttempt', 'paymentTxHash', 'pollarWalletAddress', 'splitContractId'])(
  'backend-owned invoice field %s cannot be set by browser writes',
  async (field) => {
    await assertFails(setDoc(doc(admin(), 'invoices/invalid'), { ...invoice, [field]: 'server-value' }));
    await seed('invoices/legitimate', invoice);
    await assertFails(updateDoc(doc(admin(), 'invoices/legitimate'), { [field]: 'server-value' }));
  },
);

test('payment links require admin or matching client ID and support owner queries', async () => {
  await seed('payment_links/link-a', { clientId: 'client-a' });
  await assertFails(getDoc(doc(environment.unauthenticatedContext().firestore(), 'payment_links/link-a')));
  await assertFails(getDoc(doc(client('client-b'), 'payment_links/link-a')));
  await assertSucceeds(getDoc(doc(client('client-a'), 'payment_links/link-a')));
  await assertSucceeds(getDoc(doc(admin(), 'payment_links/link-a')));
  await assertSucceeds(getDocs(query(collection(client('client-a'), 'payment_links'), where('clientId', '==', 'client-a'))));
});

test('staff can maintain clients, while a magic-link session reads only its own record', async () => {
  await assertSucceeds(setDoc(doc(admin(), 'clients/client-a'), { name: 'First client' }));
  const salesRep = environment.authenticatedContext('sales-rep', { role: 'salesRep' }).firestore();
  await assertSucceeds(setDoc(doc(salesRep, 'clients/client-b'), { name: 'Second client' }));
  await assertSucceeds(getDoc(doc(client('client-a'), 'clients/client-a')));
  await assertFails(getDoc(doc(client('client-a'), 'clients/client-b')));
});

test('Pollar identity is assigned by a trusted writer and visible to its owner', async () => {
  const user = environment.authenticatedContext('collaborator-a').firestore();
  await assertFails(setDoc(doc(user, 'collaborators/collaborator-a'), { pollarExternalId: 'external-account' }));
  await seed('collaborators/collaborator-a', { pollarExternalId: 'assigned-by-backend' });
  await assertSucceeds(getDoc(doc(user, 'collaborators/collaborator-a')));
});

test('public simple requests have a narrow create shape and verified-email owner reads', async () => {
  const publicDb = environment.unauthenticatedContext().firestore();
  await assertSucceeds(setDoc(doc(publicDb, 'requests/request-1'), serviceRequest));
  await assertFails(getDoc(doc(publicDb, 'requests/request-1')));
  await assertFails(setDoc(doc(publicDb, 'requests/request-2'), { ...serviceRequest, clientId: 'some-client' }));
  const matching = query(collection(client('client-a'), 'requests'), where('email', '==', serviceRequest.email));
  await assertSucceeds(getDocs(matching));
  await assertFails(getDoc(doc(client('client-b', 'other@example.test'), 'requests/request-1')));
});

test('proposal creation uses the current front-end fields and the authenticated author', async () => {
  await assertSucceeds(setDoc(doc(admin(), 'proposals/proposal-valid'), proposal));
  await assertFails(setDoc(doc(admin(), 'proposals/proposal-invalid'), { ...proposal, createdBy: 'another-user' }));
  await assertFails(getDoc(doc(environment.unauthenticatedContext().firestore(), 'proposals/proposal-valid')));
});

test('Firestore audit collections are backend write only', async () => {
  for (const name of ['audit_logs', 'sessionLogs', 'email_records']) {
    await assertFails(setDoc(doc(admin(), name + '/entry'), { event: 'example' }));
  }
});

test('split execution jobs cannot be read or updated by client or staff sessions', async () => {
  await seed('invoice_split_jobs/invoice-a', { status: 'pending', signedSplitEnvelope: 'test' });
  for (const db of [client('client-a'), admin()]) {
    const job = doc(db, 'invoice_split_jobs/invoice-a');
    await assertFails(getDoc(job));
    await assertFails(updateDoc(job, { status: 'complete' }));
  }
});

test.each(['staff_passkeys', 'staff_passkey_challenges'])('%s are server-side records', async (collectionName) => {
  const path = collectionName + '/test-record';
  await seed(path, { uid: 'staff' });
  for (const db of [client('client-a'), admin()]) {
    await assertFails(getDoc(doc(db, path)));
    await assertFails(setDoc(doc(db, path), { uid: 'staff' }));
  }
});

test('assignee can submit progress, and task approval stays on the backend', async () => {
  await seed('tasks/task-1', { assignedA: 'collaborator-a', clientId: 'client-a', status: 'in_progress' });
  const assignee = environment.authenticatedContext('collaborator-a').firestore();
  await assertSucceeds(updateDoc(doc(assignee, 'tasks/task-1'), { status: 'in_revision' }));
  await assertFails(updateDoc(doc(assignee, 'tasks/task-1'), { status: 'approved' }));
  await assertFails(updateDoc(doc(admin(), 'tasks/task-1'), { status: 'approved' }));
});
