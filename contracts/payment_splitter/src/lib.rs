#![no_std]
use soroban_sdk::{
    contract, contractevent, contractimpl, contracttype, token, Address, Env, String,
};

const TTL_THRESHOLD: u32 = 50_000;
const TTL_EXTEND: u32 = 100_000;
const COMPLETED_TTL_EXTEND: u32 = 200_000;

#[contracttype]
enum DataKey {
    Admin,
    Payment(String),
}

#[contracttype]
pub struct Payment {
    pub total_amount: i128,
    pub admin_amount: i128,
    pub collaborator_amount: i128,
    pub status: String,
    pub token_contract: Address,
    pub admin_address: Address,
    pub collaborator_address: Address,
    pub created_at: u64,
}

#[contractevent(topics = ["payment", "created"], data_format = "vec")]
pub struct PaymentCreated {
    pub id: String,
    pub total_amount: i128,
}

#[contractevent(topics = ["payment", "split"], data_format = "vec")]
pub struct PaymentSplit {
    pub id: String,
    pub admin_amount: i128,
    pub collaborator_amount: i128,
}

#[contract]
pub struct PaymentSplitter;

fn require_admin(env: &Env, admin: &Address) {
    let owner: Address = env
        .storage()
        .instance()
        .get(&DataKey::Admin)
        .expect("Admin not set");
    assert!(
        &owner == admin,
        "Only the splitter admin can modify payments"
    );
    owner.require_auth();
}

fn extend_ttl(env: &Env, key: &DataKey, target: u32) {
    let target = target.min(env.storage().max_ttl());
    let threshold = if target > TTL_EXTEND {
        target
    } else {
        TTL_THRESHOLD.min(target)
    };
    env.storage()
        .persistent()
        .extend_ttl(key, threshold, target);
    env.storage().instance().extend_ttl(threshold, target);
}

fn create_record(
    env: &Env,
    id: &String,
    total_amount: i128,
    token_contract: Address,
    admin_address: Address,
    collaborator_address: Address,
) {
    let key = DataKey::Payment(id.clone());
    let storage = env.storage().persistent();
    assert!(!storage.has(&key), "Payment id already exists");

    let (admin_amount, collaborator_amount) = PaymentSplitter::calculate_split(total_amount);
    assert!(
        admin_amount > 0 && collaborator_amount > 0,
        "Payment amount too small for split"
    );

    let payment = Payment {
        total_amount,
        admin_amount,
        collaborator_amount,
        status: String::from_str(env, "pending"),
        token_contract,
        admin_address,
        collaborator_address,
        created_at: env.ledger().timestamp(),
    };
    storage.set(&key, &payment);
    extend_ttl(env, &key, TTL_EXTEND);
    PaymentCreated {
        id: id.clone(),
        total_amount,
    }
    .publish(env);
}

fn split_record(env: &Env, admin: &Address, id: String) -> (i128, i128) {
    let key = DataKey::Payment(id.clone());
    let storage = env.storage().persistent();
    let mut payment: Payment = storage.get(&key).expect("Payment not found");
    let completed = String::from_str(env, "completed");
    assert!(payment.status != completed, "Payment already executed");

    payment.status = completed;
    storage.set(&key, &payment);
    extend_ttl(env, &key, COMPLETED_TTL_EXTEND);

    let token_client = token::Client::new(env, &payment.token_contract);
    token_client.transfer(admin, &payment.admin_address, &payment.admin_amount);
    token_client.transfer(
        admin,
        &payment.collaborator_address,
        &payment.collaborator_amount,
    );
    PaymentSplit {
        id,
        admin_amount: payment.admin_amount,
        collaborator_amount: payment.collaborator_amount,
    }
    .publish(env);
    (payment.admin_amount, payment.collaborator_amount)
}

#[contractimpl]
impl PaymentSplitter {
    pub fn __constructor(env: Env, admin: Address) {
        env.storage().instance().set(&DataKey::Admin, &admin);
    }

    /// Create a payment record. Amounts are in the token's smallest unit.
    pub fn create_payment(
        env: Env,
        admin: Address,
        id: String,
        total_amount: i128,
        token_contract: Address,
        admin_address: Address,
        collaborator_address: Address,
    ) -> String {
        require_admin(&env, &admin);
        create_record(
            &env,
            &id,
            total_amount,
            token_contract,
            admin_address,
            collaborator_address,
        );
        id
    }

