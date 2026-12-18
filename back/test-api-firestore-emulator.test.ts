import { createHash } from 'node:crypto';
import { deleteApp, initializeApp } from 'firebase-admin/app';
import { getFirestore, Timestamp, type Firestore } from 'firebase-admin/firestore';
import { clientLoginTokenId } from './api/_lib/clientLogin.js';
import { checkSharedRateLimit } from './api/_lib/security.js';
import validateLogin from './handlers/client-login-validate.js';
import issueLogin from './handlers/client-magic-link.js';
import publicProposal from './handlers/public-proposal.js';
import { createRequest } from './test-support/http.js';

jest.mock('./api/_lib/firebaseAdmin.js', () => ({
  ...jest.requireActual('./api/_lib/firebaseAdmin.js'),
  getFirebaseAdminAuth: () => ({
    getUser: jest.fn(async () => ({ uid: 'client:test-client' })),
    createCustomToken: mockCreateToken,
  }),
}));

const mockCreateToken = jest.fn(async (_uid: string, _claims: Record<string, unknown>) => 'test-custom-token');
const mockSendEmail = jest.fn(async (_input: { to: string[]; html: string }) => ({ error: null }));
jest.mock('resend', () => ({
  Resend: jest.fn(() => ({ emails: { send: mockSendEmail } })),
}));
const projectId = 'demo-ai-bora';
let app: ReturnType<typeof initializeApp>;
let db: Firestore;

beforeAll(() => {
  if (!process.env.FIRESTORE_EMULATOR_HOST) {
    throw new Error('Run the Firestore emulator before running API integration tests.');
  }
  app = initializeApp({ projectId });
  db = getFirestore(app);
});

afterAll(async () => {
  if (db) await db.terminate();
  if (app) await deleteApp(app);
});

test('shared rate limiter enforces a persistent recipient budget', async () => {
  const options = { name: 'emulator-test', limit: 3, windowMs: 24 * 60 * 60_000, keyOverride: 'person@example.test' };
  for (let index = 0; index < options.limit; index += 1) {
    const { request, response } = createRequest();
    expect(await checkSharedRateLimit(request, response, options)).toBe(true);
  }
  const { request, response, sent } = createRequest();
  expect(await checkSharedRateLimit(request, response, options)).toBe(false);
  expect(sent.status).toBe(429);
  const key = createHash('sha256')
    .update(JSON.stringify([options.name, options.keyOverride]))
    .digest('hex');
  const rateLimitDoc = await db.collection('api_rate_limits').doc(key).get();
  expect(rateLimitDoc.get('expiresAt')).toBeInstanceOf(Timestamp);
  expect((rateLimitDoc.get('expiresAt') as Timestamp).toMillis()).toBeGreaterThan(Date.now());
});

test('valid magic link is consumed and mints an identity bound to the client record', async () => {
  const token = 'a'.repeat(48);
  await db.collection('clients').doc('test-client').set({
    email: ' Case@Example.test ', category: 'client', response: 'yes',
  });
  const login = db.collection('client_logins').doc(clientLoginTokenId(token));
  await login.set({
    clientId: 'test-client',
    email: 'case@example.test',
    expiresAt: new Date(Date.now() + 60_000).toISOString(),
    used: false,
  });
  const { request, response, sent } = createRequest({ body: { token } });
  await validateLogin(request, response);
  expect(sent.status).toBe(200);
  expect((await login.get()).data()?.used).toBe(true);
  expect(mockCreateToken).toHaveBeenCalledWith('client:test-client', {
    role: 'client',
    clientId: 'test-client',
    clientEmail: 'case@example.test',
  });
});

