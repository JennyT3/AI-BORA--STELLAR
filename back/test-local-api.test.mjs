import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { readdir } from 'node:fs/promises';
import { Readable } from 'node:stream';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';

let api;
let baseUrl;

const SECURITY_HEADERS = {
  'cache-control': 'no-store',
  'content-security-policy': "default-src 'none'; frame-ancestors 'none'; base-uri 'none'",
  'x-frame-options': 'DENY',
  'x-content-type-options': 'nosniff',
  'strict-transport-security': 'max-age=31536000; includeSubDomains',
  'referrer-policy': 'strict-origin-when-cross-origin',
  'permissions-policy': 'camera=(), microphone=(), geolocation=()',
};

function assertSecurityHeaders(response) {
  for (const [name, value] of Object.entries(SECURITY_HEADERS)) {
    assert.equal(response.headers.get(name), value, name);
  }
}

before(async () => {
  api = spawn(process.execPath, ['--import', 'tsx', 'dev-server.mts'], {
    cwd: fileURLToPath(new URL('.', import.meta.url)),
    env: { PATH: process.env.PATH, BACKEND_PORT: '0' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  baseUrl = await new Promise((resolve, reject) => {
    let log = '';
    const timeout = setTimeout(() => reject(new Error('Local API startup timed out:\n' + log)), 10_000);
    function readOutput(chunk) {
      log = (log + chunk).slice(-4096);
      const address = log.match(/Local API listening at (http:\/\/127\.0\.0\.1:\d+)/)?.[1];
      if (address) {
        clearTimeout(timeout);
        resolve(address);
      }
    }
    api.stdout.on('data', readOutput);
    api.stderr.on('data', readOutput);
    api.once('error', (error) => {
      clearTimeout(timeout);
      reject(error);
    });
    api.once('exit', (code) => {
      clearTimeout(timeout);
      reject(new Error('Local API exited with code ' + code + ':\n' + log));
    });
  });
});

after(async () => {
  if (api && api.exitCode === null && api.signalCode === null) {
    const exit = once(api, 'exit');
    api.kill();
    await exit;
  }
});

test('the existing ping handler works from loopback without service credentials', async () => {
  const response = await fetch(baseUrl + '/api/ping?endpoint=missing');
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assertSecurityHeaders(response);
  assert.deepEqual(await response.json(), { ok: true, runtime: process.version });
});

test('unknown paths and private helpers return 404 with security headers', async () => {
  for (const path of ['/unknown', '/api/missing', '/api/_lib/security', '/api/[endpoint]?endpoint=ping']) {
    const response = await fetch(baseUrl + path);
    assert.equal(response.status, 404);
    assertSecurityHeaders(response);
    assert.deepEqual(await response.json(), { error: 'API route not found' });
  }
});

test('health method guard and actual handler method checks return 405 with security headers', async () => {
  const health = await fetch(baseUrl + '/api/ping', { method: 'POST' });
  assert.equal(health.status, 405);
  assert.equal(health.headers.get('allow'), 'GET, HEAD');
  assertSecurityHeaders(health);

  const groupedHandlers = (await readdir(new URL('./handlers/', import.meta.url)))
    .filter((file) => file.endsWith('.ts') && file !== 'ping.ts' && file !== 'bare.ts')
    .map((file) => file.slice(0, -3));
  for (const name of [...groupedHandlers, 'stellar-pay', 'staff-passkey']) {
    const response = await fetch(baseUrl + '/api/' + name, { method: 'PATCH' });
    assert.equal(response.status, 405, '/api/' + name);
    assertSecurityHeaders(response);
    assert.deepEqual(await response.json(), { error: 'Method not allowed' });
  }
});

test('the nested x402 service route reaches the provider handler', async () => {
  const response = await fetch(baseUrl + '/api/x402/marketing-plan');
  assert.equal(response.status, 503);
  assert.deepEqual(await response.json(), { error: 'Server configuration error' });

  const preflight = await fetch(baseUrl + '/api/x402/marketing-plan', {
    method: 'OPTIONS',
    headers: { Origin: 'http://localhost:5173' },
  });
  assert.equal(preflight.status, 200);
  assertSecurityHeaders(preflight);
  assert.equal(preflight.headers.get('access-control-allow-origin'), 'http://localhost:5173');
  assert.match(preflight.headers.get('access-control-allow-headers') ?? '', /X-Payment/);
  assert.match(preflight.headers.get('access-control-expose-headers') ?? '', /X-Payment-Amount/);
});

test('shared CORS and JSON helpers run through the actual handler', async () => {
  const url = baseUrl + '/api/client-magic-link';
  const origin = 'http://localhost:5173';
  const preflight = await fetch(url, { method: 'OPTIONS', headers: { Origin: origin } });
  assert.equal(preflight.status, 200);
  assertSecurityHeaders(preflight);
  assert.equal(preflight.headers.get('access-control-allow-origin'), origin);

  const text = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain' },
    body: '{}',
  });
  assert.equal(text.status, 415);
  assertSecurityHeaders(text);
  assert.deepEqual(await text.json(), { error: 'Content-Type must be application/json' });

  const valid = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json; charset=utf-8' },
    body: JSON.stringify({ email: 'invalid-address' }),
  });
  assert.equal(valid.status, 400);
  assert.deepEqual(await valid.json(), { error: 'Invalid email' });
});

test('the adapter rejects malformed JSON and oversized fixed and streamed bodies', async () => {
  const url = baseUrl + '/api/client-magic-link';
  const headers = { 'Content-Type': 'application/json' };
  const malformed = await fetch(url, { method: 'POST', headers, body: '{' });
  assert.equal(malformed.status, 400);
  assertSecurityHeaders(malformed);
  assert.deepEqual(await malformed.json(), { error: 'Request body must be valid JSON' });

  const bytes = Buffer.alloc(1024 * 1024 + 1, 0x20);
  for (const body of [bytes, Readable.from([bytes.subarray(0, 700000), bytes.subarray(700000)])]) {
    const response = await fetch(url, { method: 'POST', headers, body, duplex: 'half' });
    assert.equal(response.status, 413);
    assertSecurityHeaders(response);
    assert.deepEqual(await response.json(), { error: 'Request body exceeds 1 MiB' });
  }
});
