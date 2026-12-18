import type { VercelRequest, VercelResponse } from '@vercel/node';
import { applyCors, checkRateLimit } from '../api/_lib/security.js';
import { ExchangeRateError, getEurUsdRate } from '../api/_lib/exchangeRate.js';

const RATE_LIMIT = { name: 'exchange-rate', limit: 60, windowMs: 60_000 } as const;

function queryCurrency(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const currency = value.trim().toUpperCase();
  return currency || null;
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  applyCors(req, res);
  res.setHeader('Cache-Control', 'no-store');
  if (req.method === 'OPTIONS') return res.status(200).end();
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' });
  if (!checkRateLimit(req, res, RATE_LIMIT)) return;

  const from = queryCurrency(req.query.from);
  const to = queryCurrency(req.query.to);
  if (!from || !to) {
    return res.status(400).json({ error: 'Query parameters from and to are required (for example ?from=EUR&to=USD)' });
  }
  if (from !== 'EUR' || to !== 'USD') {
    return res.status(400).json({ error: 'Unsupported currency pair. Only EUR to USD is supported.' });
  }

  try {
    const quote = await getEurUsdRate();
    return res.status(200).json({
      from: quote.from,
      to: quote.to,
      rate: quote.rate,
      source: quote.source,
      sourceName: quote.sourceName,
      sourceUrl: quote.sourceUrl,
      timestamp: quote.timestamp,
      cached: quote.cached,
      cacheAgeMs: quote.cacheAgeMs,
      cacheTtlMs: quote.cacheTtlMs,
    });
  } catch (error) {
    console.error('[ExchangeRate] Could not fetch EUR/USD rate', error);
    const message = error instanceof ExchangeRateError ? error.message : 'Exchange rate unavailable';
    return res.status(503).json({ error: message, code: 'exchange_rate_unavailable' });
  }
}
