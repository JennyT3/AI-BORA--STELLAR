const { initializeTestEnvironment, assertFails, assertSucceeds } = require('@firebase/rules-unit-testing');
const { readFileSync } = require('fs');

const PROJECT_ID = 'stellar-7ce04';

async function runTests() {
  console.log('C1 FIRESTORE RULES — LIVE EMULATOR TEST');
  console.log('');

  try {
    console.log('⏳ Connecting to emulator on port 8091...');
    const testEnv = await initializeTestEnvironment({
      projectId: PROJECT_ID,
      firestore: {
        rules: readFileSync('back/firestore.rules', 'utf8'),
        host: 'localhost',
        port: 8091,
      },
    });
    console.log('✅ Connected to Firestore emulator');
    console.log('');

    // Test 1: Attack - CREATE with collaboratorAddress
    console.log('TEST 1: CREATE invoice WITH collaboratorAddress (ATTACK)');
    const attackerDb = testEnv.authenticatedContext('attacker-uid').firestore();

    try {
      await assertFails(
        attackerDb.collection('invoices').doc('attack-001').set({
          clientId: 'victim',
          totalAmount: 1000,
          status: 'pending',
          collaboratorAddress: 'GDATTACKER',
        })
      );
      console.log('  ✅ BLOCKED: Firestore rejected the attack');
    } catch (err) {
      console.log('  ❌ FAILED: Attack was not blocked');
      throw err;
    }
    console.log('');

    // Test 2: Attack - UPDATE with collaboratorAddress
    console.log('TEST 2: UPDATE invoice ADD collaboratorAddress (ATTACK)');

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
      console.log('  ✅ BLOCKED: Firestore rejected the attack');
    } catch (err) {
      console.log('  ❌ FAILED: Attack was not blocked');
      throw err;
    }
    console.log('');

    // Test 3: Legitimate - CREATE without prohibited fields
    console.log('TEST 3: CREATE invoice WITHOUT collaboratorAddress (LEGIT)');
    const clientDb = testEnv.authenticatedContext('legit-user').firestore();

    try {
      await assertSucceeds(
        clientDb.collection('invoices').doc('legit-001').set({
          clientId: 'legit-user',
          totalAmount: 1000,
          status: 'pending',
        })
      );
      console.log('  ✅ ALLOWED: Legitimate invoice created');
    } catch (err) {
      console.log('  ❌ FAILED: Legitimate invoice was blocked');
      throw err;
    }
    console.log('');

    console.log('═══════════════════════════════════════════════════════════════');
    console.log('✅ ALL 3 TESTS PASSED');
    console.log('✅ C1 VULNERABILITY IS BLOCKED IN PRACTICE BY FIRESTORE RULES');
    console.log('═══════════════════════════════════════════════════════════════');

    await testEnv.cleanup();
    process.exit(0);

  } catch (err) {
    console.error('❌ Error:', err.message);
    process.exit(1);
  }
}

runTests().catch(err => {
  console.error('Fatal error:', err);
  process.exit(1);
});
