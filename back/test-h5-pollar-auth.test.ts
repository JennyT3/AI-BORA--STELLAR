import type { getFirebaseAdminDb } from './api/_lib/firebaseAdmin.js';
import { checkSharedRateLimit, verifyFirebaseIdToken } from './api/_lib/security.js';
import register from './handlers/pollar-register.js';
import verify from './handlers/pollar-verify.js';
import { isPollarConfigured, verifyPollarToken } from './services/pollar.js';
import { createRequest } from './test-support/http.js';

jest.mock('./api/_lib/security.js', () => ({
  ...jest.requireActual('./api/_lib/security.js'),
  checkRateLimit: jest.fn(() => true),
  checkSharedRateLimit: jest.fn(async () => true),
  verifyFirebaseIdToken: jest.fn(),
}));

jest.mock('./services/pollar.js', () => ({
  isPollarConfigured: jest.fn(() => true),
  verifyPollarToken: jest.fn(),
}));

const mockGetCollaborator = jest.fn();
jest.mock('./api/_lib/firebaseAdmin.js', () => ({
  getFirebaseAdminDb: jest.fn(() => ({
    collection: () => ({ doc: () => ({ get: mockGetCollaborator }) }),
  }) as unknown as ReturnType<typeof getFirebaseAdminDb>),
}));

beforeEach(() => {
  jest.clearAllMocks();
  jest.mocked(verifyFirebaseIdToken).mockResolvedValue(null);
  jest.mocked(isPollarConfigured).mockReturnValue(true);
});

test.each([register, verify])('Pollar endpoints require a verified Firebase session', async (handler) => {
  const { request, response, sent } = createRequest();
  await handler(request, response);
  expect(sent.status).toBe(401);
  expect(checkSharedRateLimit).not.toHaveBeenCalled();
});

test('verify requires a configured service', async () => {
  jest.mocked(verifyFirebaseIdToken).mockResolvedValue({ uid: 'user', role: 'client' });
  jest.mocked(isPollarConfigured).mockReturnValue(false);
  const { request, response, sent } = createRequest({ body: { token: 'test-token' } });
  await verify(request, response);
  expect(sent.status).toBe(503);
  expect(verifyPollarToken).not.toHaveBeenCalled();
});

test('verify rejects a request without a Pollar token', async () => {
  jest.mocked(verifyFirebaseIdToken).mockResolvedValue({ uid: 'user', role: 'client' });
  const { request, response, sent } = createRequest();
  await verify(request, response);
  expect(sent.status).toBe(400);
  expect(verifyPollarToken).not.toHaveBeenCalled();
});

test('verify requires registration for the authenticated collaborator', async () => {
  jest.mocked(verifyFirebaseIdToken).mockResolvedValue({ uid: 'user', role: 'client' });
  mockGetCollaborator.mockResolvedValue({ exists: false });
  const { request, response, sent } = createRequest({ body: { token: 'test-token' } });
  await verify(request, response);
  expect(sent.status).toBe(422);
  expect(verifyPollarToken).not.toHaveBeenCalled();
});
