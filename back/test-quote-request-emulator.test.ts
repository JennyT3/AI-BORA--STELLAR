import { deleteApp, initializeApp } from 'firebase-admin/app';
import { getFirestore, type Firestore } from 'firebase-admin/firestore';
import quoteRequest from './handlers/quote-request.js';
import { createRequest } from './test-support/http.js';

const mockSendEmail = jest.fn(async (_email: unknown, _options: unknown) => ({ data: { id: 'confirm-1' } }));
jest.mock('resend', () => ({
  Resend: jest.fn(() => ({ emails: { send: mockSendEmail } })),
}));

const originalEmailKey = process.env.RESEND_API_KEY;
let app: ReturnType<typeof initializeApp>;
let db: Firestore;

beforeAll(() => {
  if (!process.env.FIRESTORE_EMULATOR_HOST) {
    throw new Error('Run the Firestore emulator before running API integration tests.');
  }
  app = initializeApp({ projectId: 'demo-ai-bora' });
  db = getFirestore(app);
  process.env.RESEND_API_KEY = 'test-key';
});

afterAll(async () => {
  if (originalEmailKey === undefined) delete process.env.RESEND_API_KEY;
  else process.env.RESEND_API_KEY = originalEmailKey;
  if (db) await db.terminate();
  if (app) await deleteApp(app);
});

const quote = {
  submissionId: 'a'.repeat(32),
  name: ' Quote Client ',
  email: ' Example@Example.test ',
  phone: '+351 900 123 456',
  website: 'example.test',
  notes: 'Please include accessibility work.',
  salesRepId: 'quote-rep',
  services: ['Web design', 'Web design'],
  marcas: [{ name: 'Example', social: ['linkedin'] }],
};

test('records one linked quote and lead and sends one acknowledgement on retry', async () => {
  await db.collection('salesReps').doc('quote-rep').set({ active: true });
  const first = createRequest({ body: { ...quote, category: 'active', clientId: 'untrusted' } });
  await quoteRequest(first.request, first.response);
  expect(first.sent.status).toBe(201);
  const { requestId } = first.sent.body as { requestId: string };
  const request = await db.collection('requests').doc(requestId).get();

  expect(request.data()).toMatchObject({
    name: 'Quote Client', email: 'example@example.test', source: 'Simulador', status: 'pending',
    services: ['Web design'], salesRepId: 'quote-rep', website: 'https://example.test/',
    marcas: [{ name: 'Example', social: ['linkedin'] }],
  });
  const client = await db.collection('clients').doc(request.get('clientId')).get();
  expect(client.data()).toMatchObject({ category: 'potential', requestId, salesRepId: 'quote-rep' });
  expect(client.id).not.toBe('untrusted');
  expect(first.sent.body).not.toHaveProperty('clientId');

  const retry = createRequest({ body: quote });
  await quoteRequest(retry.request, retry.response);
  expect(retry.sent.status).toBe(200);
  expect(retry.sent.body).toEqual(first.sent.body);
  const leads = await db.collection('clients').where('requestId', '==', requestId).get();
  expect(leads.size).toBe(1);
  expect(mockSendEmail).toHaveBeenCalledTimes(1);
  expect(mockSendEmail).toHaveBeenCalledWith(
    expect.objectContaining({ to: ['example@example.test'], subject: 'We received your quote request' }),
    { idempotencyKey: `quote-confirmation/${requestId}` },
  );

  const changed = createRequest({ body: { ...quote, services: ['Content creation'] } });
  await quoteRequest(changed.request, changed.response);
  expect(changed.sent.status).toBe(409);
  expect((await request.ref.get()).get('services')).toEqual(['Web design']);
});

test('invalid form entries return a validation error without creating a request', async () => {
  const submissionId = 'b'.repeat(32);
  const { request, response, sent } = createRequest({ body: { ...quote, submissionId, services: [] } });
  await quoteRequest(request, response);
  expect(sent.status).toBe(400);
  expect((await db.collection('requests').doc(`sol-${submissionId}`).get()).exists).toBe(false);
});

test('duplicate quote submissions are rate-limited per email', async () => {
  const originalVercel = process.env.VERCEL;
  process.env.VERCEL = '1';
  const statuses: number[] = [];
  try {
    for (let index = 0; index < 6; index += 1) {
      const { request, response, sent } = createRequest({
        headers: { 'content-type': 'application/json', 'x-vercel-forwarded-for': '198.51.100.10' },
        body: {
          ...quote,
          email: 'rate-limit@example.test',
          submissionId: String(index).padStart(32, 'c'),
        },
      });
      await quoteRequest(request, response);
      statuses.push(sent.status);
    }
  } finally {
    if (originalVercel === undefined) delete process.env.VERCEL;
    else process.env.VERCEL = originalVercel;
  }
  expect(statuses.slice(0, 5)).toEqual([201, 201, 201, 201, 201]);
  expect(statuses[5]).toBe(429);
});
