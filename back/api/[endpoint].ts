import type { VercelRequest, VercelResponse } from '@vercel/node';
import { applySecurityHeaders } from './_lib/security.js';

type HandlerModule = {
  default(req: VercelRequest, res: VercelResponse): unknown;
};

const endpoints = new Map<string, () => Promise<HandlerModule>>([
  ['anchor-proposal', () => import('../handlers/anchor-proposal.js')],
  ['bare', () => import('../handlers/bare.js')],
  ['client-login-validate', () => import('../handlers/client-login-validate.js')],
  ['client-magic-link', () => import('../handlers/client-magic-link.js')],
  ['ping', () => import('../handlers/ping.js')],
  ['pollar-register', () => import('../handlers/pollar-register.js')],
  ['pollar-verify', () => import('../handlers/pollar-verify.js')],
  ['public-proposal', () => import('../handlers/public-proposal.js')],
  ['quote-request', () => import('../handlers/quote-request.js')],
  ['reconcile-splits', () => import('../handlers/reconcile-splits.js')],
  ['send-email', () => import('../handlers/send-email.js')],
  ['set-admin-claim', () => import('../handlers/set-admin-claim.js')],
  ['sign-and-submit', () => import('../handlers/sign-and-submit.js')],
  ['task-approve', () => import('../handlers/task-approve.js')],
  ['verify-payment', () => import('../handlers/verify-payment.js')],
  ['verify-proposal', () => import('../handlers/verify-proposal.js')],
  ['boveda-claim', () => import('../handlers/boveda-claim.js')],
  ['commission-approve', () => import('../handlers/commission-approve.js')],
  ['exchange-rate', () => import('../handlers/exchange-rate.js')],
  ['x402-provider', () => import('../handlers/x402-provider.js')],
]);

function endpointInPath(pathname: string): string {
  if (/^\/api\/x402\/[a-z0-9][a-z0-9-]*\/?$/i.test(pathname)) return 'x402-provider';
  return /^\/api\/([a-z][a-z0-9-]*)\/?$/.exec(pathname)?.[1] ?? '';
}

export function isGroupedApiPath(pathname: string): boolean {
  return endpoints.has(endpointInPath(pathname));
}

export default async function dispatchApi(req: VercelRequest, res: VercelResponse) {
  applySecurityHeaders(res);
  const pathname = new URL(req.url || '/', 'http://localhost').pathname;
  const isVercelDestination = /^\/api\/(?:\[endpoint\]|%5bendpoint%5d)$/i.test(pathname);
  // The filesystem router adds the path parameter to the internal destination.
  // Prefer the original path when available, including when a caller sends an endpoint query.
  const endpoint = isVercelDestination ? req.query.endpoint : endpointInPath(pathname);
  const load = typeof endpoint === 'string' ? endpoints.get(endpoint) : undefined;

  if (!load) return res.status(404).json({ error: 'API route not found' });
  if ((endpoint === 'ping' || endpoint === 'bare') && req.method !== 'GET' && req.method !== 'HEAD') {
    res.setHeader('Allow', 'GET, HEAD');
    return res.status(405).json({ error: 'Method not allowed' });
  }

  try {
    const { default: handler } = await load();
    await handler(req, res);
  } catch (error) {
    const _dbg = error instanceof Error ? error.message : String(error);
    console.error('[API] Handler failed:', endpoint, error);
    if (!res.headersSent) res.setHeader('X-Error', _dbg.substring(0, 200));
    if (res.headersSent) {
      if (!res.writableEnded) res.end();
      return;
    }
    res.status(500).json({ error: 'Internal server error' });
  }
}
