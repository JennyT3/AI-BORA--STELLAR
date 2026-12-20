#![no_std]
use soroban_sdk::{
    contract, contractevent, contractimpl, contracttype, token, Address, Env, String, Vec,
};

const TTL_THRESHOLD: u32 = 50_000;
const TTL_EXTEND: u32 = 100_000;
const COMPLETED_TTL_EXTEND: u32 = 200_000;
const DEFAULT_SPLIT_BPS: u32 = 3000;
const BPS_DENOMINATOR: u32 = 10_000;
const CONTRACT_NAME: &str = "payment_splitter";
const CONTRACT_VERSION: &str = "1.0.0";

#[contracttype]
enum DataKey {
    Admin,
    DefaultSplitBps,
    Payment(String),
    PaymentHistory(Address),
    PendingTotal,
}

#[contracttype]
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum PaymentStatus {
    Pending,
    Completed,
    Cancelled,
}

impl PaymentStatus {
    fn as_string(self, env: &Env) -> String {
        match self {
            Self::Pending => String::from_str(env, "pending"),
            Self::Completed => String::from_str(env, "completed"),
            Self::Cancelled => String::from_str(env, "cancelled"),
        }
    }
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct ContractMetadata {
    pub name: String,
    pub version: String,
}

#[contracttype]
pub struct Payment {
    pub total_amount: i128,
    pub admin_amount: i128,
    pub collaborator_amount: i128,
    pub split_bps: u32,
    pub status: PaymentStatus,
    pub token_contract: Address,
    pub admin_address: Address,
    pub collaborator_address: Address,
    pub payer_address: Address,
    pub created_at: u64,
}

#[contracttype]
pub struct PaymentRecord {
    pub id: String,
    pub total_amount: i128,
    pub admin_amount: i128,
    pub collaborator_amount: i128,
    pub split_bps: u32,
    pub status: PaymentStatus,
    pub token_contract: Address,
    pub admin_address: Address,
    pub collaborator_address: Address,
    pub payer_address: Address,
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

#[contractevent(topics = ["split", "default"], data_format = "vec")]
pub struct DefaultSplitUpdated {
    pub split_bps: u32,
}

#[contractevent(topics = ["split", "ratio"], data_format = "vec")]
pub struct SplitRatioUpdated {
    pub company_bps: u32,
    pub collaborator_bps: u32,
}

#[contract]
pub struct PaymentSplitter;

fn validate_split_bps(bps: u32) {
    assert!(
        bps > 0 && bps < BPS_DENOMINATOR,
        "Split bps must be between 1 and 9999"
    );
}

fn load_default_split_bps(env: &Env) -> u32 {
    env.storage()
        .instance()
        .get(&DataKey::DefaultSplitBps)
        .unwrap_or(DEFAULT_SPLIT_BPS)
}

fn load_pending_total(env: &Env) -> i128 {
    env.storage()
        .instance()
        .get(&DataKey::PendingTotal)
        .unwrap_or(0)
}

fn add_pending_total(env: &Env, amount: i128) {
    let total: i128 = load_pending_total(env)
        .checked_add(amount)
        .expect("Pending total overflow");
    env.storage().instance().set(&DataKey::PendingTotal, &total);
}

fn subtract_pending_total(env: &Env, amount: i128) {
    let total = load_pending_total(env);
    assert!(total >= amount, "Pending total underflow");
    env.storage()
        .instance()
        .set(&DataKey::PendingTotal, &(total - amount));
}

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

fn validate_new_payment(env: &Env, id: &String) {
    let key = DataKey::Payment(id.clone());
    assert!(
        !env.storage().persistent().has(&key),
        "Payment id already exists"
    );
}

fn validate_payment_amounts(total_amount: i128, split_bps: u32) -> (i128, i128) {
    validate_split_bps(split_bps);
    let (admin_amount, collaborator_amount) =
        PaymentSplitter::calculate_split(total_amount, split_bps);
    assert!(
        total_amount > 0 && admin_amount > 0 && collaborator_amount > 0,
        "Payment amount too small for split"
    );
    (admin_amount, collaborator_amount)
}

fn write_record(
    env: &Env,
    admin: &Address,
    id: &String,
    total_amount: i128,
    token_contract: Address,
    admin_address: Address,
    collaborator_address: Address,
    split_bps: u32,
    payer_address: Address,
    amounts: (i128, i128),
) {
    let (admin_amount, collaborator_amount) = amounts;
    let key = DataKey::Payment(id.clone());
    let payment = Payment {
        total_amount,
        admin_amount,
        collaborator_amount,
        split_bps,
        status: PaymentStatus::Pending,
        token_contract,
        admin_address,
        collaborator_address,
        payer_address,
        created_at: env.ledger().timestamp(),
    };
    env.storage().persistent().set(&key, &payment);
    extend_ttl(env, &key, TTL_EXTEND);

    let history_key = DataKey::PaymentHistory(admin.clone());
    let mut ids: Vec<String> = env
        .storage()
        .persistent()
        .get(&history_key)
        .unwrap_or_else(|| Vec::new(env));
    ids.push_back(id.clone());
    env.storage().persistent().set(&history_key, &ids);
    extend_ttl(env, &history_key, TTL_EXTEND);

    add_pending_total(env, total_amount);

    PaymentCreated {
        id: id.clone(),
        total_amount,
    }
    .publish(env);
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
    split_bps: u32,
    payer_address: Address,
) {
    validate_new_payment(env, id);
    let amounts = validate_payment_amounts(total_amount, split_bps);

    // Escrow: lock funds inside the contract until execute_split or cancel_payment.
    let token_client = token::Client::new(env, &token_contract);
    token_client.transfer(admin, &env.current_contract_address(), &total_amount);

    write_record(
        env,
        admin,
        id,
        total_amount,
        token_contract,
        admin_address,
        collaborator_address,
        split_bps,
        payer_address,
        amounts,
    );
}

// Records a payment whose funds were already transferred to this contract by the
// client. The admin attests to the off-chain Horizon-verified deposit. The
// contract checks that its token balance minus recorded pending liabilities
// covers this deposit, without requiring exact equality so multiple invoices
// can be escrowed concurrently.
fn record_received_record(
    env: &Env,
    admin: &Address,
    id: &String,
    total_amount: i128,
    token_contract: Address,
    admin_address: Address,
    collaborator_address: Address,
    split_bps: u32,
    payer_address: Address,
) {
    validate_new_payment(env, id);
    let amounts = validate_payment_amounts(total_amount, split_bps);
    let token_client = token::Client::new(env, &token_contract);
    let balance = token_client.balance(&env.current_contract_address());
    let unencumbered = balance
        .checked_sub(load_pending_total(env))
        .expect("Contract balance below recorded pending total");
    assert!(
        unencumbered >= total_amount,
        "Contract balance does not cover the received payment"
    );
    write_record(
        env,
        admin,
        id,
        total_amount,
        token_contract,
        admin_address,
        collaborator_address,
        split_bps,
        payer_address,
        amounts,
    );
}

// Distributes escrowed funds from the contract to the payment recipients.
fn split_record(env: &Env, id: String) -> (i128, i128) {
    let key = DataKey::Payment(id.clone());
    let storage = env.storage().persistent();
    let mut payment: Payment = storage.get(&key).expect("Payment not found");
    match payment.status {
        PaymentStatus::Pending => {}
        PaymentStatus::Completed => panic!("Payment already executed"),
        PaymentStatus::Cancelled => panic!("Payment was cancelled"),
    }

    payment.status = PaymentStatus::Completed;
    storage.set(&key, &payment);
    extend_ttl(env, &key, COMPLETED_TTL_EXTEND);
    subtract_pending_total(env, payment.total_amount);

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
    pub fn __constructor(env: Env, admin: Address, split_bps: u32) {
        validate_split_bps(split_bps);
        env.storage().instance().set(&DataKey::Admin, &admin);
        env.storage()
            .instance()
            .set(&DataKey::DefaultSplitBps, &split_bps);
    }

    /// Escrow total_amount from admin into the contract and record the payment
    /// using the contract's current default split ratio.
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
        let split_bps = load_default_split_bps(&env);
        create_record(
            &env,
            &admin,
            &id,
            total_amount,
            token_contract,
            admin_address,
            collaborator_address,
            split_bps,
            admin.clone(),
        );
        id
    }