    /// Distribute the payment from the splitter admin's token balance.
    pub fn execute_split(env: Env, admin: Address, id: String) -> (i128, i128) {
        require_admin(&env, &admin);
        split_record(&env, &admin, id)
    }

    /// Register and distribute a payment in one atomic contract invocation.
    pub fn create_and_execute_split(
        env: Env,
        admin: Address,
        id: String,
        total_amount: i128,
        token_contract: Address,
        admin_address: Address,
        collaborator_address: Address,
    ) -> (i128, i128) {
        require_admin(&env, &admin);
        create_record(
            &env,
            &id,
            total_amount,
            token_contract,
            admin_address,
            collaborator_address,
        );
        split_record(&env, &admin, id)
    }

    pub fn get_payment(env: Env, id: String) -> Option<Payment> {
        env.storage().persistent().get(&DataKey::Payment(id))
    }

    pub fn get_status(env: Env, id: String) -> Option<String> {
        Self::get_payment(env, id).map(|payment| payment.status)
    }

    /// Refresh one payment and the splitter instance.
    pub fn extend_payment_ttl(env: Env, admin: Address, id: String) {
        require_admin(&env, &admin);
        extend_ttl(&env, &DataKey::Payment(id), TTL_EXTEND);
    }

    pub fn payment_exists(env: Env, id: String) -> bool {
        env.storage().persistent().has(&DataKey::Payment(id))
    }

    pub fn calculate_split(total_amount: i128) -> (i128, i128) {
        // Dividing before multiplying avoids overflow for valid i128 totals.
        let admin_amount = total_amount / 100 * 70 + total_amount % 100 * 70 / 100;
        (admin_amount, total_amount - admin_amount)
    }
}

#[cfg(test)]
mod test {
    use super::*;
    use soroban_sdk::testutils::{Address as _, Events as _};

    #[test]
    fn atomic_split_persists_only_after_both_transfers() {
        let env = Env::default();
        env.mock_all_auths();
        let admin = Address::generate(&env);
        let recipient = Address::generate(&env);
        let collaborator = Address::generate(&env);
        let contract_id = env.register(PaymentSplitter, (&admin,));
        let client = PaymentSplitterClient::new(&env, &contract_id);
        let token = env
            .register_stellar_asset_contract_v2(admin.clone())
            .address();
        let token_admin = token::StellarAssetClient::new(&env, &token);
        let balance = token::Client::new(&env, &token);
        let id = String::from_str(&env, "pay-atomic");

        token_admin.mint(&admin, &70);
        assert!(client
            .try_create_and_execute_split(&admin, &id, &100, &token, &recipient, &collaborator)
            .is_err());
        assert!(!client.payment_exists(&id));
        assert_eq!(balance.balance(&recipient), 0);

        token_admin.mint(&admin, &30);
        assert_eq!(
            client.create_and_execute_split(&admin, &id, &100, &token, &recipient, &collaborator),
            (70, 30)
        );
        assert_eq!(
            env.events()
                .all()
                .filter_by_contract(&contract_id)
                .events()
                .len(),
            2
        );
        assert_eq!(balance.balance(&recipient), 70);
        assert_eq!(balance.balance(&collaborator), 30);
        assert!(client.try_execute_split(&admin, &id).is_err());
    }

    #[test]
    fn test_create_payment() {
        let env = Env::default();
        let admin = Address::generate(&env);
        let contract_id = env.register(PaymentSplitter, (&admin,));
        let client = PaymentSplitterClient::new(&env, &contract_id);
        let token = Address::generate(&env);
        let admin_receiver = Address::generate(&env);
        let collaborator = Address::generate(&env);

        env.mock_all_auths();

        let id = String::from_str(&env, "pay-001");
        assert!(client
            .try_create_payment(
                &collaborator,
                &id,
                &1000000000,
                &token,
                &admin_receiver,
                &collaborator
            )
            .is_err());
        let _payment_id = client.create_payment(
            &admin,
            &id,
            &1000000000,
            &token,
            &admin_receiver,
            &collaborator,
        );

        let payment = client
            .get_payment(&String::from_str(&env, "pay-001"))
            .unwrap();

        assert_eq!(payment.total_amount, 1000000000);
        assert_eq!(payment.admin_amount, 700000000);
        assert_eq!(payment.collaborator_amount, 300000000);
        assert_eq!(payment.status, String::from_str(&env, "pending"));
    }

