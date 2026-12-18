#![no_std]
use soroban_sdk::{
    contract, contractevent, contractimpl, contracttype, Address, BytesN, Env, Map, String,
};

const TTL_THRESHOLD: u32 = 50_000;
const TTL_EXTEND: u32 = 100_000;
const MAX_REFERENCE_LEN: u32 = 128;
const TX_HASH_LEN: u32 = 64;

#[contracttype]
enum DataKey {
    Admin,
    Agent(Address),
    RegisteredAgent(String),
    PaymentReference(String),
}

#[contracttype]
pub enum AgentService {
    MarketingAnalysis,
    SalesScript,
    ContractDraft,
    Custom,
}

#[contracttype]
pub struct Agent {
    pub address: Address,
    pub name: String,
    pub services: Map<AgentService, i128>, // Service price in Stellar base units
    pub total_earned: i128,
    pub active: bool,
}

#[contracttype]
pub struct AgentRecord {
    pub owner: Address,
    pub metadata_hash: BytesN<32>,
    pub registered_at: u64,
    pub active: bool,
}

/// Immutable accounting record stored for each unique payment reference.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct PaymentRecord {
    pub agent: Address,
    pub amount: i128,
    pub tx_hash: String,
}

#[contractevent(topics = ["agent", "registered"], data_format = "vec")]
pub struct AgentRegistered {
    pub agent_id: String,
    pub owner: Address,
}

#[contractevent(topics = ["agent", "profile"], data_format = "single-value")]
pub struct AgentProfileRegistered {
    pub agent: Address,
}

#[contractevent(topics = ["agent", "rates"], data_format = "single-value")]
pub struct AgentRatesUpdated {
    pub agent: Address,
}

#[contractevent(topics = ["agent", "paid"], data_format = "vec")]
pub struct AgentPaid {
    pub agent: Address,
    pub amount: i128,
    pub reference: String,
    pub tx_hash: String,
}

#[contractevent(topics = ["agent", "disabled"], data_format = "single-value")]
pub struct AgentDeactivated {
    pub agent: Address,
}

#[contractevent(topics = ["agent", "deactivated"], data_format = "vec")]
pub struct RegisteredAgentDeactivated {
    pub agent_id: String,
    pub owner: Address,
}

#[contract]
pub struct AgentRegistry;

fn store_agent(env: &Env, key: &DataKey, agent: &Agent) {
    let storage = env.storage().persistent();
    storage.set(key, agent);
    let target = TTL_EXTEND.min(env.storage().max_ttl());
    let threshold = TTL_THRESHOLD.min(target);
    storage.extend_ttl(key, threshold, target);
    env.storage().instance().extend_ttl(threshold, target);
}

fn store_agent_record(env: &Env, key: &DataKey, agent: &AgentRecord) {
    let storage = env.storage().persistent();
    storage.set(key, agent);
    let target = TTL_EXTEND.min(env.storage().max_ttl());
    let threshold = TTL_THRESHOLD.min(target);
    storage.extend_ttl(key, threshold, target);
    env.storage().instance().extend_ttl(threshold, target);
}

fn store_payment_record(env: &Env, key: &DataKey, payment: &PaymentRecord) {
    let storage = env.storage().persistent();
    storage.set(key, payment);
    let target = TTL_EXTEND.min(env.storage().max_ttl());
    let threshold = TTL_THRESHOLD.min(target);
    storage.extend_ttl(key, threshold, target);
    env.storage().instance().extend_ttl(threshold, target);
}

fn validate_reference(reference: &String) {
    assert!(
        !reference.is_empty(),
        "Payment reference must not be empty"
    );
    assert!(
        reference.len() <= MAX_REFERENCE_LEN,
        "Payment reference too long (max 128 bytes)"
    );
}

fn validate_tx_hash(tx_hash: &String) {
    assert!(
        tx_hash.len() == TX_HASH_LEN,
        "Transaction hash must be 64 lowercase hex characters"
    );
    let bytes = tx_hash.to_bytes();
    let mut i = 0;
    while i < TX_HASH_LEN {
        let b = bytes.get_unchecked(i);
        let is_digit = b >= b'0' && b <= b'9';
        let is_lower_hex = b >= b'a' && b <= b'f';
        assert!(
            is_digit || is_lower_hex,
            "Transaction hash must be 64 lowercase hex characters"
        );
        i += 1;
    }
}

