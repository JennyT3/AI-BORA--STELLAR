import { checkSharedRateLimit, verifyFirebaseIdToken } from './api/_lib/security.js';
import handler from './handlers/task-approve.js';
import { createRequest } from './test-support/http.js';

jest.mock('./api/_lib/security.js', () => ({
  ...jest.requireActual('./api/_lib/security.js'),
  checkRateLimit: jest.fn(() => true),
  checkSharedRateLimit: jest.fn(async () => true),
  verifyFirebaseIdToken: jest.fn(),
}));

const mockRunTransaction = jest.fn();
const mockDocument = { id: 'task-1' };
jest.mock('./api/_lib/firebaseAdmin.js', () => ({
  getFirebaseAdminDb: () => ({
    collection: () => ({ doc: () => mockDocument }),
    runTransaction: mockRunTransaction,
  }),
}));

beforeEach(() => jest.clearAllMocks());

test('absent session returns 401', async () => {
  jest.mocked(verifyFirebaseIdToken).mockResolvedValue(null);
  const { request, response, sent } = createRequest({ body: { taskId: 'task-1', action: 'approve' } });
  await handler(request, response);
  expect(sent.status).toBe(401);
  expect(mockRunTransaction).not.toHaveBeenCalled();
});

test('sales representative returns 403', async () => {
  jest.mocked(verifyFirebaseIdToken).mockResolvedValue({ uid: 'staff', role: 'salesRep' });
  const { request, response, sent } = createRequest({ body: { taskId: 'task-1', action: 'approve' } });
  await handler(request, response);
  expect(sent.status).toBe(403);
  expect(checkSharedRateLimit).not.toHaveBeenCalled();
});

test('admin reviews a task and records the decision in one transaction', async () => {
  jest.mocked(verifyFirebaseIdToken).mockResolvedValue({ uid: 'reviewer', role: 'admin' });
  const transaction = {
    get: jest.fn(async () => ({ data: () => ({ status: 'in_review' }) })),
    update: jest.fn(),
  };
  mockRunTransaction.mockImplementationOnce((operation) => operation(transaction));
  const { request, response, sent } = createRequest({ body: { taskId: 'task-1', action: 'approve' } });
  await handler(request, response);
  expect(sent.status).toBe(200);
  expect(sent.body).toMatchObject({
    previousStatus: 'in_review',
    newStatus: 'approved',
    task: { reviewHistory: [{ action: 'approve', by: 'reviewer' }] },
  });
  expect(transaction.get).toHaveBeenCalledWith(mockDocument);
  expect(transaction.update).toHaveBeenCalledWith(mockDocument, expect.objectContaining({ status: 'approved' }));
});

test('already reviewed tasks produce a conflict', async () => {
  jest.mocked(verifyFirebaseIdToken).mockResolvedValue({ uid: 'reviewer', role: 'admin' });
  const transaction = {
    get: jest.fn(async () => ({ data: () => ({ status: 'approved' }) })),
    update: jest.fn(),
  };
  mockRunTransaction.mockImplementationOnce((operation) => operation(transaction));
  const { request, response, sent } = createRequest({ body: { taskId: 'task-1', action: 'reject' } });
  await handler(request, response);
  expect(sent.status).toBe(409);
  expect(transaction.update).not.toHaveBeenCalled();
});

test('another review waits until requested revisions are resubmitted', async () => {
  jest.mocked(verifyFirebaseIdToken).mockResolvedValue({ uid: 'reviewer', role: 'admin' });
  const transaction = {
    get: jest.fn(async () => ({ data: () => ({
      status: 'in_revision',
      lastReviewAction: 'request_revision',
      reviewedAt: '2026-01-01T12:00:00.000Z',
      deliveryData: '2026-01-01T11:00:00.000Z',
    }) })),
    update: jest.fn(),
  };
  mockRunTransaction.mockImplementationOnce((operation) => operation(transaction));
  const { request, response, sent } = createRequest({ body: { taskId: 'task-1', action: 'approve' } });
  await handler(request, response);
  expect(sent.status).toBe(409);
  expect(transaction.update).not.toHaveBeenCalled();
});
