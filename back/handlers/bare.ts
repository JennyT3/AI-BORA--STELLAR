import { applySecurityHeaders } from '../api/_lib/security.js';

export default function handler(req: any, res: any) {
  applySecurityHeaders(res);
  return res.status(200).json({ ok: true, bare: true });
}