#[contractimpl]
impl AgentRegistry {
    pub fn __constructor(env: Env, admin: Address) {
        env.storage().instance().set(&DataKey::Admin, &admin);
    }

    /// Register an agent under an on-chain agent id. Requires authorization
    /// from the declared owner and rejects duplicate ids.
    pub fn register_agent(
        env: Env,
        owner: Address,
        agent_id: String,
        metadata_hash: BytesN<32>,
    ) -> String {
        owner.require_auth();

        let key = DataKey::RegisteredAgent(agent_id.clone());
        assert!(
            !env.storage().persistent().has(&key),
            "Agent already registered"
        );
        let record = AgentRecord {
            owner: owner.clone(),
            metadata_hash,
            registered_at: env.ledger().timestamp(),
            active: true,
        };
        store_agent_record(&env, &key, &record);
        AgentRegistered {
            agent_id: agent_id.clone(),
            owner,
        }
        .publish(&env);
        agent_id
    }

    /// Returns true only when an agent with this id exists and is active.
    /// Read-only and callable by anyone.
    pub fn verify_agent(env: Env, agent_id: String) -> bool {
        env.storage()
            .persistent()
            .get::<_, AgentRecord>(&DataKey::RegisteredAgent(agent_id))
            .map_or(false, |record| record.active)
    }

    pub fn get_agent_by_id(env: Env, agent_id: String) -> Option<AgentRecord> {
        env.storage()
            .persistent()
            .get(&DataKey::RegisteredAgent(agent_id))
    }

    /// Deactivate an id-registered agent. Only the agent owner can deactivate it.
    pub fn deactivate_agent_by_id(env: Env, owner: Address, agent_id: String) {
        owner.require_auth();

        let key = DataKey::RegisteredAgent(agent_id.clone());
        let mut record: AgentRecord = env
            .storage()
            .persistent()
            .get(&key)
            .expect("Agent not found");
        assert!(
            record.owner == owner,
            "Only the agent owner can deactivate this agent"
        );
        record.active = false;
        store_agent_record(&env, &key, &record);
        RegisteredAgentDeactivated { agent_id, owner }.publish(&env);
    }

    /// Register address-keyed agent profile data (legacy API, renamed).
    pub fn register_agent_profile(
        env: Env,
        agent: Address,
        name: String,
        services: Map<AgentService, i128>,
    ) {
        agent.require_auth();

        let key = DataKey::Agent(agent.clone());
        assert!(
            !env.storage().persistent().has(&key),
            "Agent already registered"
        );
        let record = Agent {
            address: agent.clone(),
            name,
            services,
            total_earned: 0,
            active: true,
        };
        store_agent(&env, &key, &record);
        AgentProfileRegistered { agent }.publish(&env);
    }

    pub fn get_agent(env: Env, agent: Address) -> Option<Agent> {
        env.storage().persistent().get(&DataKey::Agent(agent))
    }

    pub fn update_rates(env: Env, agent: Address, services: Map<AgentService, i128>) {
        agent.require_auth();

        let key = DataKey::Agent(agent.clone());
        if let Some(mut record) = env.storage().persistent().get::<_, Agent>(&key) {
            record.services = services;
            store_agent(&env, &key, &record);
            AgentRatesUpdated { agent }.publish(&env);
        }
    }

    /// Record a settled payment reconciled by the registry admin.
    ///
    /// The payment `reference` must be unique and 1..=128 bytes; `tx_hash`
    /// must be the 64-character lowercase hex hash of the Stellar transaction
    /// that settled the payment. Stores a `PaymentRecord` keyed by reference
    /// and emits `AgentPaid` with the reference and transaction hash so
    /// accounting can be independently verified against Horizon.
    pub fn record_payment(
        env: Env,
        admin: Address,
        agent: Address,
        amount: i128,
        reference: String,
        tx_hash: String,
    ) {
        let owner: Address = env
            .storage()
            .instance()
            .get(&DataKey::Admin)
            .expect("Admin not set");
        assert!(
            owner == admin,
            "Only the registry admin can record payments"
        );
        owner.require_auth();
        assert!(amount > 0, "Amount must be positive");
        validate_reference(&reference);
        validate_tx_hash(&tx_hash);

        let payment_key = DataKey::PaymentReference(reference.clone());
        let storage = env.storage().persistent();
        assert!(
            !storage.has(&payment_key),
            "Payment reference already recorded"
        );

        let key = DataKey::Agent(agent.clone());
        let mut record: Agent = storage.get(&key).expect("Agent not found");
        record.total_earned = record
            .total_earned
            .checked_add(amount)
            .expect("Earnings overflow");
        store_agent(&env, &key, &record);

        let payment = PaymentRecord {
            agent: agent.clone(),
            amount,
            tx_hash: tx_hash.clone(),
        };
        store_payment_record(&env, &payment_key, &payment);
        AgentPaid {
            agent,
            amount,
            reference,
            tx_hash,
        }
        .publish(&env);
    }

