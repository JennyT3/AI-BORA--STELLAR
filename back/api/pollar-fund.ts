/**
 * POST /api/pollar-fund
 *
 * Funds a collaborator's custodial Pollar wallet on-chain (CAP-33 sponsored createAccount).
 * Restricted to wallets registered via /api/pollar-register (verified against Firestore).
 * Idempotent: skips if the wallet is already funded.
 *
 * Body:  publicKey (Stellar G... address), invoiceId (optional)
 * Auth:  admin Firebase ID token or INTERNAL_API_KEY
 */

import type { VercelRequest, VercelResponse } from '@vercel/node';
import { initializeApp, cert, getApps } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import { fundPollarWallet, isPollarConfigured } from '../services/pollar.js';
import {
  applyCors,
  checkRateLimit,
  verifyFirebaseIdToken,
  PRIVILEGED_ROLES,
  requireInternalApiKey,
} from './_lib/security.js';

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

  const { publicKey, invoiceId } = req.body ?? {};

  if (!publicKey || typeof publicKey !== 'string') return res.status(400).json({ error: 'publicKey required' });
  if (!/^G[A-Z2-7]{55}$/.test(publicKey)) return res.status(400).json({ error: 'Invalid Stellar public key' });

  // Restrict to wallets registered as Pollar collaborator wallets in Firestore.
  // Field name is pollarWalletAddress (written by stellar-pay.ts after split).
  const registeredSnap = await db.collection('invoices').where('pollarWalletAddress', '==', publicKey).limit(1).get();
  if (registeredSnap.empty) {
    return res.status(403).json({ error: 'publicKey is not a registered Pollar collaborator wallet.' });
  }

  const invoiceDoc = registeredSnap.docs[0];

  // Atomic check-and-set: prevent concurrent double-funding via a Firestore transaction.
  // Two simultaneous requests would race to set pollarWalletFunding=true; only one wins.
  let shouldFund = false;
  await db.runTransaction(async (txn) => {
    const snap = await txn.get(invoiceDoc.ref);
    const data = snap.data() ?? {};
    if (data.pollarWalletFunded === true || data.pollarWalletFunding === true) {
      return;
    }
    txn.update(invoiceDoc.ref, { pollarWalletFunding: true });
    shouldFund = true;
  });

  if (!shouldFund) {
    return res.status(200).json({ success: true, skipped: true, reason: 'Already funded or in progress', publicKey });
  }

  try {
    const result = await fundPollarWallet(publicKey);

    const updateRef = invoiceId ? db.collection('invoices').doc(String(invoiceId)) : invoiceDoc.ref;
    await updateRef.update({
      pollarWalletFunded: true,
      pollarWalletFunding: false,
      pollarWalletFundedAt: new Date().toISOString(),
      pollarStartingBalance: result.startingBalance,
    });

    return res.status(200).json({ success: true, publicKey: result.publicKey, startingBalance: result.startingBalance });
  } catch (error: any) {
    console.error('[PollarFund] Error:', error);
    // Release the in-progress lock so a retry is possible.
    await invoiceDoc.ref.update({ pollarWalletFunding: false }).catch(() => {});
    return res.status(error?.status ?? 500).json({ success: false, error: error?.message ?? 'Pollar fund failed' });
  }
}
