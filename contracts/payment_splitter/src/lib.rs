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

#[contractevent(topics = ["payment", "cancelled"], data_format = "vec")]
pub struct PaymentCancelled {
    pub id: String,
    pub refund_amount: i128,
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

// Escrows total_amount from admin into the contract and records the payment as pending.
fn create_record(
    env: &Env,
    admin: &Address,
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

    // Escrow: lock funds inside the contract until execute_split or cancel_payment.
    let token_client = token::Client::new(env, &token_contract);
    token_client.transfer(admin, &env.current_contract_address(), &total_amount);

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

// Distributes escrowed funds from the contract to the payment recipients.
fn split_record(env: &Env, id: String) -> (i128, i128) {
    let key = DataKey::Payment(id.clone());
    let storage = env.storage().persistent();
    let mut payment: Payment = storage.get(&key).expect("Payment not found");
    let completed = String::from_str(env, "completed");
    assert!(payment.status != completed, "Payment already executed");

    let cancelled = String::from_str(env, "cancelled");
    assert!(payment.status != cancelled, "Payment was cancelled");

    payment.status = completed;
    storage.set(&key, &payment);
    extend_ttl(env, &key, COMPLETED_TTL_EXTEND);

    let contract_addr = env.current_contract_address();
    let token_client = token::Client::new(env, &payment.token_contract);
    token_client.transfer(&contract_addr, &payment.admin_address, &payment.admin_amount);
    token_client.transfer(
        &contract_addr,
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

    /// Escrow total_amount from admin into the contract and record the payment.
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
            &admin,
            &id,
            total_amount,
            token_contract,
            admin_address,
            collaborator_address,
        );
        id
    }

    /// Distribute escrowed funds from the contract to the payment recipients.
    pub fn execute_split(env: Env, admin: Address, id: String) -> (i128, i128) {
        require_admin(&env, &admin);
        split_record(&env, id)
    }

    /// Cancel a pending payment and refund the escrowed amount to admin.
    pub fn cancel_payment(env: Env, admin: Address, id: String) {
        require_admin(&env, &admin);
        let key = DataKey::Payment(id.clone());
        let storage = env.storage().persistent();
        let mut payment: Payment = storage.get(&key).expect("Payment not found");

        let completed = String::from_str(&env, "completed");
        assert!(payment.status != completed, "Payment already executed");
        let cancelled = String::from_str(&env, "cancelled");
        assert!(payment.status != cancelled, "Payment already cancelled");

        payment.status = cancelled;
        storage.set(&key, &payment);
        extend_ttl(&env, &key, COMPLETED_TTL_EXTEND);

        let token_client = token::Client::new(&env, &payment.token_contract);
        token_client.transfer(
            &env.current_contract_address(),
            &admin,
            &payment.total_amount,
        );
        PaymentCancelled {
            id,
            refund_amount: payment.total_amount,
        }
        .publish(&env);
    }

    /// Escrow and distribute a payment atomically in one invocation.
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
            &admin,
            &id,
            total_amount,
            token_contract,
            admin_address,
            collaborator_address,
        );
        split_record(&env, id)
    }

    pub fn get_payment(env: Env, id: String) -> Option<Payment> {
        env.storage().persistent().get(&DataKey::Payment(id))
    }

    pub fn get_status(env: Env, id: String) -> Option<String> {
        Self::get_payment(env, id).map(|payment| payment.status)
    }

    /// Refresh one payment's TTL and the splitter instance TTL.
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

    struct Setup<'a> {
        env: Env,
        admin: Address,
        recipient: Address,
        collaborator: Address,
        client: PaymentSplitterClient<'a>,
        token: Address,
        token_admin: token::StellarAssetClient<'a>,
        balance: token::Client<'a>,
    }

    fn setup() -> Setup<'static> {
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
        Setup {
            env,
            admin,
            recipient,
            collaborator,
            client,
            token,
            token_admin,
            balance,
        }
    }

    #[test]
    fn atomic_split_persists_only_after_both_transfers() {
        let s = setup();
        let id = String::from_str(&s.env, "pay-atomic");

        // Not enough funds — full escrow deposit of 100 should fail
        s.token_admin.mint(&s.admin, &70);
        assert!(s
            .client
            .try_create_and_execute_split(
                &s.admin, &id, &100, &s.token, &s.recipient, &s.collaborator
            )
            .is_err());
        assert!(!s.client.payment_exists(&id));
        assert_eq!(s.balance.balance(&s.recipient), 0);

        // Now fund fully and verify split
        s.token_admin.mint(&s.admin, &30);
        assert_eq!(
            s.client
                .create_and_execute_split(&s.admin, &id, &100, &s.token, &s.recipient, &s.collaborator),
            (70, 30)
        );
        let all = s.env.events().all();
        let filtered = all.filter_by_contract(&s.client.address);
        let events = filtered.events();
        assert_eq!(events.len(), 2); // PaymentCreated + PaymentSplit
        assert_eq!(s.balance.balance(&s.recipient), 70);
        assert_eq!(s.balance.balance(&s.collaborator), 30);
        assert!(s.client.try_execute_split(&s.admin, &id).is_err());
    }

    #[test]
    fn funds_held_in_contract_between_create_and_execute() {
        let s = setup();
        let id = String::from_str(&s.env, "pay-escrow");
        s.token_admin.mint(&s.admin, &1000);

        s.client
            .create_payment(&s.admin, &id, &1000, &s.token, &s.recipient, &s.collaborator);

        // Contract holds the escrowed funds
        assert_eq!(s.balance.balance(&s.client.address), 1000);
        assert_eq!(s.balance.balance(&s.admin), 0);
        assert_eq!(s.balance.balance(&s.recipient), 0);

        s.client.execute_split(&s.admin, &id);

        assert_eq!(s.balance.balance(&s.client.address), 0);
        assert_eq!(s.balance.balance(&s.recipient), 700);
        assert_eq!(s.balance.balance(&s.collaborator), 300);
    }

    #[test]
    fn cancel_refunds_full_amount_to_admin() {
        let s = setup();
        let id = String::from_str(&s.env, "pay-cancel");
        s.token_admin.mint(&s.admin, &500);

        s.client
            .create_payment(&s.admin, &id, &500, &s.token, &s.recipient, &s.collaborator);

        assert_eq!(s.balance.balance(&s.client.address), 500);
        assert_eq!(s.balance.balance(&s.admin), 0);

        s.client.cancel_payment(&s.admin, &id);

        assert_eq!(s.balance.balance(&s.client.address), 0);
        assert_eq!(s.balance.balance(&s.admin), 500);
        assert_eq!(
            s.client
                .get_status(&id)
                .unwrap(),
            String::from_str(&s.env, "cancelled")
        );

        // Cannot execute a cancelled payment
        assert!(s.client.try_execute_split(&s.admin, &id).is_err());
    }

    #[test]
    fn cannot_cancel_completed_payment() {
        let s = setup();
        let id = String::from_str(&s.env, "pay-done");
        s.token_admin.mint(&s.admin, &100);

        s.client
            .create_and_execute_split(&s.admin, &id, &100, &s.token, &s.recipient, &s.collaborator);

        assert!(s.client.try_cancel_payment(&s.admin, &id).is_err());
    }

    #[test]
    fn test_create_payment() {
        let s = setup();
        s.token_admin.mint(&s.admin, &1000000000);
        let id = String::from_str(&s.env, "pay-001");

        // Non-admin cannot create a payment
        assert!(s
            .client
            .try_create_payment(
                &s.collaborator,
                &id,
                &1000000000,
                &s.token,
                &s.recipient,
                &s.collaborator
            )
            .is_err());

        s.client.create_payment(
            &s.admin,
            &id,
            &1000000000,
            &s.token,
            &s.recipient,
            &s.collaborator,
        );

        let payment = s
            .client
            .get_payment(&String::from_str(&s.env, "pay-001"))
            .unwrap();

        assert_eq!(payment.total_amount, 1000000000);
        assert_eq!(payment.admin_amount, 700000000);
        assert_eq!(payment.collaborator_amount, 300000000);
        assert_eq!(payment.status, String::from_str(&s.env, "pending"));
    }

    #[test]
    fn test_70_30_split_precision() {
        let s = setup();
        s.token_admin.mint(&s.admin, &1234567891);
        let id = String::from_str(&s.env, "pay-003");

        s.client.create_payment(
            &s.admin,
            &id,
            &1234567891,
            &s.token,
            &s.recipient,
            &s.collaborator,
        );

        let payment = s.client.get_payment(&id).unwrap();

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
        let s = setup();
        s.token_admin.mint(&s.admin, &1000000000);
        let id = String::from_str(&s.env, "pay-004");

        s.client.create_payment(
            &s.admin,
            &id,
            &1000000000,
            &s.token,
            &s.recipient,
            &s.collaborator,
        );

        s.client.extend_payment_ttl(&s.admin, &id);
        assert!(s.client.payment_exists(&id));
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
    // H1 FINDING: execute_split was re-executable without limit (PoC: 4 calls = 120% payout).
    // FIX APPLIED: Guard at create_record rejects duplicate payment_id.
    // This test verifies the fix is present and functional.

    #[test]
    #[should_panic(expected = "Payment id already exists")]
    fn test_audit_h1_create_only_guard() {
        let s = setup();
        let payment_id = String::from_str(&s.env, "audit-h1-duplicate");
        s.token_admin.mint(&s.admin, &2000000);

        // First create: should succeed and escrow 1_000_000
        s.client.create_payment(
            &s.admin,
            &payment_id,
            &1000000,
            &s.token,
            &s.recipient,
            &s.collaborator,
        );

        // Second create with same ID: must panic (create-only guard)
        s.client.create_payment(
            &s.admin,
            &payment_id,
            &1000000,
            &s.token,
            &s.recipient,
            &s.collaborator,
        );
    }
}