    /// Returns true when a payment with this unique reference has been recorded.
    pub fn payment_exists(env: Env, reference: String) -> bool {
        env.storage()
            .persistent()
            .has(&DataKey::PaymentReference(reference))
    }

    /// Returns the stored accounting record for a payment reference, if any.
    pub fn get_payment_by_reference(env: Env, reference: String) -> Option<PaymentRecord> {
        env.storage()
            .persistent()
            .get(&DataKey::PaymentReference(reference))
    }

    pub fn deactivate_agent(env: Env, agent: Address) {
        agent.require_auth();

        let key = DataKey::Agent(agent.clone());
        if let Some(mut record) = env.storage().persistent().get::<_, Agent>(&key) {
            record.active = false;
            store_agent(&env, &key, &record);
            AgentDeactivated { agent }.publish(&env);
        }
    }

    pub fn get_service_price(env: Env, agent: Address, service: AgentService) -> i128 {
        Self::get_agent(env, agent)
            .and_then(|record| record.services.get(service))
            .unwrap_or(0)
    }

    pub fn get_total_earned(env: Env, agent: Address) -> i128 {
        Self::get_agent(env, agent).map_or(0, |record| record.total_earned)
    }
}

#[cfg(test)]
mod test {
    use super::*;
    use soroban_sdk::{
        testutils::{Address as _, Events as _},
        Event as _,
    };

    fn valid_tx_hash(env: &Env) -> String {
        String::from_str(
            env,
            "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef",
        )
    }

    fn reference(env: &Env, value: &str) -> String {
        String::from_str(env, value)
    }

    #[test]
    fn test_register_agent() {
        let env = Env::default();
        let admin = Address::generate(&env);
        let contract_id = env.register(AgentRegistry, (&admin,));
        let client = AgentRegistryClient::new(&env, &contract_id);

        let agent_addr = Address::generate(&env);
        let mut services = Map::new(&env);
        services.set(AgentService::MarketingAnalysis, 1000000); // 0.1 USDC
        services.set(AgentService::SalesScript, 500000); // 0.05 USDC

        env.mock_all_auths();

        client.register_agent_profile(
            &agent_addr,
            &String::from_str(&env, "AI Agent Alpha"),
            &services,
        );

        let agent = client.get_agent(&agent_addr).unwrap();
        assert_eq!(agent.name, String::from_str(&env, "AI Agent Alpha"));
        assert_eq!(agent.total_earned, 0);
        assert!(agent.active);
    }

    #[test]
    fn test_record_payment() {
        let env = Env::default();
        let admin = Address::generate(&env);
        let contract_id = env.register(AgentRegistry, (&admin,));
        let client = AgentRegistryClient::new(&env, &contract_id);

        let agent_addr = Address::generate(&env);
        let services = Map::new(&env);

        env.mock_all_auths();

        client.register_agent_profile(
            &agent_addr,
            &String::from_str(&env, "AI Agent Beta"),
            &services,
        );

        let payment_ref = reference(&env, "invoice-0001");
        let tx_hash = valid_tx_hash(&env);
        client.record_payment(&admin, &agent_addr, &5000000, &payment_ref, &tx_hash);
        let events = env.events().all().filter_by_contract(&contract_id);
        assert_eq!(events.events().len(), 1);
        let expected = AgentPaid {
            agent: agent_addr.clone(),
            amount: 5000000,
            reference: payment_ref.clone(),
            tx_hash: tx_hash.clone(),
        }
        .to_xdr(&env, &contract_id);
        assert_eq!(events.events()[0], expected);

        let total = client.get_total_earned(&agent_addr);
        assert_eq!(total, 5000000);

        let agent = client.get_agent(&agent_addr).unwrap();
        assert_eq!(agent.total_earned, 5000000);
    }

