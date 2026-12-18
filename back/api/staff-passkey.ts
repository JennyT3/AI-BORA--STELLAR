import { createHash, randomUUID } from 'node:crypto';
import type { VercelRequest, VercelResponse } from '@vercel/node';
import {
  generateAuthenticationOptions, generateRegistrationOptions,
  verifyAuthenticationResponse, verifyRegistrationResponse,
  type AuthenticationResponseJSON, type RegistrationResponseJSON,
} from '@simplewebauthn/server';
import type { UserRecord } from 'firebase-admin/auth';
import { Timestamp, type Firestore } from 'firebase-admin/firestore';
import { getFirebaseAdminAuth, getFirebaseAdminDb } from './_lib/firebaseAdmin.js';
import { applyCors, checkRateLimit, checkSharedRateLimit, PRIVILEGED_ROLES, requireJsonBody, verifyFirebaseIdToken } from './_lib/security.js';

const RATE_LIMIT = { name: 'staff-passkey', limit: 20, windowMs: 60_000 } as const;
const CHALLENGE_TTL_MS = 5 * 60_000;
const RECENT_SIGN_IN_SECONDS = 5 * 60;
const CHALLENGES = 'staff_passkey_challenges';
const CREDENTIALS = 'staff_passkeys';
const CREDENTIAL_ID = /^[A-Za-z0-9_-]{1,1024}$/;
const CHALLENGE_ID = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/;

type RelyingParty = { origin: string; rpID: string };
type Scope = { type: 'registration' | 'authentication'; uid: string | null };

function relyingParty(): RelyingParty | null {
  const setting = process.env.WEBAUTHN_ORIGIN;
  const url = setting ? URL.parse(setting) : null;
  if (!url || url.username || url.password || url.pathname !== '/' || url.search || url.hash) return null;
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && url.hostname === 'localhost')) return null;
  return { origin: url.origin, rpID: url.hostname };
}

function userHandle(uid: string): Buffer {
  return createHash('sha256').update(`AI BORA staff passkey:${uid}`).digest();
}

function isStaff(role: unknown): boolean {
  return PRIVILEGED_ROLES.some(privileged => privileged === role);
}

async function activeStaff(uid: string): Promise<UserRecord | null> {
  try {
    const user = await getFirebaseAdminAuth().getUser(uid);
    return !user.disabled && isStaff(user.customClaims?.role) ? user : null;
  } catch (error) {
    if ((error as { code?: string }).code === 'auth/user-not-found') return null;
    throw error;
  }
}

async function enrollmentUser(req: VercelRequest, res: VercelResponse): Promise<UserRecord | null> {
  const session = await verifyFirebaseIdToken(req, { checkRevoked: true });
  if (!session) {
    res.status(401).json({ error: 'Sign in again before adding a passkey.' });
    return null;
  }
  const staff = isStaff(session.role) ? await activeStaff(session.uid) : null;
  if (!staff) {
    res.status(403).json({ error: 'Staff access is required to add a passkey.' });
    return null;
  }
  const age = Math.floor(Date.now() / 1000) - (session.authTime ?? NaN);
  if (!Number.isFinite(age) || age < 0 || age > RECENT_SIGN_IN_SECONDS) {
    res.status(401).json({ error: 'Sign in again before adding a passkey.' });
    return null;
  }
  return staff;
}

async function storeChallenge(db: Firestore, relyingParty: RelyingParty, scope: Scope, challenge: string) {
  const id = randomUUID();
  await db.collection(CHALLENGES).doc(id).create({
    ...scope,
    ...relyingParty,
    challenge,
    // Firestore Timestamp field covered by the staff_passkey_challenges TTL policy.
    expiresAt: Timestamp.fromMillis(Date.now() + CHALLENGE_TTL_MS),
  });
  return id;
}

async function consumeChallenge(db: Firestore, relyingParty: RelyingParty, scope: Scope, id: unknown) {
  if (typeof id !== 'string' || !CHALLENGE_ID.test(id)) return null;
  const ref = db.collection(CHALLENGES).doc(id);
  return db.runTransaction(async transaction => {
    const data = (await transaction.get(ref)).data();
    if (!data || data.type !== scope.type || data.uid !== scope.uid ||
        data.origin !== relyingParty.origin || data.rpID !== relyingParty.rpID ||
        typeof data.challenge !== 'string' || !(data.expiresAt instanceof Timestamp) ||
        data.expiresAt.toMillis() <= Date.now()) return null;
    transaction.delete(ref);
    return data.challenge;
  });
}

function hasCredentialId(value: unknown): value is { id: string } {
  return !!value && typeof value === 'object' && 'id' in value &&
    typeof value.id === 'string' && CREDENTIAL_ID.test(value.id);
}

