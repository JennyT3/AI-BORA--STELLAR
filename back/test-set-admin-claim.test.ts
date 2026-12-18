import { checkRateLimit, checkSharedRateLimit, verifyFirebaseIdToken } from './api/_lib/security.js';
import { writeAuditLog } from './api/_lib/audit.js';
import handler from './handlers/set-admin-claim.js';
import { createRequest } from './test-support/http.js';

const mockGetUser = jest.fn();
const mockGetUserByEmail = jest.fn();
const mockSetCustomUserClaims = jest.fn();
jest.mock('./api/_lib/security.js', () => ({
  ...jest.requireActual('./api/_lib/security.js'),
  getFirebaseAdminAuth: async () => ({
    getUser: (...args: unknown[]) => mockGetUser(...args),
    getUserByEmail: (...args: unknown[]) => mockGetUserByEmail(...args),
    setCustomUserClaims: (...args: unknown[]) => mockSetCustomUserClaims(...args),
  }),
  checkRateLimit: jest.fn(() => true),
  checkSharedRateLimit: jest.fn(async () => true),
  verifyFirebaseIdToken: jest.fn(),
}));

jest.mock('./api/_lib/audit.js', () => ({
  writeAuditLog: jest.fn(async () => undefined),
}));

jest.mock('./api/_lib/firebaseAdmin.js', () => ({
  ...jest.requireActual('./api/_lib/firebaseAdmin.js'),
  getFirebaseAdminDb: () => ({}),
}));

const originalApiKey = process.env.INTERNAL_API_KEY;
const originalConsoleError = console.error;

beforeAll(() => {
  console.error = jest.fn();
});

afterAll(() => {
  console.error = originalConsoleError;
  if (originalApiKey === undefined) delete process.env.INTERNAL_API_KEY;
  else process.env.INTERNAL_API_KEY = originalApiKey;
});

beforeEach(() => {
  jest.clearAllMocks();
  process.env.INTERNAL_API_KEY = 'test-internal-key';
  jest.mocked(checkRateLimit).mockReturnValue(true);
  jest.mocked(checkSharedRateLimit).mockResolvedValue(true);
  jest.mocked(verifyFirebaseIdToken).mockResolvedValue({ uid: 'admin-1', role: 'admin' });
  jest.mocked(writeAuditLog).mockResolvedValue(undefined);
  mockGetUser.mockResolvedValue({ uid: 'target-1', email: 'target@example.test', customClaims: {} });
  mockGetUserByEmail.mockResolvedValue({ uid: 'target-1', email: 'target@example.test' });
  mockSetCustomUserClaims.mockResolvedValue(undefined);
});

function request(body: Record<string, unknown>, headers: Record<string, string> = {}) {
  return createRequest({
    body,
    headers: {
      'content-type': 'application/json',
      'x-api-key': 'test-internal-key',
      authorization: 'Bearer admin-id-token',
      ...headers,
    },
  });
}

test('missing INTERNAL_API_KEY keeps the endpoint disabled and logs the failed call', async () => {
  delete process.env.INTERNAL_API_KEY;
  const { request: req, response, sent } = request({ uid: 'target-1', role: 'admin' });
  await handler(req, response);
  expect(sent.status).toBe(503);
  expect(mockSetCustomUserClaims).not.toHaveBeenCalled();
  expect(writeAuditLog).toHaveBeenCalledWith(expect.objectContaining({
    success: false,
    reason: 'missing_api_key',
    targetUid: 'target-1',
  }));
});

test('INTERNAL_API_KEY alone is not enough without a valid Firebase ID token', async () => {
  jest.mocked(verifyFirebaseIdToken).mockResolvedValue(null);
  const { request: req, response, sent } = request({ uid: 'target-1', role: 'admin' });
  await handler(req, response);
  expect(sent.status).toBe(401);
  expect(mockSetCustomUserClaims).not.toHaveBeenCalled();
  expect(writeAuditLog).toHaveBeenCalledWith(expect.objectContaining({
    success: false,
    reason: 'unauthenticated',
    actorUid: null,
  }));
});

test('a non-admin Firebase ID token is forbidden from assigning roles', async () => {
  jest.mocked(verifyFirebaseIdToken).mockResolvedValue({ uid: 'rep-1', role: 'salesRep' });
  const { request: req, response, sent } = request({ uid: 'target-1', role: 'client' });
  await handler(req, response);
  expect(sent.status).toBe(403);
  expect(mockSetCustomUserClaims).not.toHaveBeenCalled();
  expect(writeAuditLog).toHaveBeenCalledWith(expect.objectContaining({
    success: false,
    reason: 'forbidden',
    actorUid: 'rep-1',
    actorRole: 'salesRep',
  }));
});

test('an admin with both factors can assign a role and every call is audited', async () => {
  mockGetUser.mockResolvedValue({
    uid: 'target-1',
    email: 'target@example.test',
    customClaims: { role: 'client', keepMe: true },
  });
  const { request: req, response, sent } = request({
    uid: 'target-1',
    role: 'salesRep',
    force: true,
  });
  await handler(req, response);

  expect(sent.status).toBe(200);
  expect(mockSetCustomUserClaims).toHaveBeenCalledWith('target-1', {
    role: 'salesRep',
    keepMe: true,
  });
  expect(checkRateLimit).toHaveBeenCalledWith(
    expect.anything(),
    expect.anything(),
    expect.objectContaining({ name: 'set-admin-claim', limit: 3, windowMs: 60 * 60_000 }),
  );
  expect(checkSharedRateLimit).toHaveBeenCalledWith(
    expect.anything(),
    expect.anything(),
    expect.objectContaining({ name: 'set-admin-claim', limit: 3, windowMs: 60 * 60_000 }),
  );
  expect(writeAuditLog).toHaveBeenCalledWith(expect.objectContaining({
    event: 'set-admin-claim',
    success: true,
    actorUid: 'admin-1',
    actorRole: 'admin',
    targetUid: 'target-1',
    targetEmail: 'target@example.test',
    role: 'salesRep',
    targetRole: 'salesRep',
    ip: 'unknown',
    timestamp: expect.any(String),
  }));
});

test('an admin cannot demote their own admin role even with force', async () => {
  mockGetUser.mockResolvedValue({
    uid: 'admin-1',
    email: 'admin@example.test',
    customClaims: { role: 'admin' },
  });
  const { request: req, response, sent } = request({
    uid: 'admin-1',
    role: 'salesRep',
    force: true,
  });
  await handler(req, response);

  expect(sent.status).toBe(400);
  expect(mockSetCustomUserClaims).not.toHaveBeenCalled();
  expect(writeAuditLog).toHaveBeenCalledWith(expect.objectContaining({
    success: false,
    reason: 'self_demotion',
    actorUid: 'admin-1',
    targetUid: 'admin-1',
  }));
});

test('shared rate limiting stops requests before token verification', async () => {
  jest.mocked(checkSharedRateLimit).mockImplementationOnce(async (_req, res) => {
    res.status(429).json({ error: 'Too many requests' });
    return false;
  });
  const { request: req, response, sent } = request({ uid: 'target-1', role: 'admin' });
  await handler(req, response);

  expect(sent.status).toBe(429);
  expect(verifyFirebaseIdToken).not.toHaveBeenCalled();
  expect(mockSetCustomUserClaims).not.toHaveBeenCalled();
  expect(writeAuditLog).toHaveBeenCalledWith(expect.objectContaining({
    success: false,
    reason: 'shared_rate_limited',
  }));
});