    #[test]
    fn payment_recording_checks_admin_positive_amount_and_overflow() {
        let env = Env::default();
        let admin = Address::generate(&env);
        let contract_id = env.register(AgentRegistry, (&admin,));
        let client = AgentRegistryClient::new(&env, &contract_id);
        let agent = Address::generate(&env);
        let stranger = Address::generate(&env);
        let tx_hash = valid_tx_hash(&env);
        env.mock_all_auths();
        client.register_agent_profile(&agent, &String::from_str(&env, "Agent"), &Map::new(&env));

        assert!(client
            .try_record_payment(
                &stranger,
                &agent,
                &1,
                &reference(&env, "unauthorized"),
                &tx_hash
            )
            .is_err());
        assert!(client
            .try_record_payment(&admin, &agent, &0, &reference(&env, "zero"), &tx_hash)
            .is_err());
        assert!(client
            .try_record_payment(&admin, &agent, &-1, &reference(&env, "negative"), &tx_hash)
            .is_err());
        assert!(!client.payment_exists(&reference(&env, "unauthorized")));
        assert!(!client.payment_exists(&reference(&env, "zero")));
        assert!(!client.payment_exists(&reference(&env, "negative")));
        assert_eq!(client.get_total_earned(&agent), 0);

        client.record_payment(
            &admin,
            &agent,
            &i128::MAX,
            &reference(&env, "max"),
            &tx_hash,
        );
        assert!(client
            .try_record_payment(&admin, &agent, &1, &reference(&env, "overflow"), &tx_hash)
            .is_err());
        assert!(!client.payment_exists(&reference(&env, "overflow")));
        assert_eq!(client.get_total_earned(&agent), i128::MAX);
    }

    #[test]
    fn record_payment_requires_registry_admin_authorization() {
        let env = Env::default();
        let admin = Address::generate(&env);
        let contract_id = env.register(AgentRegistry, (&admin,));
        let client = AgentRegistryClient::new(&env, &contract_id);
        let agent = Address::generate(&env);
        let stranger = Address::generate(&env);
        let payment_ref = reference(&env, "invoice-auth");
        let tx_hash = valid_tx_hash(&env);
        env.mock_all_auths();
        client.register_agent_profile(&agent, &String::from_str(&env, "Agent"), &Map::new(&env));

        // Missing authorization from the stored admin must fail.
        env.mock_auths(&[]);
        assert!(client
            .try_record_payment(&admin, &agent, &10, &payment_ref, &tx_hash)
            .is_err());
        assert_eq!(client.get_total_earned(&agent), 0);
        assert!(!client.payment_exists(&payment_ref));

        // A non-admin address with valid authorization must also fail.
        env.mock_all_auths();
        assert!(client
            .try_record_payment(&stranger, &agent, &10, &payment_ref, &tx_hash)
            .is_err());
        assert_eq!(client.get_total_earned(&agent), 0);
        assert!(!client.payment_exists(&payment_ref));

        client.record_payment(&admin, &agent, &10, &payment_ref, &tx_hash);
        assert_eq!(client.get_total_earned(&agent), 10);
    }

    #[test]
    fn record_payment_rejects_duplicate_reference() {
        let env = Env::default();
        let admin = Address::generate(&env);
        let contract_id = env.register(AgentRegistry, (&admin,));
        let client = AgentRegistryClient::new(&env, &contract_id);
        let agent = Address::generate(&env);
        let tx_hash = valid_tx_hash(&env);
        let other_hash = reference(
            &env,
            "fedcba9876543210fedcba9876543210fedcba9876543210fedcba9876543210",
        );
        env.mock_all_auths();
        client.register_agent_profile(&agent, &String::from_str(&env, "Agent"), &Map::new(&env));

        let payment_ref = reference(&env, "invoice-duplicate");
        client.record_payment(&admin, &agent, &100, &payment_ref, &tx_hash);
        assert!(client
            .try_record_payment(&admin, &agent, &200, &payment_ref, &other_hash)
            .is_err());
        assert_eq!(client.get_total_earned(&agent), 100);
        assert_eq!(
            client.get_payment_by_reference(&payment_ref).unwrap(),
            PaymentRecord {
                agent: agent.clone(),
                amount: 100,
                tx_hash: tx_hash.clone(),
            }
        );
    }

