import { checkRateLimit, checkSharedRateLimit, verifyFirebaseIdToken } from './api/_lib/security.js';
import { writeAuditLog } from './api/_lib/audit.js';
import handler from './handlers/commission-approve.js';
import { createRequest } from './test-support/http.js';

jest.mock('./api/_lib/security.js', () => ({
  ...jest.requireActual('./api/_lib/security.js'),
  checkRateLimit: jest.fn(() => true),
  checkSharedRateLimit: jest.fn(async () => true),
  verifyFirebaseIdToken: jest.fn(),
}));

jest.mock('./api/_lib/audit.js', () => ({
  writeAuditLog: jest.fn(async () => undefined),
}));

const mockCommissionData = jest.fn();
const mockTransactionGet = jest.fn(async () => ({ data: () => mockCommissionData() }));
const mockTransactionUpdate = jest.fn();
const mockTransactionSet = jest.fn();
const mockRunTransaction = jest.fn(async (operation: (transaction: unknown) => Promise<unknown>) => operation({
  get: mockTransactionGet,
  update: mockTransactionUpdate,
  set: mockTransactionSet,
}));
const mockCommissionRef = { id: 'commission-1' };
const mockAuditRef = { id: 'audit-1' };
const mockCollection = jest.fn((name: string) => ({
  doc: () => (name === 'commissions' ? mockCommissionRef : mockAuditRef),
}));
jest.mock('./api/_lib/firebaseAdmin.js', () => ({
  ...jest.requireActual('./api/_lib/firebaseAdmin.js'),
  getFirebaseAdminDb: () => ({
    collection: (...args: unknown[]) => (mockCollection as (...a: unknown[]) => unknown)(...args),
    runTransaction: (...args: unknown[]) => (mockRunTransaction as (...a: unknown[]) => unknown)(...args),
  }),
}));

const originalConsoleError = console.error;
beforeAll(() => {
  console.error = jest.fn();
});
afterAll(() => {
  console.error = originalConsoleError;
});

beforeEach(() => {
  jest.clearAllMocks();
  jest.mocked(checkRateLimit).mockReturnValue(true);
  jest.mocked(checkSharedRateLimit).mockResolvedValue(true);
  jest.mocked(verifyFirebaseIdToken).mockResolvedValue({ uid: 'admin-1', role: 'admin' });
  jest.mocked(writeAuditLog).mockResolvedValue(undefined);
  mockCommissionData.mockReturnValue({
    invoiceId: 'invoice-1',
    salesRepId: 'rep-1',
    status: 'pending',
    salesRepAmount: 10,
  });
});

function request(body: Record<string, unknown> = { commissionId: 'commission-1' }) {
  return createRequest({
    body,
    headers: {
      'content-type': 'application/json',
      authorization: 'Bearer admin-token',
    },
  });
}

test('absent or non-admin sessions cannot approve commission payouts', async () => {
  jest.mocked(verifyFirebaseIdToken).mockResolvedValueOnce(null);
  const absent = request();
  await handler(absent.request, absent.response);
  expect(absent.sent.status).toBe(401);
  expect(mockRunTransaction).not.toHaveBeenCalled();

  jest.mocked(verifyFirebaseIdToken).mockResolvedValueOnce({ uid: 'rep-1', role: 'salesRep' });
  const rep = request();
  await handler(rep.request, rep.response);
  expect(rep.sent.status).toBe(403);
  expect(mockRunTransaction).not.toHaveBeenCalled();
});

test('admin approval updates the commission and records an audit log atomically', async () => {
  const { request: req, response, sent } = request();
  await handler(req, response);

  expect(sent.status).toBe(200);
  expect(sent.body).toMatchObject({
    success: true,
    commissionId: 'commission-1',
    status: 'paid',
    approvedBy: 'admin-1',
  });
  expect(mockTransactionGet).toHaveBeenCalledWith(mockCommissionRef);
  expect(mockTransactionUpdate).toHaveBeenCalledWith(mockCommissionRef, expect.objectContaining({
    status: 'paid',
    approvedBy: 'admin-1',
    approvedAt: expect.any(String),
  }));
  expect(mockTransactionSet).toHaveBeenCalledWith(mockAuditRef, expect.objectContaining({
    event: 'commission-approve',
    success: true,
    actorUid: 'admin-1',
    actorRole: 'admin',
    commissionId: 'commission-1',
    approvedBy: 'admin-1',
    targetUid: 'rep-1',
    invoiceId: 'invoice-1',
    timestamp: expect.any(String),
  }));
});

test('approving a commission already paid by another admin conflicts', async () => {
  mockCommissionData.mockReturnValue({
    invoiceId: 'invoice-1',
    salesRepId: 'rep-1',
    status: 'paid',
    approvedBy: 'other-admin',
  });
  const { request: req, response, sent } = request();
  await handler(req, response);

  expect(sent.status).toBe(409);
  expect(mockTransactionUpdate).not.toHaveBeenCalled();
  expect(writeAuditLog).toHaveBeenCalledWith(expect.objectContaining({
    success: false,
    reason: 'conflict',
    actorUid: 'admin-1',
  }));
});

test('same-admin idempotent approval still writes an audit entry', async () => {
  mockCommissionData.mockReturnValue({
    invoiceId: 'invoice-1',
    salesRepId: 'rep-1',
    status: 'paid',
    approvedBy: 'admin-1',
    approvedAt: '2026-01-01T00:00:00.000Z',
  });
  const { request: req, response, sent } = request();
  await handler(req, response);

  expect(sent.status).toBe(200);
  expect(sent.body).toMatchObject({ success: true, alreadyPaid: true });
  expect(mockTransactionUpdate).not.toHaveBeenCalled();
  expect(mockTransactionSet).toHaveBeenCalledWith(mockAuditRef, expect.objectContaining({
    success: true,
    actorUid: 'admin-1',
    approvedBy: 'admin-1',
    commissionId: 'commission-1',
    alreadyPaid: true,
  }));
});
