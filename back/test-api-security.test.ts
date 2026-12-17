import { checkRateLimit, getClientIp, hasInternalApiKey, requireJsonBody } from './api/_lib/security.js';
import { normalizeEmail } from './api/_lib/email.js';
import { createRequest } from './test-support/http.js';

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
