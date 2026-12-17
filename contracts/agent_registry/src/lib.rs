#![no_std]
use soroban_sdk::{contract, contractevent, contractimpl, contracttype, Address, Env, Map, String};

const TTL_THRESHOLD: u32 = 50_000;
const TTL_EXTEND: u32 = 100_000;

#[contracttype]
enum DataKey {
    Admin,
    Agent(Address),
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

#[contractevent(topics = ["agent", "registered"], data_format = "single-value")]
pub struct AgentRegistered {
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
}

#[contractevent(topics = ["agent", "disabled"], data_format = "single-value")]
pub struct AgentDeactivated {
    pub agent: Address,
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

#[contractimpl]
impl AgentRegistry {
    pub fn __constructor(env: Env, admin: Address) {
        env.storage().instance().set(&DataKey::Admin, &admin);
    }

    pub fn register_agent(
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
        AgentRegistered { agent }.publish(&env);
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
    pub fn record_payment(env: Env, admin: Address, agent: Address, amount: i128) {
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

        let key = DataKey::Agent(agent.clone());
        let mut record: Agent = env
            .storage()
            .persistent()
            .get(&key)
            .expect("Agent not found");
        record.total_earned = record
            .total_earned
            .checked_add(amount)
            .expect("Earnings overflow");
        store_agent(&env, &key, &record);
        AgentPaid { agent, amount }.publish(&env);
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
    use soroban_sdk::testutils::{Address as _, Events as _};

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

        client.register_agent(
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

        client.register_agent(
            &agent_addr,
            &String::from_str(&env, "AI Agent Beta"),
            &services,
        );

        client.record_payment(&admin, &agent_addr, &5000000);
        assert_eq!(
            env.events()
                .all()
                .filter_by_contract(&contract_id)
                .events()
                .len(),
            1
        );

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
        env.mock_all_auths();
        client.register_agent(&agent, &String::from_str(&env, "Agent"), &Map::new(&env));

        assert!(client.try_record_payment(&agent, &agent, &1).is_err());
        assert!(client.try_record_payment(&admin, &agent, &0).is_err());
        assert!(client.try_record_payment(&admin, &agent, &-1).is_err());
        client.record_payment(&admin, &agent, &i128::MAX);
        assert!(client.try_record_payment(&admin, &agent, &1).is_err());
        assert_eq!(client.get_total_earned(&agent), i128::MAX);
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

        client.register_agent(&agent_addr, &String::from_str(&env, "Legal AI"), &services);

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
        client.register_agent(&agent_addr, &String::from_str(&env, "RateBot"), &services);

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

        client.register_agent(&agent_addr, &String::from_str(&env, "GoneAgent"), &Map::new(&env));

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

        client.register_agent(&agent_addr, &String::from_str(&env, "Bot"), &Map::new(&env));
        assert!(client.try_register_agent(&agent_addr, &String::from_str(&env, "Bot2"), &Map::new(&env)).is_err());
    }
}
