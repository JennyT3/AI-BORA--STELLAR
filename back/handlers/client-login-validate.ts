/**
 * API Endpoint: Validate a client magic-link token and mint a session.
 *
 * (Bloque 2 / A4 fix)
 *
 * BEFORE: validated the token, marked it used, and returned `clientId` as
 * plain JSON — the clientId itself became the credential and the client
 * portal had no real session (Firestore rules could not even authorize it).
 *
 * NOW:
 *  1. Validates the single-use token (exists, unused, unexpired).
 *  2. Mints a short-lived Firebase **custom token** with
 *     uid = `client:<clientId>` and claim `role: 'client'`.
 *  3. The browser exchanges it via `signInWithCustomToken` (ClientLogin.tsx)
 *     and gets a real Firebase session — Firestore rules then apply.
 *
 * The `client:<id>` uid prefix keeps client sessions in a namespace disjoint
 * from Firebase Auth users (admin/salesRep), so a client uid can never be
 * confused with a real Auth account.
 */

import type { VercelRequest, VercelResponse } from '@vercel/node';
import { canSignInClient, clientLoginTokenId } from '../api/_lib/clientLogin.js';
import { normalizeEmail } from '../api/_lib/email.js';
import { getFirebaseAdminAuth, getFirebaseAdminDb } from '../api/_lib/firebaseAdmin.js';
import { applyCors, checkRateLimit, checkSharedRateLimit, requireJsonBody } from '../api/_lib/security.js';

const RATE_LIMIT = { name: 'client-login-validate', limit: 20, windowMs: 60_000 } as const;

export default async function handler(req: VercelRequest, res: VercelResponse) {
  applyCors(req, res);
  if (req.method === 'OPTIONS') return res.status(200).end();
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
  if (!requireJsonBody(req, res) || !checkRateLimit(req, res, RATE_LIMIT)) return;

  const token = typeof req.body.token === 'string' ? req.body.token.trim() : '';
  if (!/^[0-9a-f]{48}$/.test(token)) {
    return res.status(401).json({ error: 'Link invalid' });
  }

  if (!await checkSharedRateLimit(req, res, RATE_LIMIT)) return;
  try {
    const db = getFirebaseAdminDb();
    const logins = db.collection('client_logins');
    const login = await db.runTransaction(async (transaction) => {
      const hashed = await transaction.get(logins.doc(clientLoginTokenId(token)));
      const snap = hashed.exists ? hashed : await transaction.get(logins.doc(token));
      const data = snap.data();
      if (!data || typeof data.clientId !== 'string' || !data.clientId || data.clientId.includes('/')) {
        return { error: 'Link invalid' } as const;
      }
      if (data.used) return { error: 'Link already used' } as const;

      const expiry = Date.parse(data.expiresAt);
      if (!Number.isFinite(expiry) || expiry <= Date.now()) {
        return { error: 'Link expired' } as const;
      }

      const client = (await transaction.get(db.collection('clients').doc(data.clientId))).data();
      const clientEmail = normalizeEmail(client?.email);
      if (!clientEmail || normalizeEmail(data.email) !== clientEmail ||
        !canSignInClient(client ?? undefined)) {
        return { error: 'Link invalid' } as const;
      }

      transaction.update(snap.ref, { used: true, usedAt: new Date().toISOString() });
      return { clientId: data.clientId, clientEmail };
    });

    if ('error' in login) return res.status(401).json({ error: login.error });

    const { clientId, clientEmail } = login;
    const auth = getFirebaseAdminAuth();
    const sessionUid = 'client:' + clientId;
    try {
      await auth.getUser(sessionUid);
    } catch (error) {
      if ((error as { code?: string })?.code !== 'auth/user-not-found') throw error;
      try {
        await auth.createUser({ uid: sessionUid });
      } catch (creationError) {
        // A different valid link can create the same virtual user concurrently.
        if ((creationError as { code?: string })?.code !== 'auth/uid-already-exists') throw creationError;
      }
    }

    const customToken = await auth.createCustomToken(sessionUid, { role: 'client', clientId, clientEmail });
    return res.status(200).json({ success: true, customToken, clientId });
  } catch (error) {
    console.error('[ClientLogin] Could not validate link:', error);
    return res.status(500).json({ error: 'Could not validate login link' });
  }
}
