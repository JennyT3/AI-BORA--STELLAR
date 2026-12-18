import dispatchApi, { isGroupedApiPath } from './api/[endpoint].js';
import { createRequest } from './test-support/http.js';

test('the grouped function resolves a filesystem route destination', async () => {
  const { request, response, sent } = createRequest({
    method: 'GET',
    url: '/api/[endpoint]?endpoint=ping',
    query: { endpoint: 'ping' },
  });
  await dispatchApi(request, response);
  expect(sent.body).toEqual({ ok: true, runtime: process.version });
  expect(sent.headers.get('cache-control')).toBe('no-store');
});

test('the original request path has priority over an endpoint query value', async () => {
  const { request, response, sent } = createRequest({
    method: 'GET',
    url: '/api/ping?endpoint=send-email',
    query: { endpoint: 'send-email' },
  });
  await dispatchApi(request, response);
  expect(sent.body).toEqual({ ok: true, runtime: process.version });
});

test('the grouped route allowlist rejects private paths and ambiguous route parameters', async () => {
  expect(isGroupedApiPath('/api/_lib/security')).toBe(false);
  expect(isGroupedApiPath('/api/staff-passkey')).toBe(false);
  expect(isGroupedApiPath('/api/stellar-pay')).toBe(false);
  expect(isGroupedApiPath('/api/x402-provider')).toBe(true);
  expect(isGroupedApiPath('/api/x402/marketing-plan')).toBe(true);
  expect(isGroupedApiPath('/api/x402')).toBe(false);
  const { request, response, sent } = createRequest({
    method: 'GET',
    url: '/api/[endpoint]?endpoint=ping&endpoint=bare',
    query: { endpoint: ['ping', 'bare'] },
  });
  await dispatchApi(request, response);
  expect(sent.status).toBe(404);
});
