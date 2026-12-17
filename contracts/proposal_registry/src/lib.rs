#![no_std]
use soroban_sdk::{
    contract, contractevent, contractimpl, contracttype, Address, Bytes, Env, String,
};

const TTL_THRESHOLD: u32 = 50_000;
const TTL_EXTEND: u32 = 100_000;
const PAID_TTL_EXTEND: u32 = 200_000;

#[contracttype]
enum DataKey {
    Admin,
    Proposal(String),
}

#[contracttype]
pub struct Proposal {
    pub client_ref: String,
    pub pdf_hash: Bytes,
    pub amount: i128,
    pub status: String,
    pub created_at: u64,
}

#[contractevent(topics = ["proposal", "stored"], data_format = "vec")]
pub struct ProposalStored {
    pub id: String,
    pub pdf_hash: Bytes,
}

#[contractevent(topics = ["proposal", "status"], data_format = "vec")]
pub struct ProposalStatus {
    pub id: String,
    pub status: String,
}

#[contract]
pub struct ProposalRegistry;

fn require_admin(env: &Env, admin: &Address) {
    let owner: Address = env
        .storage()
        .instance()
        .get(&DataKey::Admin)
        .expect("Admin not set");
    assert!(
        &owner == admin,
        "Only the registry admin can modify proposals"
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

#[contractimpl]
impl ProposalRegistry {
    pub fn __constructor(env: Env, admin: Address) {
        env.storage().instance().set(&DataKey::Admin, &admin);
    }

    /// Store a unique proposal with its PDF hash and an opaque client reference.
    /// The amount is in Stellar base units (USDC amount times 10^7).
    pub fn store_proposal(
        env: Env,
        admin: Address,
        id: String,
        client_ref: String,
        pdf_hash: Bytes,
        amount: i128,
    ) {
        require_admin(&env, &admin);
        let key = DataKey::Proposal(id.clone());
        let storage = env.storage().persistent();
        assert!(!storage.has(&key), "Proposal id already exists");

        let proposal = Proposal {
            client_ref,
            pdf_hash: pdf_hash.clone(),
            amount,
            status: String::from_str(&env, "pending"),
            created_at: env.ledger().timestamp(),
        };
        storage.set(&key, &proposal);
        extend_ttl(&env, &key, TTL_EXTEND);
        ProposalStored { id, pdf_hash }.publish(&env);
    }

    pub fn get_proposal(env: Env, id: String) -> Option<Proposal> {
        env.storage().persistent().get(&DataKey::Proposal(id))
    }

    pub fn update_status(env: Env, admin: Address, id: String, new_status: String) {
        require_admin(&env, &admin);

        let key = DataKey::Proposal(id.clone());
        let storage = env.storage().persistent();
        let Some(mut proposal) = storage.get::<_, Proposal>(&key) else {
            return;
        };
        let pending = String::from_str(&env, "pending");
        let accepted = String::from_str(&env, "accepted");
        let rejected = String::from_str(&env, "rejected");
        let paid = String::from_str(&env, "paid");
        let completed = String::from_str(&env, "completed");

        let valid_transition = (proposal.status == pending
            && (new_status == accepted || new_status == rejected))
            || (proposal.status == accepted && (new_status == paid || new_status == rejected))
            || (proposal.status == paid && new_status == completed);
        assert!(valid_transition, "Invalid status transition");

        proposal.status = new_status.clone();
        storage.set(&key, &proposal);
        let target = if new_status == paid || new_status == completed {
            PAID_TTL_EXTEND
        } else {
            TTL_EXTEND
        };
        extend_ttl(&env, &key, target);
        ProposalStatus {
            id,
            status: new_status,
        }
        .publish(&env);
    }

    pub fn verify_hash(env: Env, id: String, expected_hash: Bytes) -> bool {
        Self::get_proposal(env, id).is_some_and(|proposal| proposal.pdf_hash == expected_hash)
    }

    /// Refresh one proposal and the registry instance.
    pub fn extend_proposal_ttl(env: Env, admin: Address, id: String) {
        require_admin(&env, &admin);
        extend_ttl(&env, &DataKey::Proposal(id), TTL_EXTEND);
    }

    pub fn get_status(env: Env, id: String) -> Option<String> {
        Self::get_proposal(env, id).map(|proposal| proposal.status)
    }

    pub fn get_created_at(env: Env, id: String) -> Option<u64> {
        Self::get_proposal(env, id).map(|proposal| proposal.created_at)
    }

    pub fn proposal_exists(env: Env, id: String) -> bool {
        env.storage().persistent().has(&DataKey::Proposal(id))
    }
}

#[cfg(test)]
mod test {
    use super::*;
    use soroban_sdk::testutils::{
        storage::Persistent as _, Address as _, Events as _, Ledger as _,
    };

    #[test]
    fn test_store_proposal() {
        let env = Env::default();
        let admin = Address::generate(&env);
        let contract_id = env.register(ProposalRegistry, (&admin,));
        let client = ProposalRegistryClient::new(&env, &contract_id);
        let pdf_hash = Bytes::from_slice(&env, b"abc123def456");

        // Mock auth for admin
        env.mock_all_auths();

        client.store_proposal(
            &admin,
            &String::from_str(&env, "prop-001"),
            &String::from_str(&env, "proposal-client-ref"),
            &pdf_hash,
            &1000000000,
        );
        assert_eq!(
            env.events()
                .all()
                .filter_by_contract(&contract_id)
                .events()
                .len(),
            1
        );

        let proposal = client.get_proposal(&String::from_str(&env, "prop-001"));
        assert!(proposal.is_some());
        let p = proposal.unwrap();
        assert_eq!(p.client_ref, String::from_str(&env, "proposal-client-ref"));
        assert_eq!(p.status, String::from_str(&env, "pending"));
    }

    #[test]
    fn test_update_status() {
        let env = Env::default();
        let admin = Address::generate(&env);
        let contract_id = env.register(ProposalRegistry, (&admin,));
        let client = ProposalRegistryClient::new(&env, &contract_id);
        let pdf_hash = Bytes::from_slice(&env, b"abc123def456");

        env.mock_all_auths();

        client.store_proposal(
            &admin,
            &String::from_str(&env, "prop-002"),
            &String::from_str(&env, "proposal-client-ref"),
            &pdf_hash,
            &1000000000,
        );

        client.update_status(
            &admin,
            &String::from_str(&env, "prop-002"),
            &String::from_str(&env, "accepted"),
        );

        client.update_status(
            &admin,
            &String::from_str(&env, "prop-002"),
            &String::from_str(&env, "paid"),
        );

        let proposal = client
            .get_proposal(&String::from_str(&env, "prop-002"))
            .unwrap();
        assert_eq!(proposal.status, String::from_str(&env, "paid"));
    }

    #[test]
    fn test_verify_hash() {
        let env = Env::default();
        let admin = Address::generate(&env);
        let contract_id = env.register(ProposalRegistry, (&admin,));
        let client = ProposalRegistryClient::new(&env, &contract_id);
        let pdf_hash = Bytes::from_slice(&env, b"abc123def456");

        env.mock_all_auths();

        client.store_proposal(
            &admin,
            &String::from_str(&env, "prop-003"),
            &String::from_str(&env, "proposal-client-ref"),
            &pdf_hash,
            &1000000000,
        );

        let valid = client.verify_hash(
            &String::from_str(&env, "prop-003"),
            &Bytes::from_slice(&env, b"abc123def456"),
        );
        assert!(valid);

        let invalid = client.verify_hash(
            &String::from_str(&env, "prop-003"),
            &Bytes::from_slice(&env, b"wronghash"),
        );
        assert!(!invalid);
    }

    #[test]
    fn test_extend_ttl() {
        let env = Env::default();
        let admin = Address::generate(&env);
        let contract_id = env.register(ProposalRegistry, (&admin,));
        let client = ProposalRegistryClient::new(&env, &contract_id);
        let pdf_hash = Bytes::from_slice(&env, b"abc123def456");

        env.mock_all_auths();

        let first = String::from_str(&env, "prop-004");
        let second = String::from_str(&env, "prop-005");
        let reference = String::from_str(&env, "proposal-client-ref");
        client.store_proposal(&admin, &first, &reference, &pdf_hash, &1);
        client.store_proposal(&admin, &second, &reference, &pdf_hash, &1);

        env.ledger()
            .set_sequence_number(TTL_EXTEND - TTL_THRESHOLD + 1);
        client.extend_proposal_ttl(&admin, &first);
        env.as_contract(&contract_id, || {
            let storage = env.storage().persistent();
            assert_eq!(storage.get_ttl(&DataKey::Proposal(first)), TTL_EXTEND);
            assert_eq!(
                storage.get_ttl(&DataKey::Proposal(second)),
                TTL_THRESHOLD - 1
            );
        });
    }

    #[test]
    fn only_admin_can_mutate_a_unique_proposal() {
        let env = Env::default();
        let admin = Address::generate(&env);
        let other = Address::generate(&env);
        let contract_id = env.register(ProposalRegistry, (&admin,));
        let client = ProposalRegistryClient::new(&env, &contract_id);
        let id = String::from_str(&env, "prop");
        let reference = String::from_str(&env, "proposal-client-ref");
        let hash = Bytes::from_slice(&env, &[1; 32]);
        env.mock_all_auths();

        assert!(client
            .try_store_proposal(&other, &id, &reference, &hash, &1)
            .is_err());
        client.store_proposal(&admin, &id, &reference, &hash, &1);
        assert!(client
            .try_store_proposal(&admin, &id, &reference, &hash, &2)
            .is_err());
        assert!(client
            .try_update_status(&other, &id, &String::from_str(&env, "accepted"))
            .is_err());
        let saved = client.get_proposal(&id).unwrap();
        assert_eq!(saved.amount, 1);
        assert_eq!(saved.status, String::from_str(&env, "pending"));
    }
}