    #[test]
    fn record_payment_validates_reference_and_tx_hash() {
        let env = Env::default();
        let admin = Address::generate(&env);
        let contract_id = env.register(AgentRegistry, (&admin,));
        let client = AgentRegistryClient::new(&env, &contract_id);
        let agent = Address::generate(&env);
        let tx_hash = valid_tx_hash(&env);
        env.mock_all_auths();
        client.register_agent_profile(&agent, &String::from_str(&env, "Agent"), &Map::new(&env));

        // Empty and overlong references are rejected.
        assert!(client
            .try_record_payment(&admin, &agent, &10, &reference(&env, ""), &tx_hash)
            .is_err());
        let long_ref = "a".repeat(129);
        assert!(client
            .try_record_payment(&admin, &agent, &10, &String::from_str(&env, &long_ref), &tx_hash)
            .is_err());

        // Exactly 128 bytes is allowed.
        let max_ref = "b".repeat(128);
        let max_ref = String::from_str(&env, &max_ref);
        client.record_payment(&admin, &agent, &10, &max_ref, &tx_hash);
        assert_eq!(client.get_total_earned(&agent), 10);

        // Wrong length, non-hex, and uppercase hashes are rejected.
        let short_hash = reference(
            &env,
            "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcde",
        );
        let non_hex_hash = reference(
            &env,
            "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdeg",
        );
        let uppercase_hash = reference(
            &env,
            "0123456789ABCDEF0123456789ABCDEF0123456789ABCDEF0123456789ABCDEF",
        );
        assert!(client
            .try_record_payment(&admin, &agent, &10, &reference(&env, "bad-short"), &short_hash)
            .is_err());
        assert!(client
            .try_record_payment(&admin, &agent, &10, &reference(&env, "bad-char"), &non_hex_hash)
            .is_err());
        assert!(client
            .try_record_payment(&admin, &agent, &10, &reference(&env, "bad-case"), &uppercase_hash)
            .is_err());
        assert!(!client.payment_exists(&reference(&env, "bad-short")));
        assert!(!client.payment_exists(&reference(&env, "bad-char")));
        assert!(!client.payment_exists(&reference(&env, "bad-case")));
        assert_eq!(client.get_total_earned(&agent), 10);
    }

    #[test]
    fn record_payment_tracks_unique_references_and_requires_agent() {
        let env = Env::default();
        let admin = Address::generate(&env);
        let contract_id = env.register(AgentRegistry, (&admin,));
        let client = AgentRegistryClient::new(&env, &contract_id);
        let agent = Address::generate(&env);
        let unknown_agent = Address::generate(&env);
        let tx_hash = valid_tx_hash(&env);
        let second_hash = reference(
            &env,
            "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
        );
        env.mock_all_auths();
        client.register_agent_profile(&agent, &String::from_str(&env, "Agent"), &Map::new(&env));

        // Unknown agents are rejected and their reference is not consumed.
        assert!(client
            .try_record_payment(
                &admin,
                &unknown_agent,
                &10,
                &reference(&env, "missing-agent"),
                &tx_hash
            )
            .is_err());
        assert!(!client.payment_exists(&reference(&env, "missing-agent")));

        let first_ref = reference(&env, "invoice-0001");
        let second_ref = reference(&env, "invoice-0002");
        client.record_payment(&admin, &agent, &150, &first_ref, &tx_hash);
        client.record_payment(&admin, &agent, &250, &second_ref, &second_hash);

        assert!(client.payment_exists(&first_ref));
        assert!(client.payment_exists(&second_ref));
        assert!(!client.payment_exists(&reference(&env, "invoice-unknown")));
        assert_eq!(
            client.get_payment_by_reference(&first_ref).unwrap(),
            PaymentRecord {
                agent: agent.clone(),
                amount: 150,
                tx_hash: tx_hash.clone(),
            }
        );
        assert_eq!(
            client.get_payment_by_reference(&second_ref).unwrap(),
            PaymentRecord {
                agent: agent.clone(),
                amount: 250,
                tx_hash: second_hash.clone(),
            }
        );
        assert_eq!(client.get_total_earned(&agent), 400);
        assert!(client
            .get_payment_by_reference(&reference(&env, "invoice-unknown"))
            .is_none());
    }

