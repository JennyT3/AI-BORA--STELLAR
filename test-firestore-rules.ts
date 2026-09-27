// Test script to verify Firestore rules reject collaboratorAddress writes from non-admin
import { initializeApp, cert } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import * as fs from 'fs';

const serviceAccountPath = process.env.GOOGLE_APPLICATION_CREDENTIALS;
if (!serviceAccountPath) {
  console.error('❌ GOOGLE_APPLICATION_CREDENTIALS not set');
  process.exit(1);
}

// Initialize Firebase with service account
const app = initializeApp({
  credential: cert(JSON.parse(fs.readFileSync(serviceAccountPath, 'utf-8'))),
});

const db = getFirestore(app);

async function testCollaboratorAddressRejection() {
  console.log('🔍 Test 1: Attempt to create invoice WITH collaboratorAddress (should fail)');
  try {
    const invoiceRef = db.collection('invoices').doc(`test-c1-${Date.now()}`);
    await invoiceRef.set({
      clientId: 'test-client-123',
      createdBy: 'test-user-456',
      totalAmount: 10000,
      status: 'pending',
      collaboratorAddress: 'GDXYZABC123', // ← THIS SHOULD BE BLOCKED
      collaboratorExternalId: 'ext-123',
      collaboratorEmail: 'test@example.com',
    });
    console.log('❌ FAIL: Invoice created WITH collaboratorAddress (rules did NOT block it)');
    return false;
  } catch (err: any) {
    if (err.code === 'permission-denied' || err.message.includes('Permission denied')) {
      console.log('✅ PASS: Firestore rejected write with collaboratorAddress');
      console.log(`   Error: ${err.message}`);
      return true;
    } else {
      console.log(`❌ UNEXPECTED ERROR: ${err.message}`);
      return false;
    }
  }
}

async function testValidInvoiceWithoutCollaboratorAddress() {
  console.log('\n🔍 Test 2: Create invoice WITHOUT collaboratorAddress (should succeed)');
  try {
    const invoiceRef = db.collection('invoices').doc(`test-valid-${Date.now()}`);
    await invoiceRef.set({
      clientId: 'test-client-123',
      createdBy: 'test-user-456',
      totalAmount: 10000,
      status: 'pending',
    });
    console.log('✅ PASS: Valid invoice created without collaboratorAddress');
    return true;
  } catch (err: any) {
    console.log(`❌ FAIL: Valid invoice rejected: ${err.message}`);
    return false;
  }
}

async function run() {
  try {
    const test1 = await testCollaboratorAddressRejection();
    const test2 = await testValidInvoiceWithoutCollaboratorAddress();

    console.log('\n' + '='.repeat(60));
    console.log('SUMMARY:');
    console.log(`  Test 1 (C1 block): ${test1 ? '✅ PASS' : '❌ FAIL'}`);
    console.log(`  Test 2 (valid write): ${test2 ? '✅ PASS' : '❌ FAIL'}`);
    console.log('='.repeat(60));

    process.exit(test1 && test2 ? 0 : 1);
  } catch (err) {
    console.error('Fatal error:', err);
    process.exit(1);
  }
}

run();
