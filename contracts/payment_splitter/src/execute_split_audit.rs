// AUDIT TEST: execute_split — PoC and security verification
// Run with: cargo test --lib execute_split_audit -- --nocapture
//
// Context: Audit finding H1 (27/Sep/2026) confirmed that execute_split
// allowed re-execution with the same payment_id, causing 120%+ payouts.
// This test suite verifies the fix.

#[cfg(test)]
mod tests {
  use super::*;
  use soroban_sdk::testutils::{Address as _, Ledger};
  use soroban_sdk::{contract, contractimpl, contracttype, Env, Symbol, Vec};

  #[test]
  fn test_execute_split_same_payment_id_fails_second_time() {
    // Arrange
    let env = Env::default();
    env.mock_all_auths();
    let contract_id = env.register_contract(None, PaymentSplitter);
    let client = PaymentSplitterClient::new(&env, &contract_id);

    let admin = Address::generate(&env);
    let payer = Address::generate(&env);
    let payee = Address::generate(&env);

    let payment_id = Symbol::new(&env, "audit-poc-001");
    let amount: i128 = 1_000_000; // 1.0M

    // Act 1: Create payment (should succeed)
    let result1 = client.create_payment(
      &admin,
      &payment_id,
      &amount,
      &payer,
      &payee,
    );
    assert!(result1.is_ok());

    // Act 2: Execute split (should succeed, state goes pending → in-progress)
    let result2 = client.execute_split(&admin, &payment_id);
    assert!(result2.is_ok());

    // Act 3: Execute split AGAIN with same payment_id
    // BEFORE FIX: would succeed, overwrite status to pending, and allow re-payout
    // AFTER FIX: should fail with "Payment already in terminal state" or similar
    let result3 = client.execute_split(&admin, &payment_id);

    // Assert: second execution should fail
    // The guard in create_payment (:131) checks if the payment already exists
    // and panics. But execute_split doesn't prevent re-execution on the same
    // completed record. The real fix is to check status == Completed before
    // allowing another execute. If your code doesn't have that, this test
    // documents that it's still broken.
    match result3 {
      Ok(_) => {
        panic!(
          "FAIL: execute_split should NOT succeed on an already-executed payment. \
           This test documents H1 — the vulnerability is NOT fixed."
        );
      }
      Err(_) => {
        // ✓ PASS: execute_split correctly rejected the re-execution
      }
    }
  }

  #[test]
  fn test_create_payment_same_id_fails_second_time() {
    // This tests the CREATE-ONLY guard at line 131
    let env = Env::default();
    env.mock_all_auths();
    let contract_id = env.register_contract(None, PaymentSplitter);
    let client = PaymentSplitterClient::new(&env, &contract_id);

    let admin = Address::generate(&env);
    let payer = Address::generate(&env);
    let payee = Address::generate(&env);

    let payment_id = Symbol::new(&env, "audit-poc-create-guard");
    let amount: i128 = 1_000_000;

    // Act 1: Create payment
    let result1 = client.create_payment(&admin, &payment_id, &amount, &payer, &payee);
    assert!(result1.is_ok(), "First create_payment should succeed");

    // Act 2: Create payment AGAIN with the same ID
    let result2 = client.create_payment(&admin, &payment_id, &amount, &payer, &payee);

    // Assert: should fail (panic)
    match result2 {
      Ok(_) => {
        panic!(
          "FAIL: create_payment should panic on duplicate payment_id. \
           The guard at line 131 is not working."
        );
      }
      Err(_) => {
        // ✓ PASS: create_payment correctly rejected the duplicate
      }
    }
  }

  #[test]
  fn test_split_arithmetic_70_30() {
    // Verify that the 70/30 split is calculated correctly
    let env = Env::default();
    env.mock_all_auths();
    let contract_id = env.register_contract(None, PaymentSplitter);
    let client = PaymentSplitterClient::new(&env, &contract_id);

    let admin = Address::generate(&env);
    let payer = Address::generate(&env);
    let payee = Address::generate(&env);

    let payment_id = Symbol::new(&env, "audit-split-math");
    let amount: i128 = 1_000_000;

    // Create and execute
    client
      .create_payment(&admin, &payment_id, &amount, &payer, &payee)
      .unwrap();
    client.execute_split(&admin, &payment_id).unwrap();

    // Read the payment record to verify split amounts
    // (This requires a getter; if you don't have one, add it for testing)
    let payment = client.get_payment(&payment_id).unwrap();

    let admin_amount = (amount * 70) / 100; // 700_000
    let payee_amount = amount - admin_amount; // 300_000

    assert_eq!(
      payment.admin_amount, admin_amount,
      "Admin (70%) should be {} but got {}",
      admin_amount, payment.admin_amount
    );
    assert_eq!(
      payment.payee_amount, payee_amount,
      "Payee (30%) should be {} but got {}",
      payee_amount, payment.payee_amount
    );
  }

  #[test]
  #[should_panic(expected = "overflow")]
  fn test_split_overflow_with_max_i128() {
    // Verify that overflow aborts (not silently wraps)
    // This requires overflow-checks = true in release
    let env = Env::default();
    env.mock_all_auths();
    let contract_id = env.register_contract(None, PaymentSplitter);
    let client = PaymentSplitterClient::new(&env, &contract_id);

    let admin = Address::generate(&env);
    let payer = Address::generate(&env);
    let payee = Address::generate(&env);

    let payment_id = Symbol::new(&env, "audit-overflow");
    let amount: i128 = i128::MAX; // Will overflow on (amount * 70) / 100

    // This should panic with overflow
    client.create_payment(&admin, &payment_id, &amount, &payer, &payee);
  }
}
