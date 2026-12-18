import { createHash } from 'node:crypto';
import { deleteApp, initializeApp } from 'firebase-admin/app';
import { getFirestore, Timestamp, type Firestore } from 'firebase-admin/firestore';
import staffPasskey from './api/staff-passkey.js';
import { createRequest } from './test-support/http.js';

const ORIGIN = 'http://localhost:5173';
const STAFF_UID = 'staff-passkey-fixture';
const CREDENTIAL_ID = 'fixture-credential';
const USER_HANDLE = createHash('sha256').update(`AI BORA staff passkey:${STAFF_UID}`).digest('base64url');

const mockGetUser = jest.fn();
const mockCreateToken = jest.fn();
const mockVerifyToken = jest.fn();
const mockGenerateRegistration = jest.fn();
const mockGenerateAuthentication = jest.fn();
const mockVerifyRegistration = jest.fn();
const mockVerifyAuthentication = jest.fn();

jest.mock('./api/_lib/firebaseAdmin.js', () => ({
  ...jest.requireActual('./api/_lib/firebaseAdmin.js'),
  getFirebaseAdminAuth: () => ({ getUser: mockGetUser, createCustomToken: mockCreateToken, verifyIdToken: mockVerifyToken }),
}));

jest.mock('@simplewebauthn/server', () => ({
  generateRegistrationOptions: (options: unknown) => mockGenerateRegistration(options),
  generateAuthenticationOptions: (options: unknown) => mockGenerateAuthentication(options),
  verifyRegistrationResponse: (options: unknown) => mockVerifyRegistration(options),
  verifyAuthenticationResponse: (options: unknown) => mockVerifyAuthentication(options),
}));

let app: ReturnType<typeof initializeApp>;
let db: Firestore;
const originalOrigin = process.env.WEBAUTHN_ORIGIN;

beforeAll(() => {
  if (!process.env.FIRESTORE_EMULATOR_HOST) throw new Error('Run the Firestore emulator before running staff passkey tests.');
  app = initializeApp({ projectId: 'demo-ai-bora' });
  db = getFirestore(app);
  process.env.WEBAUTHN_ORIGIN = ORIGIN;
  mockGetUser.mockImplementation(async uid => ({ uid, email: 'staff@example.test', customClaims: { role: 'admin' } }));
  mockVerifyToken.mockImplementation(async token => ({
    uid: token === 'client' ? 'client-1' : STAFF_UID,
    role: token === 'client' ? 'client' : 'admin',
    auth_time: Math.floor(Date.now() / 1000) - (token === 'stale-staff' ? 360 : 0),
  }));
  mockCreateToken.mockResolvedValue('fixture-custom-token');
  mockGenerateRegistration.mockResolvedValue({ challenge: 'fixture-registration-challenge' });
  mockGenerateAuthentication.mockResolvedValue({ challenge: 'fixture-authentication-challenge' });
  mockVerifyRegistration.mockResolvedValue({
    verified: true, registrationInfo: {
      credential: { id: CREDENTIAL_ID, publicKey: Uint8Array.from([1, 2]), counter: 0 },
      credentialBackedUp: false, credentialDeviceType: 'singleDevice',
    },
  });
  mockVerifyAuthentication.mockResolvedValue({ verified: true, authenticationInfo: { newCounter: 1 } });
});

afterAll(async () => {
  if (originalOrigin === undefined) delete process.env.WEBAUTHN_ORIGIN;
  else process.env.WEBAUTHN_ORIGIN = originalOrigin;
  if (db) await db.terminate();
  if (app) await deleteApp(app);
});

async function request(body: Record<string, unknown>, token?: string, origin = ORIGIN) {
  const { request, response, sent } = createRequest({
    body,
    headers: { origin, 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
  });
  await staffPasskey(request, response);
  return sent;
}

async function issue(action: string, token?: string) {
  const result = await request({ action }, token);
  expect(result.status).toBe(200);
  const { challengeId } = result.body as { challengeId: string };
  expect(challengeId).toMatch(/^[a-f0-9-]{36}$/);
  return challengeId;
}

test('enrollment requires the configured origin and recent non-revoked staff authentication', async () => {
  const body = { action: 'register-options' };
  expect((await request(body, 'staff', 'https://elsewhere.example.test')).status).toBe(403);
  expect((await request(body)).status).toBe(401);
  expect((await request(body, 'client')).status).toBe(403);
  expect((await request(body, 'stale-staff')).status).toBe(401);
  expect(mockVerifyToken).toHaveBeenCalledWith('stale-staff', true);
});

test('an expiring enrollment challenge is consumed once across concurrent requests', async () => {
  const expiredId = await issue('register-options', 'staff');
  await db.collection('staff_passkey_challenges').doc(expiredId).update({ expiresAt: Timestamp.fromMillis(Date.now() - 1) });
  const registration = { action: 'register-verify', response: { id: CREDENTIAL_ID } };
  expect((await request({ ...registration, challengeId: expiredId }, 'staff')).status).toBe(400);

  const challengeId = await issue('register-options', 'staff');
  const challenge = await db.collection('staff_passkey_challenges').doc(challengeId).get();
  expect(challenge.get('expiresAt')).toBeInstanceOf(Timestamp);
  expect((challenge.get('expiresAt') as Timestamp).toMillis()).toBeGreaterThan(Date.now());
  const attempts = await Promise.all([
    request({ ...registration, challengeId }, 'staff'),
    request({ ...registration, challengeId }, 'staff'),
  ]);
  expect(attempts.map(attempt => attempt.status).sort()).toEqual([200, 400]);
  expect(mockVerifyRegistration).toHaveBeenCalledTimes(1);
  expect(mockVerifyRegistration).toHaveBeenCalledWith(expect.objectContaining({
    expectedOrigin: ORIGIN, expectedRPID: 'localhost', expectedChallenge: 'fixture-registration-challenge',
    requireUserPresence: true, requireUserVerification: true,
  }));
  expect((await db.collection('staff_passkeys').doc(CREDENTIAL_ID).get()).data())
    .toMatchObject({ uid: STAFF_UID, rpID: 'localhost', counter: 0 });
});

test('an assertion mints a token only for its enrolled active staff identity and advances its counter', async () => {
  const credential = db.collection('staff_passkeys').doc(CREDENTIAL_ID);
  await credential.set({ uid: STAFF_UID, rpID: 'localhost', publicKey: Buffer.from([1, 2]), counter: 0 });

  const challengeId = await issue('sign-in-options');
  const body = { action: 'sign-in-verify', challengeId, response: { id: CREDENTIAL_ID, response: { userHandle: USER_HANDLE } } };
  expect((await request(body)).body).toEqual({ customToken: 'fixture-custom-token' });
  expect(mockVerifyAuthentication).toHaveBeenCalledWith(expect.objectContaining({
    expectedOrigin: ORIGIN, expectedRPID: 'localhost', expectedChallenge: 'fixture-authentication-challenge',
    requireUserVerification: true, credential: expect.objectContaining({ id: CREDENTIAL_ID, counter: 0 }),
  }));
  expect(mockCreateToken).toHaveBeenCalledWith(STAFF_UID);
  expect((await credential.get()).get('counter')).toBe(1);
  expect((await request(body)).status).toBe(401);
  expect(mockCreateToken).toHaveBeenCalledTimes(1);

  const disabledId = await issue('sign-in-options');
  mockGetUser.mockResolvedValueOnce({ uid: STAFF_UID, disabled: true, customClaims: { role: 'admin' } });
  expect((await request({ ...body, challengeId: disabledId })).status).toBe(401);
  expect(mockCreateToken).toHaveBeenCalledTimes(1);
});
