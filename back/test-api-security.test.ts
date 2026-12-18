import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import dispatchApi from './api/[endpoint].js';
import { applyCors, applySecurityHeaders, checkRateLimit, getClientIp, hasInternalApiKey, requireJsonBody } from './api/_lib/security.js';
import { normalizeEmail } from './api/_lib/email.js';
import clientMagicLink from './handlers/client-magic-link.js';
import { createRequest } from './test-support/http.js';

const SECURITY_HEADERS: Record<string, string> = {
  'cache-control': 'no-store',
  'content-security-policy': "default-src 'none'; frame-ancestors 'none'; base-uri 'none'",
  'x-frame-options': 'DENY',
  'x-content-type-options': 'nosniff',
  'strict-transport-security': 'max-age=31536000; includeSubDomains',
  'referrer-policy': 'strict-origin-when-cross-origin',
  'permissions-policy': 'camera=(), microphone=(), geolocation=()',
};

function expectSecurityHeaders(headers: Map<string, string>) {
  for (const [name, value] of Object.entries(SECURITY_HEADERS)) {
    expect(headers.get(name)).toBe(value);
  }
}

afterEach(() => jest.restoreAllMocks());

test('Vercel uses the platform client address', () => {
  jest.replaceProperty(process, 'env', { ...process.env, VERCEL: '1' });
  const { request } = createRequest({
    headers: {
      'x-vercel-forwarded-for': '192.0.2.15',
      'x-forwarded-for': '192.0.2.10',
    },
  });
  expect(getClientIp(request)).toBe('192.0.2.15');
});

test('outside Vercel, rate limiting uses the connection address', () => {
  jest.replaceProperty(process, 'env', { ...process.env, VERCEL: '' });
  const { request } = createRequest({ headers: { 'x-real-ip': '192.0.2.10' } });
  Object.defineProperty(request, 'socket', { value: { remoteAddress: '127.0.0.1' } });
  expect(getClientIp(request)).toBe('127.0.0.1');
});

test('the local rate limit emits 429 and Retry-After after the allowed request', () => {
  const { request, response, sent } = createRequest();
  const options = { name: 'security-test', limit: 1, windowMs: 60_000 };
  expect(checkRateLimit(request, response, options)).toBe(true);
  expect(checkRateLimit(request, response, options)).toBe(false);
  expect(sent.status).toBe(429);
  expect(sent.headers.get('retry-after')).toBe('60');
});

test('only a single correctly configured API key is accepted', () => {
  jest.replaceProperty(process, 'env', { ...process.env, INTERNAL_API_KEY: 'unit-test-value' });
  const valid = createRequest({ headers: { 'x-api-key': 'unit-test-value' } });
  const repeated = createRequest({ headers: { 'x-api-key': ['unit-test-value'] } });
  expect(hasInternalApiKey(valid.request)).toBe(true);
  expect(hasInternalApiKey(repeated.request)).toBe(false);
});

test('JSON object media type can include a charset; other types return 415', () => {
  const valid = createRequest({ headers: { 'content-type': 'application/json; charset=utf-8' } });
  expect(requireJsonBody(valid.request, valid.response)).toBe(true);
  const text = createRequest({ headers: { 'content-type': 'text/plain' } });
  expect(requireJsonBody(text.request, text.response)).toBe(false);
  expect(text.sent.status).toBe(415);
});

test('JSON arrays are not supported request bodies', () => {
  const { request, response, sent } = createRequest({ body: [] });
  expect(requireJsonBody(request, response)).toBe(false);
  expect(sent.status).toBe(400);
});

test('recipient normalization accepts one email address', () => {
  expect(normalizeEmail(' User@example.test ')).toBe('user@example.test');
  expect(normalizeEmail(['user@example.test'])).toBeNull();
  expect(normalizeEmail('person@example.test, other@example.test')).toBeNull();
});

test('shared security header helper applies every API policy header without touching CORS/Cache-Control', () => {
  const { response, sent } = createRequest();
  response.setHeader('Access-Control-Allow-Origin', 'https://aibora.pt');
  applySecurityHeaders(response);
  expectSecurityHeaders(sent.headers);
  expect(sent.headers.get('access-control-allow-origin')).toBe('https://aibora.pt');

  const cors = createRequest({ headers: { origin: 'http://localhost:5173' } });
  expect(applyCors(cors.request, cors.response)).toBe('http://localhost:5173');
  expectSecurityHeaders(cors.sent.headers);
  expect(cors.sent.headers.get('access-control-allow-origin')).toBe('http://localhost:5173');
  expect(cors.sent.headers.get('access-control-allow-methods')).toBe('GET, POST, OPTIONS');
});

test('API dispatcher includes security headers on normal, not-found, and method-not-allowed responses', async () => {
  const cases = [
    { method: 'GET' as const, url: '/api/ping', status: 200 },
    { method: 'GET' as const, url: '/api/does-not-exist', status: 404 },
    { method: 'POST' as const, url: '/api/ping', status: 405 },
    { method: 'GET' as const, url: '/api/stellar-pay', status: 404 },
  ];
  for (const item of cases) {
    const { request, response, sent } = createRequest({
      method: item.method,
      url: item.url,
      headers: { origin: 'http://localhost:5173', 'content-type': 'application/json' },
    });
    await dispatchApi(request, response);
    expect(sent.status).toBe(item.status);
    expectSecurityHeaders(sent.headers);
  }
});

test('OPTIONS and direct handler error responses include security headers', async () => {
  const preflight = createRequest({
    method: 'OPTIONS',
    url: '/api/client-magic-link',
    headers: { origin: 'http://localhost:5173' },
  });
  await clientMagicLink(preflight.request, preflight.response);
  expect(preflight.sent.status).toBe(200);
  expectSecurityHeaders(preflight.sent.headers);
  expect(preflight.sent.headers.get('access-control-allow-origin')).toBe('http://localhost:5173');

  const invalidMethod = createRequest({ method: 'GET', url: '/api/client-magic-link' });
  await clientMagicLink(invalidMethod.request, invalidMethod.response);
  expect(invalidMethod.sent.status).toBe(405);
  expectSecurityHeaders(invalidMethod.sent.headers);
});

test('back/vercel.json declares the API security headers and keeps existing routes intact', () => {
  const config = JSON.parse(readFileSync(join(__dirname, 'vercel.json'), 'utf8')) as {
    headers: Array<{ source: string; headers: Array<{ key: string; value: string }> }>;
    rewrites: Array<{ source: string; destination: string }>;
    crons: Array<{ path: string; schedule: string }>;
    functions: Record<string, { maxDuration: number }>;
  };
  const api = config.headers.find((entry) => entry.source === '/api/:path*');
  expect(api).toBeDefined();
  const configured = new Map(api!.headers.map((header) => [header.key.toLowerCase(), header.value]));
  for (const [name, value] of Object.entries(SECURITY_HEADERS)) {
    expect(configured.get(name)).toBe(value);
  }
  expect(config.rewrites).toContainEqual({
    source: '/api/x402/:service',
    destination: '/api/x402-provider?service=:service',
  });
  expect(config.crons).toContainEqual({ path: '/api/reconcile-splits', schedule: '*/10 * * * *' });
  expect(config.functions['api/stellar-pay.ts']).toEqual({ maxDuration: 120 });
  expect(config.functions['api/\\[endpoint\\].ts']).toEqual({ maxDuration: 75 });
});
