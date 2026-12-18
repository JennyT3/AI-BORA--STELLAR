import { scrypt } from 'node:crypto';
import type { VercelRequest } from '@vercel/node';
import handler from './handlers/boveda-claim.js';
import { checkSharedRateLimit } from './api/_lib/security.js';
import { createRequest } from './test-support/http.js';

jest.mock('node:crypto', () => {
  const actual = jest.requireActual('node:crypto');
  return {
    ...actual,
    scrypt: jest.fn((...args: unknown[]) => {
      const keyLength = args[2] as number;
      const callback = args[args.length - 1] as (error: Error | null, derivedKey: Buffer) => void;
      process.nextTick(() => callback(null, Buffer.alloc(keyLength, 0x42)));
    }),
  };
});

const mockAuditAdd = jest.fn(async () => ({}));
jest.mock('./api/_lib/firebaseAdmin.js', () => ({
  getFirebaseAdminDb: jest.fn(() => ({
    collection: jest.fn(() => ({ add: mockAuditAdd })),
  })),
  getFirebaseAdminAuth: jest.fn(),
}));

jest.mock('./api/_lib/security.js', () => ({
  ...jest.requireActual('./api/_lib/security.js'),
  checkSharedRateLimit: jest.fn(async () => true),
}));

const CODE = 'unit-test-access-code-0123456789abcdef';
const SALT = '00112233445566778899aabbccddeeff';
const MATCHING_HASH = '42'.repeat(64);
const WRONG_HASH = '99'.repeat(64);
const VOUCHER = 'A'.repeat(43);
const RECIPIENT = 'GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5';

const originalEnv = { ...process.env };
const scryptMock = scrypt as unknown as jest.Mock;

let ipOctet = 10;
function freshIp(): string {
  return `198.51.100.${ipOctet++}`;
}

function configureEnv(overrides: Record<string, string | undefined> = {}) {
  const env: Record<string, string | undefined> = {
    ...originalEnv,
    VERCEL: '',
    BOVEDA_CODE_SALT: SALT,
    BOVEDA_CODE_SCRYPT_HASH: MATCHING_HASH,
    BOVEDA_VOUCHER_SECRET: VOUCHER,
    ...overrides,
  };
  for (const [key, value] of Object.entries(env)) {
    if (value === undefined) delete env[key];
  }
  jest.replaceProperty(process, 'env', env as NodeJS.ProcessEnv);
}

function claimRequest(
  body: unknown = { code: CODE, recipient: RECIPIENT },
  options: { ip?: string; method?: string; headers?: Record<string, string> } = {},
) {
  const { request, response, sent } = createRequest({
    body: body as VercelRequest['body'],
    ...(options.method ? { method: options.method } : {}),
    ...(options.headers ? { headers: options.headers } : {}),
  });
  Object.defineProperty(request, 'socket', {
    value: { remoteAddress: options.ip ?? freshIp() },
    configurable: true,
  });
  return { request, response, sent };
}

beforeEach(() => {
  jest.clearAllMocks();
  jest.mocked(checkSharedRateLimit).mockResolvedValue(true);
});

afterEach(() => {
  jest.restoreAllMocks();
});

test('valid code returns the voucher and audit records contain no secrets', async () => {
  configureEnv();
  const { request, response, sent } = claimRequest();

  await handler(request, response);

  expect(sent.status).toBe(200);
  expect(sent.body).toEqual({ voucher: VOUCHER });
  expect(checkSharedRateLimit).toHaveBeenCalledTimes(1);
  expect(scryptMock).toHaveBeenCalledWith(
    CODE,
    Buffer.from(SALT, 'hex'),
    64,
    expect.objectContaining({ N: 16384, r: 8, p: 1 }),
    expect.any(Function),
  );
  expect(mockAuditAdd).toHaveBeenCalledTimes(1);
  const audit = mockAuditAdd.mock.calls[0][0] as Record<string, unknown>;
  expect(audit.outcome).toBe('claimed');
  expect(audit.recipient).toBe(RECIPIENT);
  expect(JSON.stringify(audit)).not.toContain(CODE);
  expect(JSON.stringify(audit)).not.toContain(VOUCHER);
});

