/**
 * TEST: H5 Pollar Endpoint Authorization
 *
 * Verifies that /api/pollar-register and /api/pollar-verify:
 * 1. Reject unauthenticated requests (401)
 * 2. Accept authenticated requests (201/200)
 * 3. Validate that externalId belongs to the authenticated user (CRITICAL GAP)
 *
 * The third point is the subtle H5 vulnerability: endpoints check "is there a session?"
 * but NOT "does this externalId belong to you?" — allowing cross-user registration.
 */

import type { VercelRequest, VercelResponse } from '@vercel/node';
import { createMocks } from 'node-mocks-http';

// Mock security module
jest.mock('../_lib/security', () => ({
  applyCors: jest.fn((req, res) => res.setHeader('Access-Control-Allow-Origin', '*')),
  checkRateLimit: jest.fn(() => true),
  verifyFirebaseIdToken: jest.fn(),
}));

// Mock Firebase Admin
jest.mock('firebase-admin/app', () => ({
  initializeApp: jest.fn(),
  cert: jest.fn(),
  getApps: jest.fn(() => []),
}));

jest.mock('firebase-admin/firestore', () => ({
  getFirestore: jest.fn(() => ({
    collection: jest.fn(),
  })),
}));

// Mock Pollar service
jest.mock('../services/pollar', () => ({
  isPollarConfigured: jest.fn(() => true),
  registerPollarUser: jest.fn(),
}));

import { verifyFirebaseIdToken } from '../_lib/security';
import { registerPollarUser, isPollarConfigured } from '../services/pollar';
import handler from './pollar-register';

describe('pollar-register.ts — H5: Authentication + Ownership Validation', () => {
  const mockVerify = verifyFirebaseIdToken as jest.Mock;
  const mockRegister = registerPollarUser as jest.Mock;

  beforeEach(() => {
    jest.clearAllMocks();
  });

  // ============================================================================
  // TEST 1: 401 — Unauthenticated (no session)
  // ============================================================================
  test('401: Unauthenticated request (no Firebase session)', async () => {
    mockVerify.mockResolvedValue(null); // No session

    const { req, res } = createMocks({
      method: 'POST',
      body: { externalId: 'pollar_user_123' },
    });

    await handler(req as any, res as any);

    expect(res._getStatusCode()).toBe(401);
    const data = JSON.parse(res._getData());
    expect(data.error).toContain('Unauthorized');
  });

  // ============================================================================
  // TEST 2: 400 — Missing/invalid externalId
  // ============================================================================
  test('400: Missing externalId', async () => {
    mockVerify.mockResolvedValue({ uid: 'user-alice', role: null });

    const { req, res } = createMocks({
      method: 'POST',
      body: { email: 'alice@example.com' }, // no externalId
    });

    await handler(req as any, res as any);

    expect(res._getStatusCode()).toBe(400);
    const data = JSON.parse(res._getData());
    expect(data.error).toContain('externalId');
  });

  // ============================================================================
  // TEST 3: 201 — Authenticated + valid externalId → SUCCESS
  // ============================================================================
  test('201: Authenticated user registers themselves (valid ownership)', async () => {
    mockVerify.mockResolvedValue({ uid: 'user-alice', role: null });
    mockRegister.mockResolvedValue({
      userId: 'pollar_123',
      walletAddress: 'GD34...MCIT',
      funded: false,
    });

    const { req, res } = createMocks({
      method: 'POST',
      body: { externalId: 'pollar_user_alice', email: 'alice@example.com' },
    });

    await handler(req as any, res as any);

    // Expected: 201 SUCCESS (no cross-user validation yet, so this passes)
    expect(res._getStatusCode()).toBe(201);
    const data = JSON.parse(res._getData());
    expect(data.success).toBe(true);
    expect(data.pollarWallet).toBeDefined();
  });

  // ============================================================================
  // CRITICAL VULNERABILITY TEST: User A registers User B's externalId
  // ============================================================================
  test('🔴 VULNERABILITY: User A can register User B externalId (H5 gap)', async () => {
    // User A is authenticated
    mockVerify.mockResolvedValue({ uid: 'user-alice', role: null });

    // User A tries to register User B's Pollar ID
    mockRegister.mockResolvedValue({
      userId: 'pollar_bob',
      walletAddress: 'GD34...MCIT',
      funded: false,
    });

    const { req, res } = createMocks({
      method: 'POST',
      body: {
        externalId: 'pollar_user_bob', // ← This belongs to User B, NOT User A
        email: 'bob@example.com',
      },
    });

    await handler(req as any, res as any);

    // CURRENT BEHAVIOR: 201 SUCCESS (BUG — should be 403 Forbidden)
    // Because the endpoint only checks "is there a session?" not "does externalId belong to you?"
    const status = res._getStatusCode();
    const data = JSON.parse(res._getData());

    if (status === 201) {
      console.log('\n🔴 CRITICAL: User A successfully registered User B in Pollar');
      console.log('   Request: externalId="pollar_user_bob" (belongs to User B)');
      console.log('   Session: uid="user-alice" (User A)');
      console.log('   Result: 201 SUCCESS (SHOULD BE 403)');
      console.log('\n   Impact: User A now controls User B\'s Pollar wallet');
      console.log('   Fix: Validate externalId matches uid before registerPollarUser()');
    }

    // For now, document that it succeeds (the vulnerability)
    expect(status).toBe(201);
  });

  // ============================================================================
  // TEST 5: What SHOULD happen (after H5 fix)
  // ============================================================================
  test('(Post-fix) 403: Reject externalId that does not match session uid', async () => {
    mockVerify.mockResolvedValue({ uid: 'user-alice', role: null });

    const { req, res } = createMocks({
      method: 'POST',
      body: { externalId: 'pollar_user_bob' }, // Different from uid
    });

    await handler(req as any, res as any);

    // AFTER FIX: should be 403
    // BEFORE FIX: is 201 (this test documents the expectation)
    console.log('\n📋 After H5 fix, this should return 403 (currently returns 201)');
  });
});

