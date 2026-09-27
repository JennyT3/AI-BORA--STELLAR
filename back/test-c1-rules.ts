// Test C1 Firestore rules: verify collaboratorAddress cannot be set by client
import * as admin from 'firebase-admin';

const projectId = 'stellar-7ce04';

// Initialize with project ID only (uses GOOGLE_APPLICATION_CREDENTIALS env var)
admin.initializeApp({
  projectId,
});

const db = admin.firestore();

async function testC1Rules() {
  console.log('='.repeat(70));
  console.log('C1 VULNERABILITY TEST: Firestore Rules Block collaboratorAddress');
  console.log('='.repeat(70));

  // Test 1: Verify the rule file is correctly checking for forbidden keys
  console.log('\n📋 Rule Logic Check:');
  console.log('   The rule should block ANY document with keys in:');
  console.log('   ["collaboratorAddress", "collaboratorExternalId", "collaboratorEmail"]');
  console.log('   Line in firestore.rules:');
  console.log('   !request.resource.data.keys().hasAny([...])');

  // Test 2: Actual document write test
  console.log('\n🔍 Test 1: Attempt to create invoice WITH collaboratorAddress');
  const docId = `test-c1-${Date.now()}`;

  try {
    // This should FAIL because the document contains collaboratorAddress
    await db.collection('invoices').doc(docId).set({
      clientId: 'test-client-123',
      createdBy: 'test-admin-user',
      totalAmount: 50000, // Valid amount
      status: 'pending', // Valid status
      collaboratorAddress: 'GDXYZABC123', // ← THIS VIOLATES RULE
      collaboratorExternalId: 'ext-123',
      collaboratorEmail: 'collab@example.com',
    });

    console.log('❌ FAIL: Document was created WITH collaboratorAddress');
    console.log('   Rules are NOT working - C1 vulnerability is OPEN');
    return false;
  } catch (error: any) {
    if (error.code === 'permission-denied') {
      console.log('✅ PASS: Firestore rejected the write');
      console.log(`   Error: ${error.message}`);
      return true;
    } else {
      console.log(`⚠️  Unexpected error: ${error.code}: ${error.message}`);
      return false;
    }
  }
}

async function testValidWrite() {
  console.log('\n🔍 Test 2: Create valid invoice WITHOUT collaboratorAddress');

  const docId = `test-valid-${Date.now()}`;

  try {
    // This should SUCCEED because collaboratorAddress is NOT present
    await db.collection('invoices').doc(docId).set({
      clientId: 'test-client-456',
      createdBy: 'test-admin-user',
      totalAmount: 50000,
      status: 'pending',
      // NO collaboratorAddress field
    });

    console.log('✅ PASS: Valid invoice created without collaboratorAddress');
    console.log(`   Document ID: ${docId}`);

    // Clean up
    await db.collection('invoices').doc(docId).delete();
    console.log('   (Document cleaned up)');

    return true;
  } catch (error: any) {
    console.log(`❌ FAIL: Valid write was rejected: ${error.code}: ${error.message}`);
    return false;
  }
}

async function main() {
  try {
    const test1 = await testC1Rules();
    const test2 = await testValidWrite();

    console.log('\n' + '='.repeat(70));
    console.log('RESULTS:');
    console.log(`  C1 Block Test (reject WITH collaboratorAddress): ${test1 ? '✅ PASS' : '❌ FAIL'}`);
    console.log(`  Valid Write Test (allow WITHOUT collaboratorAddress): ${test2 ? '✅ PASS' : '❌ FAIL'}`);
    console.log('='.repeat(70));

    if (test1 && test2) {
      console.log('\n🎯 CONCLUSION: C1 Firestore rules are WORKING correctly');
      console.log('   collaboratorAddress cannot be set client-side');
    } else {
      console.log('\n🔴 CONCLUSION: C1 rules may not be working as expected');
    }

    process.exit(test1 && test2 ? 0 : 1);
  } catch (err) {
    console.error('Fatal error:', err);
    process.exit(1);
  }
}

main();