test('wrong code returns a generic 401 without leaking the voucher', async () => {
  configureEnv({ BOVEDA_CODE_SCRYPT_HASH: WRONG_HASH });
  const { request, response, sent } = claimRequest();

  await handler(request, response);

  expect(sent.status).toBe(401);
  expect(sent.body).toEqual({ error: 'Invalid access code' });
  expect(JSON.stringify(sent.body)).not.toContain(VOUCHER);
  expect(mockAuditAdd).toHaveBeenCalledTimes(1);
  const audit = mockAuditAdd.mock.calls[0][0] as Record<string, unknown>;
  expect(audit.outcome).toBe('invalid_code');
  expect(JSON.stringify(audit)).not.toContain(CODE);
  expect(JSON.stringify(audit)).not.toContain(VOUCHER);
});

test.each([
  'BOVEDA_CODE_SALT',
  'BOVEDA_CODE_SCRYPT_HASH',
  'BOVEDA_VOUCHER_SECRET',
])('missing %s fails safe with 503', async (name) => {
  configureEnv({ [name]: undefined });
  const { request, response, sent } = claimRequest();

  await handler(request, response);

  expect(sent.status).toBe(503);
  expect(sent.body).toEqual({ error: 'Verification service unavailable' });
  expect(checkSharedRateLimit).not.toHaveBeenCalled();
  expect(scryptMock).not.toHaveBeenCalled();
  expect(mockAuditAdd).not.toHaveBeenCalled();
});

test('short voucher secret is rejected as misconfigured', async () => {
  configureEnv({ BOVEDA_VOUCHER_SECRET: 'too-short' });
  const { request, response, sent } = claimRequest();

  await handler(request, response);

  expect(sent.status).toBe(503);
  expect(scryptMock).not.toHaveBeenCalled();
});

test('per-IP rate limit returns 429 after the allowed attempts', async () => {
  configureEnv({ BOVEDA_CODE_SCRYPT_HASH: WRONG_HASH });
  const ip = freshIp();

  for (let i = 0; i < 10; i++) {
    const { request, response, sent } = claimRequest(undefined, { ip });
    await handler(request, response);
    expect(sent.status).toBe(401);
  }

  const eleventh = claimRequest(undefined, { ip });
  await handler(eleventh.request, eleventh.response);
  expect(eleventh.sent.status).toBe(429);
  expect(eleventh.sent.body).toMatchObject({ error: 'Too many requests' });
  expect(eleventh.sent.headers.get('retry-after')).toBeTruthy();
  expect(checkSharedRateLimit).toHaveBeenCalledTimes(10);
});

test('persistent shared rate limit stops verification without calling scrypt', async () => {
  configureEnv();
  jest.mocked(checkSharedRateLimit).mockImplementationOnce(async (_req, res) => {
    res.status(429).json({ error: 'Too many requests' });
    return false;
  });
  const { request, response, sent } = claimRequest();

  await handler(request, response);

  expect(sent.status).toBe(429);
  expect(scryptMock).not.toHaveBeenCalled();
});

test('non-POST methods return 405', async () => {
  const { request, response, sent } = claimRequest(undefined, { method: 'PATCH' });

  await handler(request, response);

  expect(sent.status).toBe(405);
  expect(sent.body).toEqual({ error: 'Method not allowed' });
});

test('OPTIONS preflight succeeds with CORS headers', async () => {
  const { request, response, sent } = claimRequest(undefined, {
    method: 'OPTIONS',
    headers: { origin: 'http://localhost:5173', 'content-type': 'application/json' },
  });

  await handler(request, response);

  expect(sent.status).toBe(200);
  expect(sent.headers.get('access-control-allow-origin')).toBe('http://localhost:5173');
});

test('invalid recipient address returns 400 before verification', async () => {
  configureEnv();
  const { request, response, sent } = claimRequest({ code: CODE, recipient: 'not-a-stellar-address' });

  await handler(request, response);

  expect(sent.status).toBe(400);
  expect(sent.body).toEqual({ error: 'Invalid recipient address' });
  expect(scryptMock).not.toHaveBeenCalled();
});