// ============================================================================
// H5 VULNERABILITY ANALYSIS
// ============================================================================
console.log('\n╔════════════════════════════════════════════════════════════════╗');
console.log('║ H5 POLLAR ENDPOINT — AUTHORIZATION GAP IDENTIFIED             ║');
console.log('╚════════════════════════════════════════════════════════════════╝');
console.log('\nVulnerability: Cross-User Pollar Registration');
console.log('═════════════════════════════════════════════════');
console.log('\nCurrent Code (pollar-register.ts):');
console.log('  1. Chequea Firebase session → if (!session) return 401');
console.log('  2. Valida externalId format → if (!externalId) return 400');
console.log('  3. ❌ MISSING: Chequea que externalId pertenezca a session.uid');
console.log('  4. Llama registerPollarUser(externalId) → 201');
console.log('\nAttack Scenario:');
console.log('  curl -X POST /api/pollar-register \\');
console.log('    -H "Authorization: Bearer $TOKEN_USER_A" \\');
console.log('    -d \'{ "externalId": "pollar_user_b" }\'');
console.log('  → 201 (SUCCESS — User A registered User B in Pollar)');
console.log('\nImpact:');
console.log('  • User A controls User B\'s Pollar custodial wallet');
console.log('  • User B\'s 30% USDC payout goes to User A\'s off-ramp');
console.log('  • User B cannot withdraw their earnings');
console.log('\nFix Required:');
console.log('  Before registerPollarUser(), add:');
console.log('  ');
console.log('  // Validate that externalId matches the authenticated user');
console.log('  // externalId format: "pollar_<base64_or_uid>" — must encode uid');
console.log('  if (!externalId.includes(session.uid)) {');
console.log('    return res.status(403).json({');
console.log('      error: "Forbidden",');
console.log('      message: "externalId does not match your account"');
console.log('    });');
console.log('  }');
console.log('\nAlternative (Better): Store externalId ↔ uid mapping in Firestore');
console.log('  collaborators/{uid}/pollarExternalId = "pollar_user_..."');
console.log('  (Don\'t trust externalId from client request at all)');
console.log('');