    #[test]
    fn test_service_prices() {
        let env = Env::default();
        let admin = Address::generate(&env);
        let contract_id = env.register(AgentRegistry, (&admin,));
        let client = AgentRegistryClient::new(&env, &contract_id);

        let agent_addr = Address::generate(&env);
        let mut services = Map::new(&env);
        services.set(AgentService::ContractDraft, 2000000); // 0.2 USDC

        env.mock_all_auths();

        client.register_agent_profile(&agent_addr, &String::from_str(&env, "Legal AI"), &services);

        let price = client.get_service_price(&agent_addr, &AgentService::ContractDraft);
        assert_eq!(price, 2000000);

        // Unlisted service returns 0
        assert_eq!(client.get_service_price(&agent_addr, &AgentService::SalesScript), 0);

        // Unknown agent returns 0
        let stranger = Address::generate(&env);
        assert_eq!(client.get_service_price(&stranger, &AgentService::ContractDraft), 0);
    }

    #[test]
    fn test_update_rates() {
        let env = Env::default();
        let admin = Address::generate(&env);
        let contract_id = env.register(AgentRegistry, (&admin,));
        let client = AgentRegistryClient::new(&env, &contract_id);
        let agent_addr = Address::generate(&env);
        env.mock_all_auths();

        let mut services = Map::new(&env);
        services.set(AgentService::MarketingAnalysis, 1000000);
        client.register_agent_profile(&agent_addr, &String::from_str(&env, "RateBot"), &services);

        let mut updated = Map::new(&env);
        updated.set(AgentService::MarketingAnalysis, 9999999);
        updated.set(AgentService::SalesScript, 500000);
        client.update_rates(&agent_addr, &updated);

        assert_eq!(client.get_service_price(&agent_addr, &AgentService::MarketingAnalysis), 9999999);
        assert_eq!(client.get_service_price(&agent_addr, &AgentService::SalesScript), 500000);
    }

    #[test]
    fn test_deactivate_agent() {
        let env = Env::default();
        let admin = Address::generate(&env);
        let contract_id = env.register(AgentRegistry, (&admin,));
        let client = AgentRegistryClient::new(&env, &contract_id);
        let agent_addr = Address::generate(&env);
        env.mock_all_auths();

        client.register_agent_profile(&agent_addr, &String::from_str(&env, "GoneAgent"), &Map::new(&env));

        let before = client.get_agent(&agent_addr).unwrap();
        assert!(before.active);

        client.deactivate_agent(&agent_addr);

        let after = client.get_agent(&agent_addr).unwrap();
        assert!(!after.active);
    }

    #[test]
    fn duplicate_registration_panics() {
        let env = Env::default();
        let admin = Address::generate(&env);
        let contract_id = env.register(AgentRegistry, (&admin,));
        let client = AgentRegistryClient::new(&env, &contract_id);
        let agent_addr = Address::generate(&env);
        env.mock_all_auths();

        client.register_agent_profile(&agent_addr, &String::from_str(&env, "Bot"), &Map::new(&env));
        assert!(client.try_register_agent_profile(&agent_addr, &String::from_str(&env, "Bot2"), &Map::new(&env)).is_err());
    }

    #[test]
    fn register_agent_stores_correctly() {
        let env = Env::default();
        let admin = Address::generate(&env);
        let contract_id = env.register(AgentRegistry, (&admin,));
        let client = AgentRegistryClient::new(&env, &contract_id);
        let owner = Address::generate(&env);
        let agent_id = String::from_str(&env, "agent-001");
        let metadata_hash = BytesN::from_array(&env, &[7u8; 32]);
        env.mock_all_auths();

        let returned = client.register_agent(&owner, &agent_id, &metadata_hash);
        assert_eq!(returned, agent_id);

        let record = client.get_agent_by_id(&agent_id).unwrap();
        assert_eq!(record.owner, owner);
        assert_eq!(record.metadata_hash, metadata_hash);
        assert_eq!(record.registered_at, env.ledger().timestamp());
        assert!(record.active);
        assert!(client.verify_agent(&agent_id));
    }

