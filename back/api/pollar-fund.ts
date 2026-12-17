/**
 * POST /api/pollar-fund
 *
 * Triggers on-chain funding of a collaborator's custodial Pollar wallet
 * (CAP-33 sponsored createAccount). Should be called after the PaymentSplitter
 * executes the 30% transfer so the collaborator's wallet is active on Stellar
 * and can receive USDC.
 *
 * Body:
 *   publicKey  — Stellar G... public key of the Pollar custodial wallet to fund
 *   invoiceId  — optional — stored on the invoice record on success
 *
 * Auth: requires admin Firebase ID token OR INTERNAL_API_KEY.
 *       stellar-pay calls this internally after a successful split.
 *
 * Idempotent: Pollar's /wallets/fund returns 200 if already funded.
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

const RATE_LIMIT = { name: 'pollar-fund', limit: 20, windowMs: 60_000 } as const;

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

  const session = await verifyFirebaseIdToken(req);
  const isPrivileged = session && PRIVILEGED_ROLES.includes(session.role as never);
  const internalKey = req.headers['x-api-key'];
  const configured = process.env.INTERNAL_API_KEY;
  const keyOk = configured && internalKey === configured;

  if (!isPrivileged && !keyOk) {
    if (!requireInternalApiKey(req, res)) return;
  }

  if (!isPollarConfigured()) {
    return res.status(503).json({
      error: 'Pollar not configured',
      message: 'Set POLLAR_SECRET_KEY in environment variables.',
    });
  }

  const { publicKey, invoiceId } = req.body ?? {};

  if (!publicKey || typeof publicKey !== 'string') {
    return res.status(400).json({ error: 'publicKey is required' });
  }

  if (!/^G[A-Z2-7]{55}$/.test(publicKey)) {
    return res.status(400).json({ error: 'publicKey is not a valid Stellar public key' });
  }

  try {
    const result = await fundPollarWallet(publicKey);

    if (invoiceId && typeof invoiceId === 'string') {
      try {
        await db.collection('invoices').doc(invoiceId).update({
          pollarWalletFunded: true,
          pollarWalletFundedAt: new Date().toISOString(),
          pollarStartingBalance: result.startingBalance,
        });
      } catch {
        // Non-blocking — wallet is funded regardless of Firestore write.
      }
    }

    return res.status(200).json({
      success: true,
      publicKey: result.publicKey,
      startingBalance: result.startingBalance,
      invoiceId: invoiceId ?? null,
    });
  } catch (error: any) {
    const status = error?.status ?? 500;
    const message = error?.message ?? 'Pollar wallet funding failed';
    console.error('[PollarFund] Error:', error);
    return res.status(status >= 400 && status < 600 ? status : 500).json({
      success: false,
      error: message,
    });
  }
}
