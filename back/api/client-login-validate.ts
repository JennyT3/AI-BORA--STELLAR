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
import { initializeApp, cert, getApps } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore } from 'firebase-admin/firestore';
import { applyCors, checkRateLimit } from './_lib/security.js';

const RATE_LIMIT = { name: 'client-login-validate', limit: 20, windowMs: 60_000 } as const;

if (!getApps().length) {
  initializeApp({
    credential: cert({
      projectId: process.env.FIREBASE_PROJECT_ID,
      clientEmail: process.env.FIREBASE_CLIENT_EMAIL,
      privateKey: process.env.FIREBASE_PRIVATE_KEY?.replace(/\\n/g, '\n'),
    }),
  });
}

const db = getFirestore();

export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (req.method === 'OPTIONS') {
    applyCors(req, res);
    return res.status(200).end();
  }
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  applyCors(req, res);
  if (!checkRateLimit(req, res, RATE_LIMIT)) return;

  const { token } = req.body;

  if (!token || typeof token !== 'string') {
    return res.status(400).json({ error: 'Token is required' });
  }

  const docRef = db.collection('client_logins').doc(token.trim());
  const snap = await docRef.get();

  if (!snap.exists) {
    return res.status(400).json({ error: 'Link invalid' });
  }

  const login = snap.data();

  if (!login) {
    return res.status(400).json({ error: 'Link invalid' });
  }

  if (login.used) {
    return res.status(400).json({ error: 'Link already used' });
  }

  if (new Date(login.expiresAt) < new Date()) {
    return res.status(400).json({ error: 'Link expired' });
  }

  // Mark single-use BEFORE minting the session token.
  await docRef.update({ used: true, usedAt: new Date().toISOString() });

  const clientId = String(login.clientId);
  const sessionUid = `client:${clientId}`;

  // Ensure the virtual Auth user exists for this client (idempotent).
  try {
    await getAuth().getUser(sessionUid);
  } catch {
    await getAuth().createUser({ uid: sessionUid });
  }

  const customToken = await getAuth().createCustomToken(sessionUid, {
    role: 'client',
    clientId,
  });

  return res.status(200).json({
    success: true,
    customToken,
    clientId,
  });
}
