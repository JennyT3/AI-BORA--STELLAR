#![no_std]
use soroban_sdk::{
    contract, contractevent, contractimpl, contracttype, Address, Bytes, Env, String,
};

const TTL_THRESHOLD: u32 = 50_000;
const TTL_EXTEND: u32 = 100_000;
const PAID_TTL_EXTEND: u32 = 200_000;
const CONTRACT_NAME: &str = "proposal_registry";
const CONTRACT_VERSION: &str = "1.0.0";

#[contracttype]
enum DataKey {
    Admin,
    Proposal(String),
}

/// Constrained proposal lifecycle status stored on-chain.
#[contracttype]
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum ProposalStatus {
    Pending,
    Accepted,
    Rejected,
    Paid,
    Completed,
}

impl ProposalStatus {
    /// Parse the legacy lowercase public API status string into a constrained enum.
    fn from_string(value: &String) -> Option<Self> {
        let len = value.len() as usize;
        if len == 0 || len > 9 {
            return None;
        }
        let mut buf = [0u8; 9];
        value.copy_into_slice(&mut buf[..len]);
        match &buf[..len] {
            b"pending" => Some(Self::Pending),
            b"accepted" => Some(Self::Accepted),
            b"rejected" => Some(Self::Rejected),
            b"paid" => Some(Self::Paid),
            b"completed" => Some(Self::Completed),
            _ => None,
        }
    }

    fn as_string(self, env: &Env) -> String {
        let value = match self {
            Self::Pending => "pending",
            Self::Accepted => "accepted",
            Self::Rejected => "rejected",
            Self::Paid => "paid",
            Self::Completed => "completed",
        };
        String::from_str(env, value)
    }

    fn can_transition_to(self, next: Self) -> bool {
        matches!(
            (self, next),
            (Self::Pending, Self::Accepted | Self::Rejected)
                | (Self::Accepted, Self::Paid | Self::Rejected)
                | (Self::Paid, Self::Completed)
        )
    }
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct ContractMetadata {
    pub name: String,
    pub version: String,
}

#[contracttype]
pub struct Proposal {
    pub client_ref: String,
    pub pdf_hash: Bytes,
    pub amount: i128,
    pub status: ProposalStatus,
    pub created_at: u64,
}

#[contractevent(topics = ["proposal", "stored"], data_format = "vec")]
pub struct ProposalStored {
    pub id: String,
    pub pdf_hash: Bytes,
}

#[contractevent(topics = ["proposal", "status"], data_format = "vec")]
pub struct ProposalStatusEvent {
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
            status: ProposalStatus::Pending,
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
        // Backward-compatible string API: only exact known lowercase statuses
        // are accepted and immediately converted to the constrained enum.
        let next_status =
            ProposalStatus::from_string(&new_status).expect("Invalid status value");

        let key = DataKey::Proposal(id.clone());
        let storage = env.storage().persistent();
        let Some(mut proposal) = storage.get::<_, Proposal>(&key) else {
            return;
        };

        assert!(
            proposal.status.can_transition_to(next_status),
            "Invalid status transition"
        );

        proposal.status = next_status;
        storage.set(&key, &proposal);
        let target = if matches!(next_status, ProposalStatus::Paid | ProposalStatus::Completed) {
            PAID_TTL_EXTEND
        } else {
            TTL_EXTEND
        };
        extend_ttl(&env, &key, target);
        ProposalStatusEvent {
            id,
            status: next_status.as_string(&env),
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

    /// Compatibility string accessor returning the lowercase status name.
    pub fn get_status(env: Env, id: String) -> Option<String> {
        Self::get_proposal(env.clone(), id).map(|proposal| proposal.status.as_string(&env))
    }

    /// Typed status accessor returning the constrained status enum.
    pub fn get_proposal_status(env: Env, id: String) -> Option<ProposalStatus> {
        Self::get_proposal(env, id).map(|proposal| proposal.status)
    }

    pub fn get_created_at(env: Env, id: String) -> Option<u64> {
        Self::get_proposal(env, id).map(|proposal| proposal.created_at)
    }

    pub fn proposal_exists(env: Env, id: String) -> bool {
        env.storage().persistent().has(&DataKey::Proposal(id))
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
        assert_eq!(p.status, ProposalStatus::Pending);
        assert_eq!(
            client.get_status(&String::from_str(&env, "prop-001")),
            Some(String::from_str(&env, "pending"))
        );
        assert_eq!(
            client.get_proposal_status(&String::from_str(&env, "prop-001")),
            Some(ProposalStatus::Pending)
        );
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
        assert_eq!(proposal.status, ProposalStatus::Paid);
        assert_eq!(
            client.get_status(&String::from_str(&env, "prop-002")),
            Some(String::from_str(&env, "paid"))
        );

        client.update_status(
            &admin,
            &String::from_str(&env, "prop-002"),
            &String::from_str(&env, "completed"),
        );
        let completed = client
            .get_proposal(&String::from_str(&env, "prop-002"))
            .unwrap();
        assert_eq!(completed.status, ProposalStatus::Completed);
        assert_eq!(
            client.get_proposal_status(&String::from_str(&env, "prop-002")),
            Some(ProposalStatus::Completed)
        );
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
        assert_eq!(saved.status, ProposalStatus::Pending);
    }

    fn setup_proposal<'a>(
        env: &'a Env,
        admin: &Address,
        id: &str,
    ) -> ProposalRegistryClient<'a> {
        let contract_id = env.register(ProposalRegistry, (admin,));
        let client = ProposalRegistryClient::new(env, &contract_id);
        client.store_proposal(
            admin,
            &String::from_str(env, id),
            &String::from_str(env, "proposal-client-ref"),
            &Bytes::from_slice(env, &[1; 32]),
            &1,
        );
        client
    }