    /// Escrow total_amount from admin into the contract and record the payment
    /// using an explicit per-payment company split in basis points.
    pub fn create_payment_with_bps(
        env: Env,
        admin: Address,
        id: String,
        total_amount: i128,
        token_contract: Address,
        admin_address: Address,
        collaborator_address: Address,
        split_bps: u32,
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
            split_bps,
            admin.clone(),
        );
        id
    }

    /// Distribute escrowed funds from the contract to the payment recipients.
    pub fn execute_split(env: Env, admin: Address, id: String) -> (i128, i128) {
        require_admin(&env, &admin);
        split_record(&env, id)
    }

    /// Cancel a pending payment and refund the escrowed amount to its stored payer.
    /// Legacy admin-funded payments store the admin as payer; client escrow
    /// payments store the client wallet so refunds always return to the client.
    pub fn cancel_payment(env: Env, admin: Address, id: String) {
        require_admin(&env, &admin);
        let key = DataKey::Payment(id.clone());
        let storage = env.storage().persistent();
        let mut payment: Payment = storage.get(&key).expect("Payment not found");

        match payment.status {
            PaymentStatus::Pending => {}
            PaymentStatus::Completed => panic!("Payment already executed"),
            PaymentStatus::Cancelled => panic!("Payment already cancelled"),
        }

        payment.status = PaymentStatus::Cancelled;
        storage.set(&key, &payment);
        extend_ttl(&env, &key, COMPLETED_TTL_EXTEND);
        subtract_pending_total(&env, payment.total_amount);

        let token_client = token::Client::new(&env, &payment.token_contract);
        token_client.transfer(
            &env.current_contract_address(),
            &payment.payer_address,
            &payment.total_amount,
        );
        PaymentCancelled {
            id,
            refund_amount: payment.total_amount,
        }
        .publish(&env);
    }

