/**
 * Shared, lazy firebase-admin initialisation for API routes.
 *
 * Several routes call getFirestore() without ever calling initializeApp(),
 * which throws "The default Firebase app does not exist" at request time.
 * Use getAdminDb() instead of getFirestore() so the app is always initialised
 * exactly once per function instance.
 */

import { initializeApp, cert, getApps, type App } from 'firebase-admin/app';
import { getFirestore, type Firestore } from 'firebase-admin/firestore';

export function getAdminApp(): App {
  const existing = getApps()[0];
  if (existing) return existing;
  return initializeApp({
    credential: cert({
      projectId: process.env.FIREBASE_PROJECT_ID,
      clientEmail: process.env.FIREBASE_CLIENT_EMAIL,
      privateKey: process.env.FIREBASE_PRIVATE_KEY?.replace(/\\n/g, '\n'),
    }),
  });
}

export function getAdminDb(): Firestore {
  return getFirestore(getAdminApp());
}