async function register(req: VercelRequest, res: VercelResponse, db: Firestore, rp: RelyingParty) {
  const staff = await enrollmentUser(req, res);
  if (!staff) return;
  const scope: Scope = { type: 'registration', uid: staff.uid };
  if (req.body.action === 'register-options') {
    const existing = await db.collection(CREDENTIALS).where('uid', '==', staff.uid).get();
    const options = await generateRegistrationOptions({
      rpName: 'AI BORA',
      rpID: rp.rpID,
      userID: Uint8Array.from(userHandle(staff.uid)),
      userName: staff.email || staff.uid,
      attestationType: 'none',
      authenticatorSelection: { residentKey: 'required', userVerification: 'required' },
      excludeCredentials: existing.docs.filter(credential => credential.get('rpID') === rp.rpID)
        .map(credential => ({ id: credential.id })),
    });
    const challengeId = await storeChallenge(db, rp, scope, options.challenge);
    return res.status(200).json({ challengeId, options });
  }

  const response: unknown = req.body.response;
  if (!hasCredentialId(response)) return res.status(400).json({ error: 'Invalid passkey registration response.' });
  const expectedChallenge = await consumeChallenge(db, rp, scope, req.body.challengeId);
  if (!expectedChallenge) return res.status(400).json({ error: 'Start passkey registration again.' });

  let result: Awaited<ReturnType<typeof verifyRegistrationResponse>>;
  try {
    result = await verifyRegistrationResponse({
      response: response as RegistrationResponseJSON,
      expectedChallenge,
      expectedOrigin: rp.origin,
      expectedRPID: rp.rpID,
      requireUserPresence: true,
      requireUserVerification: true,
    });
  } catch {
    return res.status(400).json({ error: 'Passkey registration could not be verified.' });
  }
  if (!result.verified || result.registrationInfo.credential.id !== response.id) {
    return res.status(400).json({ error: 'Passkey registration could not be verified.' });
  }

  const { credential, credentialBackedUp, credentialDeviceType } = result.registrationInfo;
  try {
    await db.collection(CREDENTIALS).doc(credential.id).create({
      uid: staff.uid,
      rpID: rp.rpID,
      publicKey: Buffer.from(credential.publicKey),
      counter: credential.counter,
      credentialBackedUp,
      credentialDeviceType,
      createdAt: Timestamp.now(),
    });
  } catch (error) {
    if ((error as { code?: number }).code === 6) return res.status(409).json({ error: 'This passkey is already registered.' });
    throw error;
  }
  return res.status(200).json({ success: true });
}

async function signIn(req: VercelRequest, res: VercelResponse, db: Firestore, rp: RelyingParty) {
  const scope: Scope = { type: 'authentication', uid: null };
  if (req.body.action === 'sign-in-options') {
    const options = await generateAuthenticationOptions({ rpID: rp.rpID, userVerification: 'required' });
    const challengeId = await storeChallenge(db, rp, scope, options.challenge);
    return res.status(200).json({ challengeId, options });
  }

  const denied = () => res.status(401).json({ error: 'Passkey sign-in could not be verified. Please try again.' });
  const response: unknown = req.body.response;
  if (!hasCredentialId(response)) return denied();
  const expectedChallenge = await consumeChallenge(db, rp, scope, req.body.challengeId);
  if (!expectedChallenge) return denied();
  const ref = db.collection(CREDENTIALS).doc(response.id);
  const stored = (await ref.get()).data();
  if (!stored || stored.rpID !== rp.rpID || typeof stored.uid !== 'string' ||
      !(stored.publicKey instanceof Uint8Array) || !Number.isSafeInteger(stored.counter)) return denied();
  const assertion = response as AuthenticationResponseJSON;
  if (assertion.response?.userHandle !== userHandle(stored.uid).toString('base64url')) return denied();

  let result: Awaited<ReturnType<typeof verifyAuthenticationResponse>>;
  try {
    result = await verifyAuthenticationResponse({
      response: assertion,
      expectedChallenge,
      expectedOrigin: rp.origin,
      expectedRPID: rp.rpID,
      requireUserVerification: true,
      credential: {
        id: response.id,
        publicKey: Uint8Array.from(stored.publicKey),
        counter: stored.counter,
      },
    });
  } catch {
    return denied();
  }
  if (!result.verified || !await activeStaff(stored.uid)) return denied();

  const saved = await db.runTransaction(async transaction => {
    const current = (await transaction.get(ref)).data();
    if (!current || current.uid !== stored.uid || current.counter !== stored.counter) return false;
    transaction.update(ref, { counter: result.authenticationInfo.newCounter, lastUsedAt: Timestamp.now() });
    return true;
  });
  if (!saved) return denied();
  return res.status(200).json({ customToken: await getFirebaseAdminAuth().createCustomToken(stored.uid) });
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  applyCors(req, res);
  res.setHeader('Cache-Control', 'no-store');
  if (req.method === 'OPTIONS') return res.status(200).end();
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
  if (!requireJsonBody(req, res)) return;

  const action = req.body.action;
  const registering = action === 'register-options' || action === 'register-verify';
  if (!registering && action !== 'sign-in-options' && action !== 'sign-in-verify') {
    return res.status(400).json({ error: 'Invalid passkey action.' });
  }
  const rp = relyingParty();
  if (!rp) return res.status(503).json({ error: 'Passkeys are not configured for this app.' });
  if (req.headers.origin !== rp.origin) return res.status(403).json({ error: 'Passkeys are unavailable on this origin.' });
  if (!checkRateLimit(req, res, RATE_LIMIT)) return;

  try {
    const db = getFirebaseAdminDb();
    if (!await checkSharedRateLimit(req, res, RATE_LIMIT)) return;
    return registering ? await register(req, res, db, rp) : await signIn(req, res, db, rp);
  } catch (error) {
    console.error('[StaffPasskey] Request failed:', error);
    return res.status(503).json({ error: 'Passkey service unavailable. Please try again.' });
  }
}