    /// Escrow and distribute a payment atomically in one invocation using the
    /// contract's current default split ratio.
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
        let split_bps = load_default_split_bps(&env);
        create_record(
            &env,
            &admin,
            &id,
            total_amount,
            token_contract,
            admin_address,
            collaborator_address,
            split_bps,
            admin.clone(),
        );
        split_record(&env, id)
    }

    /// Escrow and distribute a payment atomically using an explicit per-payment
    /// company split in basis points.
    pub fn create_and_execute_with_bps(
        env: Env,
        admin: Address,
        id: String,
        total_amount: i128,
        token_contract: Address,
        admin_address: Address,
        collaborator_address: Address,
        split_bps: u32,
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
            split_bps,
            admin.clone(),
        );
        split_record(&env, id)
    }

    /// Record a payment whose funds have already arrived at this contract.
    /// The backend verifies the client's Horizon transaction before calling this
    /// with the admin signer. No tokens are moved here; the admin attests the
    /// deposit. The stored payer receives a full refund if the payment is cancelled.
    pub fn record_received_payment(
        env: Env,
        admin: Address,
        id: String,
        total_amount: i128,
        token_contract: Address,
        admin_address: Address,
        collaborator_address: Address,
        payer_address: Address,
    ) -> String {
        require_admin(&env, &admin);
        let split_bps = load_default_split_bps(&env);
        record_received_record(
            &env,
            &admin,
            &id,
            total_amount,
            token_contract,
            admin_address,
            collaborator_address,
            split_bps,
            payer_address,
        );
        id
    }

    /// Record a payment whose funds already arrived in the contract and
    /// distribute it atomically using the contract's current default split ratio.
    pub fn record_received_and_split(
        env: Env,
        admin: Address,
        id: String,
        total_amount: i128,
        token_contract: Address,
        admin_address: Address,
        collaborator_address: Address,
        payer_address: Address,
    ) -> (i128, i128) {
        require_admin(&env, &admin);
        let split_bps = load_default_split_bps(&env);
        record_received_record(
            &env,
            &admin,
            &id,
            total_amount,
            token_contract,
            admin_address,
            collaborator_address,
            split_bps,
            payer_address,
        );
        split_record(&env, id)
    }

    pub fn get_payment(env: Env, id: String) -> Option<Payment> {
        env.storage().persistent().get(&DataKey::Payment(id))
    }

    /// Compatibility string accessor returning the lowercase status name.
    pub fn get_status(env: Env, id: String) -> Option<String> {
        Self::get_payment(env.clone(), id).map(|payment| payment.status.as_string(&env))
    }

    /// Typed status accessor returning the constrained status enum.
    pub fn get_payment_status(env: Env, id: String) -> Option<PaymentStatus> {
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

    /// Return all payments created by `admin`, newest first.
    pub fn get_payment_history(env: Env, admin: Address) -> Vec<PaymentRecord> {
        let ids: Vec<String> = env
            .storage()
            .persistent()
            .get(&DataKey::PaymentHistory(admin))
            .unwrap_or_else(|| Vec::new(&env));
        let mut records = Vec::new(&env);
        let mut index = ids.len();
        while index > 0 {
            index -= 1;
            let id = ids.get(index).unwrap();
            if let Some(payment) = env
                .storage()
                .persistent()
                .get::<_, Payment>(&DataKey::Payment(id.clone()))
            {
                records.push_back(PaymentRecord {
                    id,
                    total_amount: payment.total_amount,
                    admin_amount: payment.admin_amount,
                    collaborator_amount: payment.collaborator_amount,
                    split_bps: payment.split_bps,
                    status: payment.status,
                    token_contract: payment.token_contract,
                    admin_address: payment.admin_address,
                    collaborator_address: payment.collaborator_address,
                    payer_address: payment.payer_address,
                    created_at: payment.created_at,
                });
            }
        }
        records
    }

    /// Update the default company/collaborator split for future payments.
    pub fn update_split_ratio(
        env: Env,
        admin: Address,
        company_bps: u32,
        collaborator_bps: u32,
    ) {
        require_admin(&env, &admin);
        assert!(
            company_bps > 0 && company_bps < BPS_DENOMINATOR,
            "Company bps must be between 1 and 9999"
        );
        assert!(
            collaborator_bps > 0 && collaborator_bps < BPS_DENOMINATOR,
            "Collaborator bps must be between 1 and 9999"
        );
        assert!(
            company_bps.checked_add(collaborator_bps) == Some(BPS_DENOMINATOR),
            "Split ratios must sum to 10000 bps"
        );
        env.storage()
            .instance()
            .set(&DataKey::DefaultSplitBps, &company_bps);
        SplitRatioUpdated {
            company_bps,
            collaborator_bps,
        }
        .publish(&env);
    }

    /// Update the default company split in basis points for future payments.
    pub fn set_default_split_bps(env: Env, admin: Address, bps: u32) {
        require_admin(&env, &admin);
        validate_split_bps(bps);
        env.storage().instance().set(&DataKey::DefaultSplitBps, &bps);
        DefaultSplitUpdated { split_bps: bps }.publish(&env);
    }

    pub fn get_default_split_bps(env: Env) -> u32 {
        load_default_split_bps(&env)
    }

    pub fn get_split_ratio(env: Env) -> (u32, u32) {
        let company_bps = load_default_split_bps(&env);
        (company_bps, BPS_DENOMINATOR - company_bps)
    }

    pub fn calculate_split(total_amount: i128, split_bps: u32) -> (i128, i128) {
        validate_split_bps(split_bps);
        // Dividing before multiplying avoids overflow for valid i128 totals.
        let bps = split_bps as i128;
        let admin_amount = total_amount / BPS_DENOMINATOR as i128 * bps
            + total_amount % BPS_DENOMINATOR as i128 * bps / BPS_DENOMINATOR as i128;
        (admin_amount, total_amount - admin_amount)
    }

    pub fn contract_version(env: Env) -> String {
        String::from_str(&env, CONTRACT_VERSION)
    }

    pub fn contract_info(env: Env) -> ContractMetadata {
        ContractMetadata {
            name: String::from_str(&env, CONTRACT_NAME),
            version: Self::contract_version(env),
        }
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
        setup_with_bps(3000)
    }

    fn setup_with_bps(split_bps: u32) -> Setup<'static> {
        let env = Env::default();
        env.mock_all_auths();
        let admin = Address::generate(&env);
        let recipient = Address::generate(&env);
        let collaborator = Address::generate(&env);
        let contract_id = env.register(PaymentSplitter, (&admin, &split_bps));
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
        s.token_admin.mint(&s.admin, &30);
        assert!(s
            .client
            .try_create_and_execute_split(
                &s.admin, &id, &100, &s.token, &s.recipient, &s.collaborator
            )
            .is_err());
        assert!(!s.client.payment_exists(&id));
        assert_eq!(s.balance.balance(&s.recipient), 0);

        // Now fund fully and verify split
        s.token_admin.mint(&s.admin, &70);
        assert_eq!(
            s.client
                .create_and_execute_split(&s.admin, &id, &100, &s.token, &s.recipient, &s.collaborator),
            (30, 70)
        );
        let all = s.env.events().all();
        let filtered = all.filter_by_contract(&s.client.address);
        let events = filtered.events();
        assert_eq!(events.len(), 2); // PaymentCreated + PaymentSplit
        assert_eq!(s.balance.balance(&s.recipient), 30);
        assert_eq!(s.balance.balance(&s.collaborator), 70);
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
        assert_eq!(s.balance.balance(&s.recipient), 300);
        assert_eq!(s.balance.balance(&s.collaborator), 700);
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
        assert_eq!(payment.admin_amount, 300000000);
        assert_eq!(payment.collaborator_amount, 700000000);
        assert_eq!(payment.status, PaymentStatus::Pending);
        assert_eq!(
            s.client.get_payment_status(&String::from_str(&s.env, "pay-001")),
            Some(PaymentStatus::Pending)
        );
    }

    #[test]
    fn test_30_70_split_precision() {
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
        assert_eq!(payment.admin_amount, (1234567891 * 30) / 100);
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
        let (admin, collab) = PaymentSplitter::calculate_split(1000000000, 7000);
        assert_eq!(admin, 700000000);
        assert_eq!(collab, 300000000);

        let (admin2, collab2) = PaymentSplitter::calculate_split(99, 7000);
        assert_eq!(admin2 + collab2, 99);
        assert_eq!(admin2, 69);
        assert_eq!(collab2, 30);

        let (admin3, collab3) = PaymentSplitter::calculate_split(1000, 2000);
        assert_eq!(admin3, 200);
        assert_eq!(collab3, 800);
    }

    #[test]
    fn get_payment_history_returns_correct_records() {
        let s = setup();
        s.token_admin.mint(&s.admin, &600);
        let id1 = String::from_str(&s.env, "hist-1");
        let id2 = String::from_str(&s.env, "hist-2");
        let id3 = String::from_str(&s.env, "hist-3");

        s.client.create_payment(
            &s.admin,
            &id1,
            &100,
            &s.token,
            &s.recipient,
            &s.collaborator,
        );
        s.client.create_payment(
            &s.admin,
            &id2,
            &200,
            &s.token,
            &s.recipient,
            &s.collaborator,
        );
        s.client.create_payment(
            &s.admin,
            &id3,
            &300,
            &s.token,
            &s.recipient,
            &s.collaborator,
        );
        s.client.execute_split(&s.admin, &id1);

        let history = s.client.get_payment_history(&s.admin);
        assert_eq!(history.len(), 3);

        // Newest payment first.
        let newest = history.get(0).unwrap();
        assert_eq!(newest.id, id3);
        assert_eq!(newest.total_amount, 300);
        assert_eq!(newest.admin_amount, 90);
        assert_eq!(newest.collaborator_amount, 210);
        assert_eq!(newest.split_bps, 3000);
        assert_eq!(newest.status, PaymentStatus::Pending);

        let middle = history.get(1).unwrap();
        assert_eq!(middle.id, id2);
        assert_eq!(middle.total_amount, 200);

        let oldest = history.get(2).unwrap();
        assert_eq!(oldest.id, id1);
        assert_eq!(oldest.status, PaymentStatus::Completed);

        let other_admin = Address::generate(&s.env);
        assert_eq!(s.client.get_payment_history(&other_admin).len(), 0);
    }

    #[test]
    fn update_split_ratio_persists_new_values() {
        let s = setup();
        s.token_admin.mint(&s.admin, &2000);
        let before_id = String::from_str(&s.env, "ratio-before");
        s.client.create_payment(
            &s.admin,
            &before_id,
            &1000,
            &s.token,
            &s.recipient,
            &s.collaborator,
        );

        s.client.update_split_ratio(&s.admin, &6000, &4000);
        assert_eq!(s.client.get_default_split_bps(), 6000);
        assert_eq!(s.client.get_split_ratio(), (6000, 4000));

        let after_id = String::from_str(&s.env, "ratio-after");
        s.client.create_payment(
            &s.admin,
            &after_id,
            &1000,
            &s.token,
            &s.recipient,
            &s.collaborator,
        );

        // Existing payments keep the ratio they were created with.
        let before = s.client.get_payment(&before_id).unwrap();
        assert_eq!(before.split_bps, 3000);
        assert_eq!(before.admin_amount, 300);
        assert_eq!(before.collaborator_amount, 700);

        let after = s.client.get_payment(&after_id).unwrap();
        assert_eq!(after.split_bps, 6000);
        assert_eq!(after.admin_amount, 600);
        assert_eq!(after.collaborator_amount, 400);
    }

    #[test]
    fn update_split_ratio_rejects_invalid_bps() {
        let s = setup();

        assert!(s
            .client
            .try_update_split_ratio(&s.admin, &7000, &2000)
            .is_err());
        assert!(s
            .client
            .try_update_split_ratio(&s.admin, &6000, &5000)
            .is_err());
        assert!(s
            .client
            .try_update_split_ratio(&s.admin, &0, &10000)
            .is_err());
        assert!(s
            .client
            .try_update_split_ratio(&s.admin, &10000, &0)
            .is_err());
        assert!(s
            .client
            .try_update_split_ratio(&s.admin, &u32::MAX, &1)
            .is_err());

        assert_eq!(s.client.get_default_split_bps(), 3000);
        assert_eq!(s.client.get_split_ratio(), (3000, 7000));
    }

    #[test]
    fn non_admin_cannot_update_split_ratio() {
        let s = setup();
        let intruder = Address::generate(&s.env);

        assert!(s
            .client
            .try_update_split_ratio(&intruder, &5000, &5000)
            .is_err());
        assert!(s
            .client
            .try_set_default_split_bps(&intruder, &5000)
            .is_err());
        assert_eq!(s.client.get_default_split_bps(), 3000);
        assert_eq!(s.client.get_split_ratio(), (3000, 7000));
    }

    #[test]
    fn set_default_split_bps_validates_and_persists() {
        let s = setup();

        assert!(s.client.try_set_default_split_bps(&s.admin, &0).is_err());
        assert!(s
            .client
            .try_set_default_split_bps(&s.admin, &10000)
            .is_err());
        assert!(s
            .client
            .try_set_default_split_bps(&s.admin, &10001)
            .is_err());
        assert_eq!(s.client.get_default_split_bps(), 3000);

        s.client.set_default_split_bps(&s.admin, &2500);
        assert_eq!(s.client.get_default_split_bps(), 2500);
        assert_eq!(s.client.get_split_ratio(), (2500, 7500));

        s.token_admin.mint(&s.admin, &1000);
        let id = String::from_str(&s.env, "default-bps-payment");
        s.client.create_payment(
            &s.admin,
            &id,
            &1000,
            &s.token,
            &s.recipient,
            &s.collaborator,
        );
        let payment = s.client.get_payment(&id).unwrap();
        assert_eq!(payment.split_bps, 2500);
        assert_eq!(payment.admin_amount, 250);
        assert_eq!(payment.collaborator_amount, 750);

        // Invalid updates do not overwrite the persisted value.
        assert!(s.client.try_set_default_split_bps(&s.admin, &0).is_err());
        assert_eq!(s.client.get_default_split_bps(), 2500);
    }

    #[test]
    fn bps_3000_matches_default() {
        // Verify 3000 BPS formula: total / 100 * 30 + total % 100 * 30 / 100
        let amounts = [
            0i128,
            1,
            99,
            100,
            101,
            999,
            1000,
            1234567891,
            1_000_000_000,
        ];
        for amount in amounts {
            let expected_admin = amount / 100 * 30 + amount % 100 * 30 / 100;
            let (new_admin, new_collab) = PaymentSplitter::calculate_split(amount, 3000);
            assert_eq!(new_admin, expected_admin);
            assert_eq!(new_collab, amount - expected_admin);
        }

        let s = setup();
        s.token_admin.mint(&s.admin, &1234567891);
        let id = String::from_str(&s.env, "default-behavior-bps-3000");
        s.client.create_payment(
            &s.admin,
            &id,
            &1234567891,
            &s.token,
            &s.recipient,
            &s.collaborator,
        );
        let payment = s.client.get_payment(&id).unwrap();
        assert_eq!(payment.split_bps, 3000);
        assert_eq!(payment.admin_amount, (1234567891 * 30) / 100);
        assert_eq!(
            payment.collaborator_amount,
            1234567891 - payment.admin_amount
        );
    }

    #[test]
    fn constructor_and_explicit_bps_control_per_payment_split() {
        let s = setup_with_bps(2000);
        assert_eq!(s.client.get_default_split_bps(), 2000);
        assert_eq!(s.client.get_split_ratio(), (2000, 8000));

        s.token_admin.mint(&s.admin, &1500);
        let default_id = String::from_str(&s.env, "constructor-bps");
        s.client.create_payment(
            &s.admin,
            &default_id,
            &1000,
            &s.token,
            &s.recipient,
            &s.collaborator,
        );
        let default_payment = s.client.get_payment(&default_id).unwrap();
        assert_eq!(default_payment.split_bps, 2000);
        assert_eq!(default_payment.admin_amount, 200);
        assert_eq!(default_payment.collaborator_amount, 800);

        let explicit_id = String::from_str(&s.env, "explicit-bps");
        s.client.create_payment_with_bps(
            &s.admin,
            &explicit_id,
            &500,
            &s.token,
            &s.recipient,
            &s.collaborator,
            &1500,
        );
        let explicit_payment = s.client.get_payment(&explicit_id).unwrap();
        assert_eq!(explicit_payment.split_bps, 1500);
        assert_eq!(explicit_payment.admin_amount, 75);
        assert_eq!(explicit_payment.collaborator_amount, 425);

        // Per-payment override does not alter the default.
        assert_eq!(s.client.get_default_split_bps(), 2000);
    }

    #[test]
    fn record_received_payment_uses_existing_contract_deposit_and_splits() {
        let s = setup();
        let payer = Address::generate(&s.env);
        let id = String::from_str(&s.env, "received-split");
        s.token_admin.mint(&payer, &1000);
        token::Client::new(&s.env, &s.token).transfer(&payer, &s.client.address, &1000);

        assert_eq!(s.balance.balance(&s.client.address), 1000);
        assert_eq!(
            s.client.record_received_and_split(
                &s.admin, &id, &1000, &s.token, &s.recipient, &s.collaborator, &payer
            ),
            (300, 700)
        );

        assert_eq!(s.balance.balance(&s.client.address), 0);
        assert_eq!(s.balance.balance(&payer), 0);
        assert_eq!(s.balance.balance(&s.recipient), 300);
        assert_eq!(s.balance.balance(&s.collaborator), 700);
        let payment = s.client.get_payment(&id).unwrap();
        assert_eq!(payment.payer_address, payer);
        assert_eq!(payment.status, PaymentStatus::Completed);
        assert!(s.client.try_cancel_payment(&s.admin, &id).is_err());
    }

    #[test]
    fn cancel_received_payment_refunds_client_payer() {
        let s = setup();
        let payer = Address::generate(&s.env);
        let id = String::from_str(&s.env, "received-cancel");
        s.token_admin.mint(&payer, &500);
        token::Client::new(&s.env, &s.token).transfer(&payer, &s.client.address, &500);

        s.client.record_received_payment(
            &s.admin, &id, &500, &s.token, &s.recipient, &s.collaborator, &payer,
        );
        assert_eq!(s.balance.balance(&s.client.address), 500);
        assert_eq!(s.balance.balance(&payer), 0);
        let payment = s.client.get_payment(&id).unwrap();
        assert_eq!(payment.payer_address, payer);
        assert_eq!(payment.status, PaymentStatus::Pending);

        s.client.cancel_payment(&s.admin, &id);

        assert_eq!(s.balance.balance(&s.client.address), 0);
        assert_eq!(s.balance.balance(&payer), 500);
        assert_eq!(s.balance.balance(&s.recipient), 0);
        assert_eq!(s.balance.balance(&s.collaborator), 0);
        assert_eq!(
            s.client.get_status(&id).unwrap(),
            String::from_str(&s.env, "cancelled")
        );
        assert!(s.client.try_execute_split(&s.admin, &id).is_err());
        assert!(s.client.try_cancel_payment(&s.admin, &id).is_err());
    }

    #[test]
    fn record_received_payment_rejects_duplicates_invalid_amounts_and_non_admin() {
        let s = setup();
        let payer = Address::generate(&s.env);
        let id = String::from_str(&s.env, "received-guards");
        s.token_admin.mint(&payer, &1000);
        token::Client::new(&s.env, &s.token).transfer(&payer, &s.client.address, &1000);

        assert!(s
            .client
            .try_record_received_payment(
                &s.collaborator, &id, &500, &s.token, &s.recipient, &s.collaborator, &payer
            )
            .is_err());
        assert!(!s.client.payment_exists(&id));

        assert!(s
            .client
            .try_record_received_payment(
                &s.admin, &id, &1, &s.token, &s.recipient, &s.collaborator, &payer
            )
            .is_err());
        assert!(!s.client.payment_exists(&id));

        s.client.record_received_payment(
            &s.admin, &id, &500, &s.token, &s.recipient, &s.collaborator, &payer,
        );
        assert!(s
            .client
            .try_record_received_payment(
                &s.admin, &id, &500, &s.token, &s.recipient, &s.collaborator, &payer
            )
            .is_err());
        assert!(s
            .client
            .try_record_received_and_split(
                &s.admin, &id, &500, &s.token, &s.recipient, &s.collaborator, &payer
            )
            .is_err());
    }

    #[test]
    fn received_payment_with_same_recipient_sends_full_amount_to_vendor() {
        let s = setup();
        let payer = Address::generate(&s.env);
        let id = String::from_str(&s.env, "received-single-recipient");
        s.token_admin.mint(&payer, &1000);
        token::Client::new(&s.env, &s.token).transfer(&payer, &s.client.address, &1000);

        assert_eq!(
            s.client.record_received_and_split(
                &s.admin, &id, &1000, &s.token, &s.recipient, &s.recipient, &payer
            ),
            (300, 700)
        );
        assert_eq!(s.balance.balance(&s.recipient), 1000);
        assert_eq!(s.balance.balance(&s.collaborator), 0);
        assert_eq!(s.balance.balance(&s.client.address), 0);
    }

    #[test]
    fn received_payment_requires_unencumbered_contract_balance() {
        let s = setup();
        let payer = Address::generate(&s.env);
        let id = String::from_str(&s.env, "received-no-balance");
        assert!(s
            .client
            .try_record_received_payment(
                &s.admin, &id, &500, &s.token, &s.recipient, &s.collaborator, &payer
            )
            .is_err());
        assert!(!s.client.payment_exists(&id));

        // Existing recorded escrow must not be consumed by another received record.
        let first = String::from_str(&s.env, "received-reserved-1");
        let second = String::from_str(&s.env, "received-reserved-2");
        s.token_admin.mint(&payer, &1000);
        token::Client::new(&s.env, &s.token).transfer(&payer, &s.client.address, &500);
        s.client.record_received_payment(
            &s.admin, &first, &500, &s.token, &s.recipient, &s.collaborator, &payer,
        );
        assert!(s
            .client
            .try_record_received_payment(
                &s.admin, &second, &500, &s.token, &s.recipient, &s.collaborator, &payer
            )
            .is_err());
        assert!(!s.client.payment_exists(&second));

        // A second real deposit can be recorded and both remain independently refundable.
        token::Client::new(&s.env, &s.token).transfer(&payer, &s.client.address, &500);
        s.client.record_received_payment(
            &s.admin, &second, &500, &s.token, &s.recipient, &s.collaborator, &payer,
        );
        s.client.cancel_payment(&s.admin, &first);
        s.client.cancel_payment(&s.admin, &second);
        assert_eq!(s.balance.balance(&payer), 1000);
        assert_eq!(s.balance.balance(&s.client.address), 0);
    }

    #[test]
    fn full_lifecycle_create_split_verify() {
        let s = setup();
        let id = String::from_str(&s.env, "lifecycle-payment");
        s.token_admin.mint(&s.admin, &1_000);

        assert_eq!(
            s.client
                .create_payment(&s.admin, &id, &1_000, &s.token, &s.recipient, &s.collaborator),
            id
        );
        assert!(s.client.payment_exists(&id));
        assert_eq!(
            s.client.get_status(&id),
            Some(String::from_str(&s.env, "pending"))
        );
        let pending = s.client.get_payment(&id).unwrap();
        assert_eq!(pending.total_amount, 1_000);
        assert_eq!(pending.admin_amount, 300);
        assert_eq!(pending.collaborator_amount, 700);
        assert_eq!(pending.split_bps, 3_000);
        assert_eq!(s.balance.balance(&s.client.address), 1_000);

        assert_eq!(s.client.execute_split(&s.admin, &id), (300, 700));
        assert_eq!(
            s.client.get_status(&id),
            Some(String::from_str(&s.env, "completed"))
        );
        assert_eq!(s.balance.balance(&s.client.address), 0);
        assert_eq!(s.balance.balance(&s.recipient), 300);
        assert_eq!(s.balance.balance(&s.collaborator), 700);

        let history = s.client.get_payment_history(&s.admin);
        assert_eq!(history.len(), 1);
        assert_eq!(history.get(0).unwrap().id, id);
        assert_eq!(history.get(0).unwrap().status, PaymentStatus::Completed);
    }

    #[test]
    fn concurrent_payments_do_not_interfere() {
        let s = setup();
        let first = String::from_str(&s.env, "concurrent-1");
        let second = String::from_str(&s.env, "concurrent-2");
        let second_collaborator = Address::generate(&s.env);
        s.token_admin.mint(&s.admin, &3_000);

        s.client
            .create_payment(&s.admin, &first, &1_000, &s.token, &s.recipient, &s.collaborator);
        s.client.create_payment(
            &s.admin,
            &second,
            &2_000,
            &s.token,
            &s.recipient,
            &second_collaborator,
        );
        assert_eq!(s.balance.balance(&s.client.address), 3_000);

        assert_eq!(s.client.execute_split(&s.admin, &first), (300, 700));
        assert_eq!(
            s.client.get_status(&first),
            Some(String::from_str(&s.env, "completed"))
        );
        assert_eq!(
            s.client.get_status(&second),
            Some(String::from_str(&s.env, "pending"))
        );
        assert_eq!(s.balance.balance(&s.collaborator), 700);
        assert_eq!(s.balance.balance(&second_collaborator), 0);
        assert_eq!(s.balance.balance(&s.recipient), 300);
        assert_eq!(s.balance.balance(&s.client.address), 2_000);

        assert_eq!(s.client.execute_split(&s.admin, &second), (600, 1_400));
        assert_eq!(s.balance.balance(&s.recipient), 900);
        assert_eq!(s.balance.balance(&s.collaborator), 700);
        assert_eq!(s.balance.balance(&second_collaborator), 1_400);
        assert_eq!(s.balance.balance(&s.client.address), 0);
        assert_eq!(s.client.get_payment_history(&s.admin).len(), 2);
    }

    #[test]
    fn split_ratio_update_affects_next_payment_only() {
        let s = setup();
        let existing = String::from_str(&s.env, "ratio-before");
        let future = String::from_str(&s.env, "ratio-after");
        s.token_admin.mint(&s.admin, &2_000);

        s.client
            .create_payment(&s.admin, &existing, &1_000, &s.token, &s.recipient, &s.collaborator);
        assert_eq!(s.client.get_default_split_bps(), 3_000);

        s.client.update_split_ratio(&s.admin, &8_000, &2_000);
        assert_eq!(s.client.get_default_split_bps(), 8_000);
        assert_eq!(s.client.get_split_ratio(), (8_000, 2_000));

        // Existing pending payment keeps the 30/70 ratio captured at creation.
        assert_eq!(s.client.execute_split(&s.admin, &existing), (300, 700));
        assert_eq!(s.balance.balance(&s.recipient), 300);
        assert_eq!(s.balance.balance(&s.collaborator), 700);

        s.client
            .create_payment(&s.admin, &future, &1_000, &s.token, &s.recipient, &s.collaborator);
        assert_eq!(s.client.get_payment(&future).unwrap().split_bps, 8_000);
        assert_eq!(s.client.execute_split(&s.admin, &future), (800, 200));
        assert_eq!(s.balance.balance(&s.recipient), 1_100);
        assert_eq!(s.balance.balance(&s.collaborator), 900);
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

    #[test]
    fn invalid_transitions_are_rejected_and_state_is_unchanged() {
        let s = setup();
        s.token_admin.mint(&s.admin, &3000);

        // Completed payment: execute and cancel are both invalid.
        let completed_id = String::from_str(&s.env, "invalid-from-completed");
        s.client.create_and_execute_split(
            &s.admin,
            &completed_id,
            &1000,
            &s.token,
            &s.recipient,
            &s.collaborator,
        );
        assert!(s.client.try_execute_split(&s.admin, &completed_id).is_err());
        assert!(s.client.try_cancel_payment(&s.admin, &completed_id).is_err());
        let completed = s.client.get_payment(&completed_id).unwrap();
        assert_eq!(completed.status, PaymentStatus::Completed);
        assert_eq!(
            s.client.get_payment_status(&completed_id),
            Some(PaymentStatus::Completed)
        );
        assert_eq!(s.balance.balance(&s.collaborator), 700);
        assert_eq!(s.balance.balance(&s.recipient), 300);

        // Cancelled payment: execute and cancel are both invalid.
        let cancelled_id = String::from_str(&s.env, "invalid-from-cancelled");
        s.client.create_payment(
            &s.admin,
            &cancelled_id,
            &1000,
            &s.token,
            &s.recipient,
            &s.collaborator,
        );
        s.client.cancel_payment(&s.admin, &cancelled_id);
        assert!(s.client.try_execute_split(&s.admin, &cancelled_id).is_err());
        assert!(s.client.try_cancel_payment(&s.admin, &cancelled_id).is_err());
        let cancelled = s.client.get_payment(&cancelled_id).unwrap();
        assert_eq!(cancelled.status, PaymentStatus::Cancelled);
        assert_eq!(
            s.client.get_payment_status(&cancelled_id),
            Some(PaymentStatus::Cancelled)
        );
        assert_eq!(
            s.client.get_status(&cancelled_id),
            Some(String::from_str(&s.env, "cancelled"))
        );
        assert_eq!(s.balance.balance(&s.admin), 2000);
        assert_eq!(s.balance.balance(&s.client.address), 0);
    }

    #[test]
    #[should_panic(expected = "Payment already executed")]
    fn cancel_completed_payment_panics_with_expected_message() {
        let s = setup();
        let id = String::from_str(&s.env, "cancel-completed");
        s.token_admin.mint(&s.admin, &100);
        s.client.create_and_execute_split(
            &s.admin,
            &id,
            &100,
            &s.token,
            &s.recipient,
            &s.collaborator,
        );
        s.client.cancel_payment(&s.admin, &id);
    }

    #[test]
    #[should_panic(expected = "Payment was cancelled")]
    fn execute_cancelled_payment_panics_with_expected_message() {
        let s = setup();
        let id = String::from_str(&s.env, "execute-cancelled");
        s.token_admin.mint(&s.admin, &100);
        s.client.create_payment(
            &s.admin,
            &id,
            &100,
            &s.token,
            &s.recipient,
            &s.collaborator,
        );
        s.client.cancel_payment(&s.admin, &id);
        s.client.execute_split(&s.admin, &id);
    }

    #[test]
    #[should_panic(expected = "Payment already cancelled")]
    fn cancel_cancelled_payment_panics_with_expected_message() {
        let s = setup();
        let id = String::from_str(&s.env, "cancel-cancelled");
        s.token_admin.mint(&s.admin, &100);
        s.client.create_payment(
            &s.admin,
            &id,
            &100,
            &s.token,
            &s.recipient,
            &s.collaborator,
        );
        s.client.cancel_payment(&s.admin, &id);
        s.client.cancel_payment(&s.admin, &id);
    }

    #[test]
    fn contract_metadata_reports_name_and_semver() {
        let s = setup();
        assert_eq!(
            s.client.contract_version(),
            String::from_str(&s.env, "1.0.0")
        );
        let info = s.client.contract_info();
        assert_eq!(info.name, String::from_str(&s.env, "payment_splitter"));
        assert_eq!(info.version, String::from_str(&s.env, "1.0.0"));
    }
}
