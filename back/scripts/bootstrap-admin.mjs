#!/usr/bin/env node
/**
 * One-time bootstrap for the FIRST admin custom claim.
 *
 * Usage (see docs/ADMIN_BOOTSTRAP.md):
 *   node back/scripts/bootstrap-admin.mjs admin@aibora.pt
 *   node back/scripts/bootstrap-admin.mjs --uid <firebase-uid>
 *
 * Uses Firebase Admin credentials from the server environment:
 *   FIREBASE_PROJECT_ID, FIREBASE_CLIENT_EMAIL, FIREBASE_PRIVATE_KEY
 * or GOOGLE_APPLICATION_CREDENTIALS=/path/to/service-account.json
 *
 * This is intentionally a server-side CLI script, not an HTTP endpoint:
 * before an admin exists, no caller can satisfy the two-factor requirement
 * of /api/set-admin-claim (INTERNAL_API_KEY + admin Firebase ID token).
 */
import { applicationDefault, cert, deleteApp, initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';

function fail(message) {
  console.error(`bootstrap-admin: ${message}`);
  process.exit(1);
}

const args = process.argv.slice(2);
let email = '';
let uid = '';
for (let index = 0; index < args.length; index += 1) {
  const arg = args[index];
  if (arg === '--uid') {
    uid = args[index + 1] || '';
    index += 1;
  } else if (arg === '--email') {
    email = args[index + 1] || '';
    index += 1;
  } else if (!arg.startsWith('-')) {
    if (arg.includes('@')) email = arg;
    else uid = arg;
  } else {
    fail(`unknown option ${arg}`);
  }
}

email = email.trim().toLowerCase();
uid = uid.trim();
if (!uid && !email) {
  fail('provide an admin email or --uid <firebase-uid>');
}

const projectId = process.env.FIREBASE_PROJECT_ID || process.env.GCLOUD_PROJECT;
const clientEmail = process.env.FIREBASE_CLIENT_EMAIL;
const privateKey = process.env.FIREBASE_PRIVATE_KEY?.replace(/\\n/g, '\n');

let app;
if (clientEmail && privateKey) {
  if (!projectId) fail('FIREBASE_PROJECT_ID is required with FIREBASE_CLIENT_EMAIL/FIREBASE_PRIVATE_KEY');
  app = initializeApp({
    credential: cert({ projectId, clientEmail, privateKey }),
    projectId,
  });
} else if (process.env.GOOGLE_APPLICATION_CREDENTIALS) {
  app = initializeApp({
    credential: applicationDefault(),
    ...(projectId ? { projectId } : {}),
  });
} else {
  fail('configure FIREBASE_PROJECT_ID + FIREBASE_CLIENT_EMAIL + FIREBASE_PRIVATE_KEY, or GOOGLE_APPLICATION_CREDENTIALS');
}

try {
  const auth = getAuth(app);
  let user;
  if (uid) {
    user = await auth.getUser(uid);
  } else {
    user = await auth.getUserByEmail(email);
  }

  const existingClaims = user.customClaims && typeof user.customClaims === 'object'
    ? user.customClaims
    : {};
  await auth.setCustomUserClaims(user.uid, { ...existingClaims, role: 'admin' });

  console.log(JSON.stringify({
    success: true,
    uid: user.uid,
    email: user.email || null,
    role: 'admin',
    previousRole: existingClaims.role || null,
    message: 'Custom claim role=admin set. Have the admin sign out and sign back in (or refresh their ID token) before using admin tools.',
  }, null, 2));
} catch (error) {
  fail(error?.message || String(error));
} finally {
  await deleteApp(app).catch(() => {});
}
