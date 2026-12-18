import type { VercelRequest, VercelResponse } from '@vercel/node';
import { applySecurityHeaders } from '../api/_lib/security.js';

export default async function handler(_req: VercelRequest, res: VercelResponse) {
  applySecurityHeaders(res);
  return res.status(200).json({ ok: true, runtime: process.version });
}