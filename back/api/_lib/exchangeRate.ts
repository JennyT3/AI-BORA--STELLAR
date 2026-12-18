/**
 * EUR/USD exchange rate provider for invoice billing and settlement.
 *
 * Source: Coinbase spot price for EUR-USD.
 * Feed URL: https://api.coinbase.com/v2/prices/EUR-USD/spot
 * Meaning: 1 EUR = <rate> USD. USDC is treated as 1:1 USD for invoice
 * settlement, matching the existing USD invoice behaviour.
 *
 * The quote is cached in-process for a short window for the public
 * /api/exchange-rate endpoint. Payment verification always requests a fresh
 * quote so the >2% invoice-rate drift check is meaningful.
 */

export const EUR_USD_SOURCE_URL = 'https://api.coinbase.com/v2/prices/EUR-USD/spot';
export const EUR_USD_SOURCE = 'coinbase';
export const EUR_USD_SOURCE_NAME = 'Coinbase spot EUR/USD';
export const EXCHANGE_RATE_CACHE_TTL_MS = 60_000;
export const EXCHANGE_RATE_TIMEOUT_MS = 5_000;
export const EXCHANGE_RATE_MAX_DRIFT = 0.02;
export const STROOPS_PER_UNIT = 10_000_000;

export interface ExchangeRateQuote {
  from: 'EUR';
  to: 'USD';
  rate: number;
  source: string;
  sourceName: string;
  sourceUrl: string;
  /** ISO timestamp when the provider quote was fetched. */
  timestamp: string;
}

export interface ExchangeRateResult extends ExchangeRateQuote {
  cached: boolean;
  cacheAgeMs: number;
  cacheTtlMs: number;
}

export type ExchangeRateFetch = typeof fetch;

export interface ExchangeRateOptions {
  fetchImpl?: ExchangeRateFetch;
  /** Injectable clock for tests; returns epoch milliseconds. */
  now?: () => number;
  timeoutMs?: number;
}

export class ExchangeRateError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ExchangeRateError';
  }
}

let cachedQuote: { quote: ExchangeRateQuote; storedAt: number; expiresAt: number } | null = null;

/** Exposed for tests and forced refreshes. */
export function clearExchangeRateCache(): void {
  cachedQuote = null;
}

function isValidRate(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 && value < 1000;
}

function requireValidAmount(amountEur: number): void {
  if (typeof amountEur !== 'number' || !Number.isFinite(amountEur) || amountEur <= 0) {
    throw new ExchangeRateError('EUR amount must be a positive finite number');
  }
}

export function requireValidExchangeRate(rate: unknown): asserts rate is number {
  if (!isValidRate(rate)) {
    throw new ExchangeRateError('EUR/USD exchange rate must be a positive finite number');
  }
}

/**
 * Convert a EUR billing amount to USDC stroops using the same rounding rule
 * as the frontend: Math.round(amountEUR * rate * 1e7).
 */
export function convertEurToUsdcStroops(amountEur: number, rate: number): number {
  requireValidAmount(amountEur);
  requireValidExchangeRate(rate);
  const stroops = Math.round(amountEur * rate * STROOPS_PER_UNIT);
  if (!Number.isSafeInteger(stroops) || stroops <= 0) {
    throw new ExchangeRateError('Converted USDC amount is outside the supported range');
  }
  return stroops;
}

export function eurToUsdcAmount(amountEur: number, rate: number): number {
  return convertEurToUsdcStroops(amountEur, rate) / STROOPS_PER_UNIT;
}

/**
 * Fetch a fresh EUR/USD quote from Coinbase. The response is validated so a
 * malformed or mismatched feed cannot silently set an invoice rate.
 */
export async function fetchEurUsdRate(options: ExchangeRateOptions = {}): Promise<ExchangeRateQuote> {
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  if (typeof fetchImpl !== 'function') {
    throw new ExchangeRateError('No HTTP client is available for the exchange rate feed');
  }
  const timeoutMs = options.timeoutMs ?? EXCHANGE_RATE_TIMEOUT_MS;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetchImpl(EUR_USD_SOURCE_URL, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      signal: controller.signal,
    });
    if (!response.ok) {
      throw new ExchangeRateError(`Exchange rate provider returned HTTP ${response.status}`);
    }
    let payload: unknown;
    try {
      payload = await response.json();
    } catch {
      throw new ExchangeRateError('Exchange rate provider returned invalid JSON');
    }
    const data = (payload as { data?: { amount?: unknown; base?: unknown; currency?: unknown } } | null)?.data;
    if (!data ||
        String(data.base ?? '').toUpperCase() !== 'EUR' ||
        String(data.currency ?? '').toUpperCase() !== 'USD') {
      throw new ExchangeRateError('Exchange rate provider returned an unexpected currency pair');
    }
    const amount = typeof data.amount === 'string' || typeof data.amount === 'number'
      ? Number(data.amount) : NaN;
    if (!isValidRate(amount)) {
      throw new ExchangeRateError('Exchange rate provider returned an invalid EUR/USD quote');
    }
    const observedAt = new Date((options.now ?? Date.now)()).toISOString();
    return {
      from: 'EUR',
      to: 'USD',
      rate: amount,
      source: EUR_USD_SOURCE,
      sourceName: EUR_USD_SOURCE_NAME,
      sourceUrl: EUR_USD_SOURCE_URL,
      timestamp: observedAt,
    };
  } catch (error) {
    if (error instanceof ExchangeRateError) throw error;
    if (error instanceof Error && error.name === 'AbortError') {
      throw new ExchangeRateError('Exchange rate provider timed out');
    }
    throw new ExchangeRateError('Exchange rate provider request failed');
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Return a cached quote when it is still fresh, otherwise fetch a new one.
 * Pass maxAgeMs: 0 or forceRefresh: true to always hit the provider.
 */
export async function getEurUsdRate(
  options: ExchangeRateOptions & { forceRefresh?: boolean; maxAgeMs?: number } = {},
): Promise<ExchangeRateResult> {
  const now = options.now ?? Date.now;
  const nowMs = now();
  const maxAgeMs = options.maxAgeMs ?? EXCHANGE_RATE_CACHE_TTL_MS;
  if (!options.forceRefresh && maxAgeMs > 0 && cachedQuote && cachedQuote.expiresAt > nowMs) {
    return {
      ...cachedQuote.quote,
      cached: true,
      cacheAgeMs: Math.max(0, nowMs - cachedQuote.storedAt),
      cacheTtlMs: maxAgeMs,
    };
  }
  const quote = await fetchEurUsdRate(options);
  if (maxAgeMs > 0) {
    cachedQuote = { quote, storedAt: nowMs, expiresAt: nowMs + maxAgeMs };
  }
  return { ...quote, cached: false, cacheAgeMs: 0, cacheTtlMs: maxAgeMs };
}