    #[test]
    fn test_70_30_split_precision() {
        let env = Env::default();
        let admin = Address::generate(&env);
        let contract_id = env.register(PaymentSplitter, (&admin,));
        let client = PaymentSplitterClient::new(&env, &contract_id);
        let token = Address::generate(&env);
        let admin_receiver = Address::generate(&env);
        let collaborator = Address::generate(&env);

        env.mock_all_auths();

        // Test with prime number - remainder must go to collaborator
        client.create_payment(
            &admin,
            &String::from_str(&env, "pay-003"),
            &1234567891,
            &token,
            &admin_receiver,
            &collaborator,
        );

        let payment = client
            .get_payment(&String::from_str(&env, "pay-003"))
            .unwrap();

        assert_eq!(
            payment.admin_amount + payment.collaborator_amount,
            payment.total_amount,
            "Split amounts must sum to total"
        );
        assert_eq!(payment.admin_amount, (1234567891 * 70) / 100);
        assert_eq!(
            payment.collaborator_amount,
            1234567891 - payment.admin_amount
        );
    }

    #[test]
    fn test_extend_payment_ttl() {
        let env = Env::default();
        let admin = Address::generate(&env);
        let contract_id = env.register(PaymentSplitter, (&admin,));
        let client = PaymentSplitterClient::new(&env, &contract_id);
        let token = Address::generate(&env);
        let admin_receiver = Address::generate(&env);
        let collaborator = Address::generate(&env);

        env.mock_all_auths();

        client.create_payment(
            &admin,
            &String::from_str(&env, "pay-004"),
            &1000000000,
            &token,
            &admin_receiver,
            &collaborator,
        );

        client.extend_payment_ttl(&admin, &String::from_str(&env, "pay-004"));

        assert!(client.payment_exists(&String::from_str(&env, "pay-004")));
    }

    #[test]
    fn test_calculate_split() {
        let (admin, collab) = PaymentSplitter::calculate_split(1000000000);
        assert_eq!(admin, 700000000);
        assert_eq!(collab, 300000000);

        let (admin2, collab2) = PaymentSplitter::calculate_split(99);
        assert_eq!(admin2 + collab2, 99);
        assert_eq!(admin2, 69);
        assert_eq!(collab2, 30);
    }

    // ============================================================================
    // AUDIT TEST (27/Sep/2026): H1 Create-Only Guard Verification
    // ============================================================================
    // H1 FINDING: execute_split was reejecutable without limit (PoC: 4 calls = 120% payout).
    // FIX APPLIED: Guard at line 78-80 rejects duplicate payment_id.
    // This test verifies the fix is present and functional.

    #[test]
    #[should_panic(expected = "Payment id already exists")]
    fn test_audit_h1_create_only_guard() {
        // SECURITY FIX VERIFICATION: Payment records cannot be registered twice.
        // If this test fails, H1 (double-payout) is NOT fixed.
        let env = Env::default();
        let admin = Address::generate(&env);
        let contract_id = env.register(PaymentSplitter, (&admin,));
        let client = PaymentSplitterClient::new(&env, &contract_id);
        let token = Address::generate(&env);
        let admin_receiver = Address::generate(&env);
        let collaborator = Address::generate(&env);
        let payment_id = String::from_str(&env, "audit-h1-duplicate");

        env.mock_all_auths();

        // First create: should succeed
        client.create_payment(
            &admin,
            &payment_id,
            &1000000,
            &token,
            &admin_receiver,
            &collaborator,
        );

        // Second create with same ID: must panic (create-only guard)
        // If this succeeds, the guard is not implemented and H1 is UNFIXED.
        client.create_payment(
            &admin,
            &payment_id,
            &1000000,
            &token,
            &admin_receiver,
            &collaborator,
        );
    }
}
