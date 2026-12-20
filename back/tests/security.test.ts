import { existsSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (context.parentURL?.startsWith('file:') && specifier.startsWith('.') && specifier.endsWith('.js')) {
      const source = new URL(specifier.replace(/\.js$/, '.ts'), context.parentURL);
      if (existsSync(fileURLToPath(source))) return nextResolve(source.href, context);
    }
    return nextResolve(specifier, context);
  },
});

type Security = typeof import('../api/_lib/security.js');
let sec: Security;

before(async () => {
  process.env.INTERNAL_API_KEY = 'test-internal-api-key'; // gitleaks:allow
  process.env.ALLOWED_ORIGINS = 'https://extra.example.com';
  sec = await import('../api/_lib/security.js');
});

function fakeReq(init: { headers?: Record<string, string>; ip?: string } = {}) {
  return { headers: init.headers ?? {}, socket: { remoteAddress: init.ip ?? '10.0.0.1' } } as any;
}

function fakeRes() {
  const res: any = { statusCode: 200, headers: {} as Record<string, string>, body: undefined as unknown };
  res.setHeader = (k: string, v: string) => { res.headers[k.toLowerCase()] = v; };
  res.status = (code: number) => { res.statusCode = code; return res; };
  res.json = (body: unknown) => { res.body = body; return res; };
  return res;
}

test('requireInternalApiKey rejects a missing key with 401', () => {
  const res = fakeRes();
  assert.equal(sec.requireInternalApiKey(fakeReq(), res), false);
  assert.equal(res.statusCode, 401);
});

test('requireInternalApiKey rejects a wrong key of the same length', () => {
  const res = fakeRes();
  const wrong = 'x'.repeat(process.env.INTERNAL_API_KEY!.length);
  assert.equal(sec.requireInternalApiKey(fakeReq({ headers: { 'x-api-key': wrong } }), res), false);
  assert.equal(res.statusCode, 401);
});

test('requireInternalApiKey accepts the configured key', () => {
  const res = fakeRes();
  const req = fakeReq({ headers: { 'x-api-key': process.env.INTERNAL_API_KEY! } });
  assert.equal(sec.requireInternalApiKey(req, res), true);
});

test('requireInternalApiKey returns 503 when INTERNAL_API_KEY is not configured', () => {
  const saved = process.env.INTERNAL_API_KEY;
  delete process.env.INTERNAL_API_KEY;
  try {
    const res = fakeRes();
    assert.equal(sec.requireInternalApiKey(fakeReq({ headers: { 'x-api-key': 'anything' } }), res), false);
    assert.equal(res.statusCode, 503);
  } finally {
    process.env.INTERNAL_API_KEY = saved;
  }
});

test('applyCors sets headers only for allowlisted origins', () => {
  const ok = fakeRes();
  assert.equal(sec.applyCors(fakeReq({ headers: { origin: 'https://aibora.pt' } }), ok), 'https://aibora.pt');
  assert.equal(ok.headers['access-control-allow-origin'], 'https://aibora.pt');

  const blocked = fakeRes();
  assert.equal(sec.applyCors(fakeReq({ headers: { origin: 'https://evil.example' } }), blocked), null);
  assert.equal(blocked.headers['access-control-allow-origin'], undefined);
});

test('ALLOWED_ORIGINS env adds extra origins to the defaults', () => {
  assert.ok(sec.ALLOWED_ORIGINS.includes('https://extra.example.com'));
  assert.ok(sec.ALLOWED_ORIGINS.includes('https://ai-bora-stellar.vercel.app'));
});

test('checkRateLimit allows up to the limit, then returns 429 with Retry-After', () => {
  const opts = { name: 'test-bucket', limit: 2, windowMs: 60_000 };
  const req = fakeReq({ ip: '203.0.113.7' });
  assert.equal(sec.checkRateLimit(req, fakeRes(), opts), true);
  assert.equal(sec.checkRateLimit(req, fakeRes(), opts), true);
  const res = fakeRes();
  assert.equal(sec.checkRateLimit(req, res, opts), false);
  assert.equal(res.statusCode, 429);
  assert.ok(Number(res.headers['retry-after']) >= 1);
});

test('checkRateLimit buckets are independent per identity', () => {
  const opts = { name: 'test-bucket-2', limit: 1, windowMs: 60_000 };
  assert.equal(sec.checkRateLimit(fakeReq({ ip: '198.51.100.1' }), fakeRes(), opts), true);
  assert.equal(sec.checkRateLimit(fakeReq({ ip: '198.51.100.2' }), fakeRes(), opts), true);
  assert.equal(sec.checkRateLimit(fakeReq(), fakeRes(), { ...opts, keyOverride: 'someone@example.com' }), true);
  assert.equal(sec.checkRateLimit(fakeReq(), fakeRes(), { ...opts, keyOverride: 'someone@example.com' }), false);
});