    #[test]
    fn verify_agent_returns_true_for_registered() {
        let env = Env::default();
        let admin = Address::generate(&env);
        let contract_id = env.register(AgentRegistry, (&admin,));
        let client = AgentRegistryClient::new(&env, &contract_id);
        let owner = Address::generate(&env);
        let agent_id = String::from_str(&env, "agent-verify-true");
        let metadata_hash = BytesN::from_array(&env, &[1u8; 32]);
        env.mock_all_auths();

        client.register_agent(&owner, &agent_id, &metadata_hash);
        assert!(client.verify_agent(&agent_id));
    }

    #[test]
    fn verify_agent_returns_false_for_unknown() {
        let env = Env::default();
        let admin = Address::generate(&env);
        let contract_id = env.register(AgentRegistry, (&admin,));
        let client = AgentRegistryClient::new(&env, &contract_id);

        let unknown_id = String::from_str(&env, "does-not-exist");
        assert!(!client.verify_agent(&unknown_id));
        assert!(client.get_agent_by_id(&unknown_id).is_none());
    }

    #[test]
    fn only_owner_can_register() {
        let env = Env::default();
        let admin = Address::generate(&env);
        let contract_id = env.register(AgentRegistry, (&admin,));
        let client = AgentRegistryClient::new(&env, &contract_id);
        let owner = Address::generate(&env);
        let agent_id = String::from_str(&env, "agent-auth");
        let metadata_hash = BytesN::from_array(&env, &[2u8; 32]);

        // Without owner authorization registration must fail.
        assert!(client
            .try_register_agent(&owner, &agent_id, &metadata_hash)
            .is_err());
        assert!(!client.verify_agent(&agent_id));

        // With the owner's authorization it succeeds.
        env.mock_all_auths();
        assert_eq!(
            client.register_agent(&owner, &agent_id, &metadata_hash),
            agent_id
        );
        assert!(client.verify_agent(&agent_id));
    }

    #[test]
    fn verify_agent_returns_false_when_deactivated() {
        let env = Env::default();
        let admin = Address::generate(&env);
        let contract_id = env.register(AgentRegistry, (&admin,));
        let client = AgentRegistryClient::new(&env, &contract_id);
        let owner = Address::generate(&env);
        let agent_id = String::from_str(&env, "agent-deactivate");
        let metadata_hash = BytesN::from_array(&env, &[3u8; 32]);
        env.mock_all_auths();

        client.register_agent(&owner, &agent_id, &metadata_hash);
        assert!(client.verify_agent(&agent_id));

        client.deactivate_agent_by_id(&owner, &agent_id);
        assert!(!client.verify_agent(&agent_id));
        assert!(!client.get_agent_by_id(&agent_id).unwrap().active);
    }

    #[test]
    fn duplicate_agent_id_is_rejected() {
        let env = Env::default();
        let admin = Address::generate(&env);
        let contract_id = env.register(AgentRegistry, (&admin,));
        let client = AgentRegistryClient::new(&env, &contract_id);
        let owner = Address::generate(&env);
        let agent_id = String::from_str(&env, "agent-duplicate");
        let metadata_hash = BytesN::from_array(&env, &[4u8; 32]);
        env.mock_all_auths();

        client.register_agent(&owner, &agent_id, &metadata_hash);
        assert!(client
            .try_register_agent(&owner, &agent_id, &metadata_hash)
            .is_err());
    }

    #[test]
    fn non_owner_cannot_deactivate_registered_agent() {
        let env = Env::default();
        let admin = Address::generate(&env);
        let contract_id = env.register(AgentRegistry, (&admin,));
        let client = AgentRegistryClient::new(&env, &contract_id);
        let owner = Address::generate(&env);
        let intruder = Address::generate(&env);
        let agent_id = String::from_str(&env, "agent-owner-only");
        let metadata_hash = BytesN::from_array(&env, &[5u8; 32]);
        env.mock_all_auths();

        client.register_agent(&owner, &agent_id, &metadata_hash);
        assert!(client
            .try_deactivate_agent_by_id(&intruder, &agent_id)
            .is_err());
        assert!(client.verify_agent(&agent_id));
    }
}
