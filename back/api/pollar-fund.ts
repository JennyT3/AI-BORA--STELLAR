/**
 * POST /api/pollar-fund
 *
 * Funds a collaborator's custodial Pollar wallet on-chain (CAP-33 sponsored createAccount).
 * Restricted to wallets registered via /api/pollar-register (verified against Firestore).
 * Idempotent: skips if the wallet is already funded or a fund is in progress.
 *
 * Body:  publicKey (Stellar G... address)
 * Auth:  admin Firebase ID token or INTERNAL_API_KEY
 */

import type { VercelRequest, VercelResponse } from '@vercel/node';
import { initializeApp, cert, getApps } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import { fundPollarWallet, isPollarConfigured } from '../services/pollar.js';
import { applyCors, checkRateLimit, verifyFirebaseIdToken, PRIVILEGED_ROLES, requireInternalApiKey } from './_lib/security.js';
import { acquirePollarFundLock, markPollarFundComplete, releasePollarFundLock } from './_lib/pollarFundLock.js';

const RATE_LIMIT = { name: 'pollar-fund', limit: 10, windowMs: 60_000 } as const;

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
  if (req.method === 'OPTIONS') { applyCors(req, res); return res.status(200).end(); }
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });

  applyCors(req, res);
  if (!checkRateLimit(req, res, RATE_LIMIT)) return;

  const session = await verifyFirebaseIdToken(req);
  const isPrivileged = session && PRIVILEGED_ROLES.includes(session.role as never);
  const keyOk = process.env.INTERNAL_API_KEY && req.headers['x-api-key'] === process.env.INTERNAL_API_KEY;
  if (!isPrivileged && !keyOk) {
    if (!requireInternalApiKey(req, res)) return;
  }

  if (!isPollarConfigured()) {
    return res.status(503).json({ error: 'POLLAR_SECRET_KEY not configured.' });
  }

  const { publicKey } = req.body ?? {};

  if (!publicKey || typeof publicKey !== 'string') return res.status(400).json({ error: 'publicKey required' });
  if (!/^G[A-Z2-7]{55}$/.test(publicKey)) return res.status(400).json({ error: 'Invalid Stellar public key' });

  // Restrict to wallets registered as Pollar collaborator wallets in Firestore.
  // Field name is pollarWalletAddress (written by stellar-pay.ts after split).
  const registeredSnap = await db.collection('invoices').where('pollarWalletAddress', '==', publicKey).limit(1).get();
  if (registeredSnap.empty) {
    return res.status(403).json({ error: 'publicKey is not a registered Pollar collaborator wallet.' });
  }

  // Per-wallet lock shared with stellar-pay.ts auto-fund — returns true only if lock was acquired.
  const acquired = await acquirePollarFundLock(publicKey, 'pollar-fund');
  if (!acquired) {
    return res.status(200).json({ success: true, skipped: true, reason: 'Already funded or in progress', publicKey });
  }

  // Always write the funded flag to the invoice that owns the wallet (the locked one).
  const lockedInvoice = registeredSnap.docs[0];

  let fundResult: { publicKey: string; startingBalance: string };
  try {
    fundResult = await fundPollarWallet(publicKey);
  } catch (fundError: any) {
    // Money has NOT moved — safe to release the lock and allow retry.
    await releasePollarFundLock(publicKey);
    console.error('[PollarFund] fundPollarWallet failed:', fundError?.message);
    return res.status(fundError?.status ?? 500).json({ success: false, error: fundError?.message ?? 'Pollar fund failed' });
  }

  // Money has moved — mark lock as permanently funded before writing the invoice flag.
  // This prevents any concurrent or future retry from double-funding even if the write below fails.
  await markPollarFundComplete(publicKey);

  try {
    await lockedInvoice.ref.update({
      pollarWalletFunded: true,
      pollarWalletFundedAt: new Date().toISOString(),
      pollarStartingBalance: fundResult.startingBalance,
    });
  } catch (writeError: any) {
    // Lock stays (funded: true) so no double-fund possible. Invoice flag is best-effort.
    console.error('[PollarFund] Invoice flag write failed (wallet was funded):', writeError?.message);
  }

  return res.status(200).json({ success: true, publicKey: fundResult.publicKey, startingBalance: fundResult.startingBalance });
}
