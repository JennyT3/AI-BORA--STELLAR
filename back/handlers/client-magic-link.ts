import type { VercelRequest, VercelResponse } from '@vercel/node';
import { randomBytes } from 'node:crypto';
import { Resend } from 'resend';
import { canSignInClient, clientLoginTokenId } from '../api/_lib/clientLogin.js';
import { escapeHtml, normalizeEmail } from '../api/_lib/email.js';
import { getFirebaseAdminDb } from '../api/_lib/firebaseAdmin.js';
import { applyCors, checkRateLimit, checkSharedRateLimit, requireJsonBody } from '../api/_lib/security.js';

// Anti-enumeration / anti-bombing limits:
//  - 5 per hour per IP  (blocks bulk spraying from one origin)
//  - 3 per hour per email (blocks targeted spamming of one client inbox)
const RATE_LIMIT_IP = { name: 'magic-link-ip', limit: 5, windowMs: 60 * 60_000 } as const;
const RATE_LIMIT_EMAIL = { name: 'magic-link-email', limit: 3, windowMs: 60 * 60_000 } as const;

const APP_URL = process.env.APP_URL || 'https://aibora.pt';
const ACKNOWLEDGEMENT = {
  success: true,
  message: 'If an active account matches this email, you’ll receive a sign-in link.',
};

function generateSecureToken(): string {
  return randomBytes(24).toString('hex');
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  applyCors(req, res);
  if (req.method === 'OPTIONS') return res.status(200).end();
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
  if (!requireJsonBody(req, res) || !checkRateLimit(req, res, RATE_LIMIT_IP)) return;

  const emailNormalized = normalizeEmail(req.body.email);
  if (!emailNormalized) return res.status(400).json({ error: 'Invalid email' });
  const returnTo = typeof req.body.returnTo === 'string' && /^\/payment\/[A-Za-z0-9_-]{1,128}$/.test(req.body.returnTo)
    ? req.body.returnTo as string
    : '';
  if (!await checkSharedRateLimit(req, res, RATE_LIMIT_IP)) return;
  if (!await checkSharedRateLimit(req, res, { ...RATE_LIMIT_EMAIL, keyOverride: emailNormalized })) return;

  try {
    const db = getFirebaseAdminDb();
    const clients = db.collection('clients');
    let client;
    if (returnTo) {
      const link = (await db.collection('payment_links').doc(returnTo.slice('/payment/'.length)).get()).data();
      if (typeof link?.clientId === 'string' && link.clientId && !link.clientId.includes('/')) {
        client = await clients.doc(link.clientId).get();
      }
    } else {
      const matches = await clients
        .where('email', '==', emailNormalized)
        .where('response', '==', 'yes')
        .get();
      client = matches.docs.find((candidate) => canSignInClient(candidate.data()));
    }

    const record = client?.data();
    if (!client || !canSignInClient(record) || normalizeEmail(record?.email) !== emailNormalized) {
      return res.status(200).json(ACKNOWLEDGEMENT);
    }

    const safeClientName = escapeHtml(record?.name);
    const safeEmail = escapeHtml(emailNormalized);
    const clientId = client.id;
    const token = generateSecureToken();
    const magicLinkTtlMs = 5 * 60 * 1000;
    const expiresAt = new Date(Date.now() + magicLinkTtlMs);

    await db.collection('client_logins').doc(clientLoginTokenId(token)).set({
      clientId,
      email: emailNormalized,
      // expiresAt remains an ISO string for validation/backwards compatibility;
      // expireAt is the Firestore Timestamp field used by the TTL policy.
      expiresAt: expiresAt.toISOString(),
      expireAt: expiresAt,
      used: false,
      createdAt: new Date().toISOString(),
    });

    // Keep the token in the URL fragment so it is never sent in the HTTP
    // request line (or recorded in Vercel/server access logs). returnTo stays
    // in the query string before the hash.
    const loginUrl = new URL('/client/login', APP_URL);
    if (returnTo) {
      loginUrl.searchParams.set('returnTo', returnTo);
    }
    loginUrl.hash = token;
    const loginLink = escapeHtml(loginUrl.toString());

    const html = `
<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
</head>
<body style="margin:0;padding:0;background:#e8e8e8;font-family:'Segoe UI',Arial,sans-serif;">
  <table width="100%" cellpadding="0" cellspacing="0" style="background:#e8e8e8;padding:32px 16px;">
  <tr><td align="center">
  <table width="600" cellpadding="0" cellspacing="0" style="max-width:600px;width:100%;background:#ffffff;border-radius:16px;overflow:hidden;">
  <tr><td style="background:#1a1a1a;padding:28px 40px;text-align:center;">
    <img src="https://aibora.pt/logo.png" alt="Ai Bora" height="48" style="display:block;margin:0 auto;" />
  </td></tr>
  <tr><td style="height:4px;background:linear-gradient(90deg,#cb1a74 0%,#fb4a50 50%,#ff6f2e 100%);font-size:0;">&nbsp;</td></tr>
  <tr><td style="padding:48px 40px 16px;">
    <p style="font-size:12px;font-weight:700;color:#ff6f2e;text-transform:uppercase;letter-spacing:2px;margin:0 0 10px;">🔐 Client area access</p>
    <h1 style="font-size:26px;font-weight:700;color:#111;margin:0 0 20px;line-height:1.25;">Hello, ${safeClientName} 👋</h1>
    <p style="font-size:15px;color:#444;line-height:1.75;margin:0 0 16px;">You requested access to your client area. Click the button below to sign in.</p>
    <table width="100%" cellpadding="0" cellspacing="0" style="margin-bottom:40px;"><tr><td style="background:#fafafa;border-left:3px solid #ff6f2e;border-radius:0 8px 8px 0;padding:18px 22px;">
      <p style="font-size:14px;color:#111;margin:0 0 4px;"><strong>Client:</strong> ${safeClientName}</p>
      <p style="font-size:14px;color:#111;margin:0;"><strong>Email:</strong> ${safeEmail}</p>
    </td></tr></table>
    <table width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:0 0 36px;">
      <a href="${loginLink}" style="display:inline-block;padding:16px 52px;background:#ff6f2e;color:#fff;text-decoration:none;font-size:15px;font-weight:700;border-radius:8px;">Go to my area →</a>
    </td></tr></table>
    <p style="font-size:13px;color:#888;margin:0 0 36px;">⚠️ This link is valid for 5 minutes. If you did not request access, ignore this email.</p>
    <p style="font-size:15px;color:#444;margin:0 0 4px;">Best regards,</p>
    <p style="font-size:15px;font-weight:700;color:#111;margin:0 0 40px;">The Ai Bora team 💞</p>
  </td></tr>
  </table></td></tr></table>
</body>
</html>`;

    const resend = new Resend(process.env.RESEND_API_KEY);
    const { error } = await resend.emails.send({
      from: 'Ai Bora <geral@aibora.pt>',
      to: [emailNormalized],
      subject: `Your client area access — Ai Bora`,
      html,
    });

    if (error) console.error('[ClientMagicLink] Email unavailable:', error);
  } catch (error) {
    // Keep the response the same for an unknown client or a delivery failure.
    console.error('[ClientMagicLink] Could not issue login link:', error);
  }
  return res.status(200).json(ACKNOWLEDGEMENT);
}