test('payment sign-in sends a scoped link for the matching client without disclosing lookup results', async () => {
  await db.collection('clients').doc('checkout-owner').set({
    name: 'A & B', email: 'checkout@example.test', category: 'client', response: 'yes',
  });
  await db.collection('payment_links').doc('linked-invoice').set({ clientId: 'checkout-owner' });
  const body = { email: 'checkout@example.test', returnTo: '/payment/linked-invoice' };
  const known = createRequest({ body });
  await issueLogin(known.request, known.response);
  const unknown = createRequest({ body: { ...body, email: 'another@example.test' } });
  await issueLogin(unknown.request, unknown.response);

  expect(known.sent.status).toBe(200);
  expect(unknown.sent.status).toBe(200);
  expect(known.sent.body).toEqual(unknown.sent.body);
  expect(mockSendEmail).toHaveBeenCalledTimes(1);
  expect(mockSendEmail).toHaveBeenCalledWith(expect.objectContaining({
    to: ['checkout@example.test'],
    html: expect.stringContaining('A &amp; B'),
  }));

  const html = mockSendEmail.mock.calls[0][0].html;
  const token = html.match(/\/client\/login\?returnTo=%2Fpayment%2Flinked-invoice#([0-9a-f]{48})/)?.[1];
  expect(token).toBeDefined();
  expect(html).not.toContain('/client/login/' + token);
  const login = await db.collection('client_logins').doc(clientLoginTokenId(token!)).get();
  expect(login.data()).toMatchObject({ clientId: 'checkout-owner', email: 'checkout@example.test' });
  expect(login.data()).not.toHaveProperty('token');
});

test('new magic links use a 5-minute fragment token and reject reuse with 401', async () => {
  mockSendEmail.mockClear();
  await db.collection('clients').doc('fragment-owner').set({
    name: 'Fragment Client', email: 'fragment@example.test', category: 'client', response: 'yes',
  });
  const issued = createRequest({ body: { email: 'fragment@example.test' } });
  await issueLogin(issued.request, issued.response);
  expect(issued.sent.status).toBe(200);
  expect(mockSendEmail).toHaveBeenCalledTimes(1);

  const html = mockSendEmail.mock.calls[0][0].html as string;
  const rawLink = html.match(/href="([^"]*\/client\/login[^"]*)"/)?.[1]?.replace(/&amp;/g, '&');
  expect(rawLink).toBeDefined();
  const url = new URL(rawLink!);
  expect(url.pathname).toBe('/client/login');
  const token = url.hash.replace(/^#/, '');
  expect(token).toMatch(/^[0-9a-f]{48}$/);
  expect(url.pathname).not.toContain(token);
  expect(url.search).not.toContain(token);
  expect([...url.searchParams.values()]).not.toContain(token);

  const login = await db.collection('client_logins').doc(clientLoginTokenId(token)).get();
  const expiresAt = Date.parse(String(login.data()?.expiresAt));
  expect(expiresAt).toBeGreaterThan(Date.now());
  expect(expiresAt - Date.now()).toBeLessThanOrEqual(5 * 60_000 + 2_000);
  const expireAt = login.data()?.expireAt;
  expect(expireAt).toBeInstanceOf(Timestamp);
  expect((expireAt as Timestamp).toMillis()).toBe(expiresAt);

  const first = createRequest({ body: { token } });
  await validateLogin(first.request, first.response);
  expect(first.sent.status).toBe(200);

  const second = createRequest({ body: { token } });
  await validateLogin(second.request, second.response);
  expect(second.sent.status).toBe(401);
});

test('proposal view returns only shared fields and rejects expired links', async () => {
  const validToken = 'p'.repeat(32);
  const expiredToken = 'q'.repeat(32);
  await db.collection('proposals').doc('view-active').set({
    accessToken: validToken, validUntil: new Date(Date.now() + 60_000).toISOString(),
    client: 'Example Client', email: 'private@example.test', amount: 100, services: ['Design'],
  });
  await db.collection('proposals').doc('view-expired').set({
    accessToken: expiredToken, validUntil: new Date(Date.now() - 60_000).toISOString(),
  });

  const valid = createRequest({ body: { token: validToken } });
  await publicProposal(valid.request, valid.response);
  expect(valid.sent.status).toBe(200);
  expect(valid.sent.headers.get('cache-control')).toBe('no-store');
  const payload = valid.sent.body as { proposal: Record<string, unknown> };
  expect(payload.proposal).toMatchObject({ client: 'Example Client', amount: 100, services: ['Design'] });
  expect(payload.proposal).not.toHaveProperty('email');
  expect(payload.proposal).not.toHaveProperty('accessToken');

  const expired = createRequest({ body: { token: expiredToken, response: 'yes' } });
  await publicProposal(expired.request, expired.response);
  expect(expired.sent.status).toBe(410);
});

test('an accepted proposal records the client response and its service task together', async () => {
  const token = 'r'.repeat(32);
  const proposal = db.collection('proposals').doc('accepted-proposal');
  await proposal.set({
    accessToken: token, validUntil: new Date(Date.now() + 60_000).toISOString(), services: ['Design'],
    client: 'Example Client', clientId: 'accepting-client', amount: 100,
  });
  const client = db.collection('clients').doc('accepting-client');
  await client.set({ category: 'potential', email: 'person@example.test' });

  const { request, response, sent } = createRequest({ body: { token, response: 'yes' } });
  await publicProposal(request, response);
  expect(sent.status).toBe(200);
  expect((await proposal.get()).data()).toMatchObject({ response: 'yes', status: 'accepted' });
  expect((await client.get()).data()).toMatchObject({ response: 'yes', category: 'client' });
  const created = await db.collection('tasks').where('proposalId', '==', proposal.id).get();
  expect(created.docs.map((task) => task.data())).toMatchObject([{ title: 'Design', status: 'available' }]);
});
