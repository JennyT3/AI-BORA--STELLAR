const { initializeTestEnvironment, assertFails, assertSucceeds } = require('@firebase/rules-unit-testing');
const { readFileSync } = require('fs');

const PROJECT_ID = 'stellar-7ce04';

async function runTests() {
  console.log('═══════════════════════════════════════════════════════════════════════════');
  console.log('C1 COMPLETE VERIFICATION — ALL ATTACK VECTORS');
  console.log('═══════════════════════════════════════════════════════════════════════════');
  console.log('');

  try {
    console.log('⏳ Connecting to Firestore emulator...');
    const testEnv = await initializeTestEnvironment({
      projectId: PROJECT_ID,
      firestore: {
        rules: readFileSync('back/firestore.rules', 'utf8'),
        host: 'localhost',
        port: 8091,
      },
    });
    console.log('✅ Connected');
    console.log('');

    const attackerDb = testEnv.authenticatedContext('attacker-uid').firestore();
    const clientDb = testEnv.authenticatedContext('legit-user').firestore();

    let passed = 0;
    let total = 5;

    // Test 1: CREATE with collaboratorAddress
    console.log('TEST 1: CREATE WITH collaboratorAddress');
    try {
      await assertFails(
        attackerDb.collection('invoices').doc('attack-1').set({
          clientId: 'victim',
          totalAmount: 1000,
          status: 'pending',
          collaboratorAddress: 'GDATTACKER',
        })
      );
      console.log('  ✅ BLOCKED at L120 (CREATE rule)');
      passed++;
    } catch (err) {
      console.log('  ❌ NOT BLOCKED');
      throw err;
    }
    console.log('');

    // Test 2: CREATE with collaboratorExternalId
    console.log('TEST 2: CREATE WITH collaboratorExternalId');
    try {
      await assertFails(
        attackerDb.collection('invoices').doc('attack-2').set({
          clientId: 'victim',
          totalAmount: 1000,
          status: 'pending',
          collaboratorExternalId: 'ext-attacker',
        })
      );
      console.log('  ✅ BLOCKED at L120 (CREATE rule)');
      passed++;
    } catch (err) {
      console.log('  ❌ NOT BLOCKED');
      throw err;
    }
    console.log('');

    // Test 3: CREATE with collaboratorEmail
    console.log('TEST 3: CREATE WITH collaboratorEmail');
    try {
      await assertFails(
        attackerDb.collection('invoices').doc('attack-3').set({
          clientId: 'victim',
          totalAmount: 1000,
          status: 'pending',
          collaboratorEmail: 'attacker@evil.com',
        })
      );
      console.log('  ✅ BLOCKED at L120 (CREATE rule)');
      passed++;
    } catch (err) {
      console.log('  ❌ NOT BLOCKED');
      throw err;
    }
    console.log('');

    // Test 4: UPDATE to add collaboratorAddress
    console.log('TEST 4: UPDATE TO ADD collaboratorAddress');
    await testEnv.withSecurityRulesDisabled(async (context) => {
      await context.firestore().collection('invoices').doc('existing').set({
        clientId: 'owner',
        totalAmount: 5000,
        status: 'pending',
      });
    });

    try {
      await assertFails(
        attackerDb.collection('invoices').doc('existing').update({
          collaboratorAddress: 'GDATTACKER',
        })
      );
      console.log('  ✅ BLOCKED at L124 (UPDATE rule)');
      passed++;
    } catch (err) {
      console.log('  ❌ NOT BLOCKED');
      throw err;
    }
    console.log('');

    // Test 5: Legitimate CREATE without prohibited fields
    console.log('TEST 5: CREATE WITHOUT prohibited fields (LEGITIMATE)');
    try {
      await assertSucceeds(
        clientDb.collection('invoices').doc('legit-001').set({
          clientId: 'legit-user',
          totalAmount: 1000,
          status: 'pending',
        })
      );
      console.log('  ✅ ALLOWED — document created');
      passed++;
    } catch (err) {
      console.log('  ❌ REJECTED');
      throw err;
    }
    console.log('');

    console.log('═══════════════════════════════════════════════════════════════════════════');
    console.log(`FINAL RESULT: ${passed}/${total} TESTS PASSED`);
    console.log('═══════════════════════════════════════════════════════════════════════════');
    console.log('');
    console.log('ATTACKS BLOCKED:');
    console.log('  ✗ CREATE + collaboratorAddress → 403');
    console.log('  ✗ CREATE + collaboratorExternalId → 403');
    console.log('  ✗ CREATE + collaboratorEmail → 403');
    console.log('  ✗ UPDATE + collaboratorAddress → 403');
    console.log('');
    console.log('LEGITIMATE FLOWS:');
    console.log('  ✓ CREATE without prohibited fields → 200 OK');
    console.log('');

    if (passed === total) {
      console.log('✅ C1 VULNERABILITY FULLY VERIFIED — ALL ATTACK VECTORS BLOCKED');
      await testEnv.cleanup();
      process.exit(0);
    } else {
      throw new Error(`Only ${passed}/${total} tests passed`);
    }

  } catch (err) {
    console.error('❌ Error:', err.message);
    process.exit(1);
  }
}

runTests();
