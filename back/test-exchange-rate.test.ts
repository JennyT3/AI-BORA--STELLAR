import {
  ExchangeRateError,
  EUR_USD_SOURCE_URL,
  clearExchangeRateCache,
  convertEurToUsdcStroops,
  eurToUsdcAmount,
  fetchEurUsdRate,
  getEurUsdRate,
} from './api/_lib/exchangeRate.js';
import handler from './handlers/exchange-rate.js';
import { createRequest } from './test-support/http.js';

const quotePayload = {
  data: { amount: '1.0912', base: 'EUR', currency: 'USD' },
};

function jsonResponse(body: unknown, status = 200): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  } as Response;
}

beforeEach(() => {
  clearExchangeRateCache();
});

afterEach(() => {
  clearExchangeRateCache();
  jest.restoreAllMocks();
});

test('fetches and validates a Coinbase EUR-USD quote with source metadata and timestamp', async () => {
  const nowMs = Date.UTC(2026, 11, 18, 10, 0, 0);
  const fetchImpl = jest.fn(async () => jsonResponse(quotePayload));
  const quote = await fetchEurUsdRate({
    fetchImpl: fetchImpl as unknown as typeof fetch,
    now: () => nowMs,
  });

  expect(fetchImpl).toHaveBeenCalledWith(EUR_USD_SOURCE_URL, expect.objectContaining({
    method: 'GET',
    signal: expect.any(AbortSignal),
  }));
  expect(quote).toEqual({
    from: 'EUR',
    to: 'USD',
    rate: 1.0912,
    source: 'coinbase',
    sourceName: 'Coinbase spot EUR/USD',
    sourceUrl: EUR_USD_SOURCE_URL,
    timestamp: '2026-12-18T10:00:00.000Z',
  });
});

test('rejects malformed, mismatched or failed exchange rate responses', async () => {
  const badPayloads = [
    jsonResponse({ data: { amount: '1.1', base: 'USD', currency: 'EUR' } }),
    jsonResponse({ data: { amount: '0', base: 'EUR', currency: 'USD' } }),
    jsonResponse({ data: { amount: 'not-a-number', base: 'EUR', currency: 'USD' } }),
    jsonResponse({}),
    jsonResponse({ error: 'down' }, 503),
  ];
  for (const badResponse of badPayloads) {
    const fetchImpl = jest.fn(async () => badResponse);
    await expect(fetchEurUsdRate({ fetchImpl: fetchImpl as unknown as typeof fetch }))
      .rejects.toBeInstanceOf(ExchangeRateError);
  }
});

test('converts EUR billing amounts to exact USDC stroops using consistent rounding', () => {
  expect(convertEurToUsdcStroops(100, 1.0912)).toBe(1_091_200_000);
  expect(eurToUsdcAmount(100, 1.0912)).toBe(109.12);
  expect(convertEurToUsdcStroops(19.99, 1.0837)).toBe(Math.round(19.99 * 1.0837 * 10_000_000));
  expect(() => convertEurToUsdcStroops(100, 0)).toThrow(ExchangeRateError);
  expect(() => convertEurToUsdcStroops(-1, 1.1)).toThrow(ExchangeRateError);
});

test('caches quotes for the configured ttl and refreshes after expiry', async () => {
  let nowMs = Date.UTC(2026, 11, 18, 10, 0, 0);
  let rate = '1.0912';
  const fetchImpl = jest.fn(async () => jsonResponse({
    data: { amount: rate, base: 'EUR', currency: 'USD' },
  }));
  const options = {
    fetchImpl: fetchImpl as unknown as typeof fetch,
    now: () => nowMs,
    maxAgeMs: 1_000,
  };

  const first = await getEurUsdRate(options);
  expect(first.cached).toBe(false);
  expect(first.rate).toBe(1.0912);

  nowMs += 500;
  const second = await getEurUsdRate(options);
  expect(second.cached).toBe(true);
  expect(second.rate).toBe(1.0912);
  expect(second.cacheAgeMs).toBe(500);
  expect(fetchImpl).toHaveBeenCalledTimes(1);

  nowMs += 600;
  rate = '1.1';
  const third = await getEurUsdRate(options);
  expect(third.cached).toBe(false);
  expect(third.rate).toBe(1.1);
  expect(fetchImpl).toHaveBeenCalledTimes(2);
});

test('exchange-rate endpoint returns cached source metadata and validates the pair', async () => {
  const fetchSpy = jest.spyOn(globalThis, 'fetch').mockResolvedValue(jsonResponse(quotePayload));
  const first = createRequest({ method: 'GET', query: { from: 'eur', to: 'usd' } });
  await handler(first.request, first.response);
  expect(first.sent.status).toBe(200);
  expect(first.sent.headers.get('cache-control')).toBe('no-store');
  expect(first.sent.body).toMatchObject({
    from: 'EUR',
    to: 'USD',
    rate: 1.0912,
    source: 'coinbase',
    sourceUrl: EUR_USD_SOURCE_URL,
    cached: false,
  });
  expect(Date.parse((first.sent.body as { timestamp: string }).timestamp)).not.toBeNaN();

  const second = createRequest({ method: 'GET', query: { from: 'EUR', to: 'USD' } });
  await handler(second.request, second.response);
  expect(second.sent.status).toBe(200);
  expect(second.sent.body).toMatchObject({ rate: 1.0912, cached: true });
  expect(fetchSpy).toHaveBeenCalledTimes(1);

  const unsupported = createRequest({ method: 'GET', query: { from: 'USD', to: 'EUR' } });
  await handler(unsupported.request, unsupported.response);
  expect(unsupported.sent.status).toBe(400);

  const missing = createRequest({ method: 'GET', query: {} });
  await handler(missing.request, missing.response);
  expect(missing.sent.status).toBe(400);
});

test('exchange-rate endpoint rejects non-GET methods and reports upstream failures', async () => {
  const patch = createRequest({ method: 'PATCH', url: '/api/exchange-rate' });
  await handler(patch.request, patch.response);
  expect(patch.sent.status).toBe(405);
  expect(patch.sent.body).toEqual({ error: 'Method not allowed' });

  jest.spyOn(globalThis, 'fetch').mockResolvedValue(jsonResponse({ error: 'unavailable' }, 502));
  const failure = createRequest({ method: 'GET', query: { from: 'EUR', to: 'USD' } });
  await handler(failure.request, failure.response);
  expect(failure.sent.status).toBe(503);
  expect(failure.sent.body).toMatchObject({ code: 'exchange_rate_unavailable' });
});