    #[test]
    fn valid_transitions_and_rejected_path() {
        let env = Env::default();
        env.mock_all_auths();
        let admin = Address::generate(&env);

        let accepted = setup_proposal(&env, &admin, "lifecycle-accepted");
        accepted.update_status(
            &admin,
            &String::from_str(&env, "lifecycle-accepted"),
            &String::from_str(&env, "accepted"),
        );
        accepted.update_status(
            &admin,
            &String::from_str(&env, "lifecycle-accepted"),
            &String::from_str(&env, "rejected"),
        );
        assert_eq!(
            accepted.get_proposal_status(&String::from_str(&env, "lifecycle-accepted")),
            Some(ProposalStatus::Rejected)
        );

        let rejected_from_pending = setup_proposal(&env, &admin, "lifecycle-rejected");
        rejected_from_pending.update_status(
            &admin,
            &String::from_str(&env, "lifecycle-rejected"),
            &String::from_str(&env, "rejected"),
        );
        assert_eq!(
            rejected_from_pending.get_status(&String::from_str(&env, "lifecycle-rejected")),
            Some(String::from_str(&env, "rejected"))
        );
    }

    #[test]
    fn invalid_status_transitions_are_rejected() {
        let env = Env::default();
        env.mock_all_auths();
        let admin = Address::generate(&env);

        // pending -> paid / completed / pending are invalid.
        for (name, target) in [
            ("pending-to-paid", "paid"),
            ("pending-to-completed", "completed"),
            ("pending-to-pending", "pending"),
        ] {
            let id = String::from_str(&env, name);
            let client = setup_proposal(&env, &admin, name);
            assert!(client
                .try_update_status(&admin, &id, &String::from_str(&env, target))
                .is_err());
            assert_eq!(client.get_proposal_status(&id), Some(ProposalStatus::Pending));
        }

        // accepted -> completed / accepted are invalid; accepted -> paid is valid.
        let accepted_id = String::from_str(&env, "accepted-invalid");
        let accepted = setup_proposal(&env, &admin, "accepted-invalid");
        accepted.update_status(
            &admin,
            &accepted_id,
            &String::from_str(&env, "accepted"),
        );
        for target in ["completed", "pending", "accepted"] {
            assert!(accepted
                .try_update_status(&admin, &accepted_id, &String::from_str(&env, target))
                .is_err());
            assert_eq!(
                accepted.get_proposal_status(&accepted_id),
                Some(ProposalStatus::Accepted)
            );
        }

        // paid -> accepted / rejected / paid are invalid.
        let paid_id = String::from_str(&env, "paid-invalid");
        let paid = setup_proposal(&env, &admin, "paid-invalid");
        paid.update_status(&admin, &paid_id, &String::from_str(&env, "accepted"));
        paid.update_status(&admin, &paid_id, &String::from_str(&env, "paid"));
        for target in ["accepted", "rejected", "pending", "paid"] {
            assert!(paid
                .try_update_status(&admin, &paid_id, &String::from_str(&env, target))
                .is_err());
            assert_eq!(
                paid.get_proposal_status(&paid_id),
                Some(ProposalStatus::Paid)
            );
        }

        // rejected -> accepted is invalid.
        let rejected_id = String::from_str(&env, "rejected-invalid");
        let rejected = setup_proposal(&env, &admin, "rejected-invalid");
        rejected.update_status(&admin, &rejected_id, &String::from_str(&env, "rejected"));
        assert!(rejected
            .try_update_status(&admin, &rejected_id, &String::from_str(&env, "accepted"))
            .is_err());
        assert_eq!(
            rejected.get_proposal_status(&rejected_id),
            Some(ProposalStatus::Rejected)
        );

        // completed -> accepted / paid / completed are invalid.
        let completed_id = String::from_str(&env, "completed-invalid");
        let completed = setup_proposal(&env, &admin, "completed-invalid");
        completed.update_status(&admin, &completed_id, &String::from_str(&env, "accepted"));
        completed.update_status(&admin, &completed_id, &String::from_str(&env, "paid"));
        completed.update_status(
            &admin,
            &completed_id,
            &String::from_str(&env, "completed"),
        );
        for target in ["accepted", "paid", "pending", "rejected"] {
            assert!(completed
                .try_update_status(&admin, &completed_id, &String::from_str(&env, target))
                .is_err());
            assert_eq!(
                completed.get_proposal_status(&completed_id),
                Some(ProposalStatus::Completed)
            );
        }
    }

    #[test]
    fn unknown_status_values_are_rejected() {
        let env = Env::default();
        env.mock_all_auths();
        let admin = Address::generate(&env);
        let id = String::from_str(&env, "unknown-status");
        let client = setup_proposal(&env, &admin, "unknown-status");

        for value in ["", "bogus", "PENDING", "Accepted", "in progress"] {
            assert!(client
                .try_update_status(&admin, &id, &String::from_str(&env, value))
                .is_err());
            assert_eq!(client.get_proposal_status(&id), Some(ProposalStatus::Pending));
        }
    }

    #[test]
    fn contract_metadata_reports_name_and_semver() {
        let env = Env::default();
        env.mock_all_auths();
        let admin = Address::generate(&env);
        let client = setup_proposal(&env, &admin, "meta-proposal");

        assert_eq!(
            client.contract_version(),
            String::from_str(&env, "1.0.0")
        );
        let info = client.contract_info();
        assert_eq!(info.name, String::from_str(&env, "proposal_registry"));
        assert_eq!(info.version, String::from_str(&env, "1.0.0"));
    }
}
