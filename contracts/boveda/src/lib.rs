#![no_std]
//! Bóveda AI BORA: holds a fixed amount of a token (native XLM) and releases it
//! once, to whoever presents the code whose SHA-256 matches the stored hash.
use soroban_sdk::{contract, contracterror, contractimpl, contracttype, panic_with_error, token, Address, Bytes, BytesN, Env};

const TTL_THRESHOLD: u32 = 100_000;
const TTL_EXTEND: u32 = 500_000;

#[contracttype]
#[derive(Clone)]
enum DataKey {
    Admin,
    Token,
    CodeHash,
    Amount,
    Claimed,
}

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum VaultError {
    AlreadyInitialized = 1,
    NotInitialized = 2,
    InvalidAmount = 3,
    AlreadyClaimed = 4,
    WrongCode = 5,
}

#[contract]
pub struct Boveda;

fn bump(env: &Env) {
    env.storage().instance().extend_ttl(TTL_THRESHOLD, TTL_EXTEND);
}

fn get_token(env: &Env) -> Address {
    env.storage()
        .instance()
        .get(&DataKey::Token)
        .unwrap_or_else(|| panic_with_error!(env, VaultError::NotInitialized))
}

#[contractimpl]
impl Boveda {
    /// Locks `amount` of `token` from `admin` into the vault.
    pub fn init(env: Env, admin: Address, token: Address, code_hash: BytesN<32>, amount: i128) {
        admin.require_auth();
        let st = env.storage().instance();
        if st.has(&DataKey::Token) {
            panic_with_error!(&env, VaultError::AlreadyInitialized);
        }
        if amount <= 0 {
            panic_with_error!(&env, VaultError::InvalidAmount);
        }
        token::Client::new(&env, &token).transfer(&admin, &env.current_contract_address(), &amount);
        st.set(&DataKey::Admin, &admin);
        st.set(&DataKey::Token, &token);
        st.set(&DataKey::CodeHash, &code_hash);
        st.set(&DataKey::Amount, &amount);
        st.set(&DataKey::Claimed, &false);
        bump(&env);
    }

    /// Releases the whole vault to `recipient` if sha256(code) matches.
    pub fn claim(env: Env, recipient: Address, code: Bytes) -> i128 {
        recipient.require_auth();
        let st = env.storage().instance();
        let token = get_token(&env);
        let claimed: bool = st.get(&DataKey::Claimed).unwrap_or(false);
        if claimed {
            panic_with_error!(&env, VaultError::AlreadyClaimed);
        }
        let expected: BytesN<32> = st.get(&DataKey::CodeHash).unwrap();
        let got: BytesN<32> = env.crypto().sha256(&code).into();
        if got != expected {
            panic_with_error!(&env, VaultError::WrongCode);
        }
        let amount: i128 = st.get(&DataKey::Amount).unwrap();
        st.set(&DataKey::Claimed, &true);
        token::Client::new(&env, &token).transfer(&env.current_contract_address(), &recipient, &amount);
        bump(&env);
        amount
    }

    pub fn balance(env: Env) -> i128 {
        let token = get_token(&env);
        token::Client::new(&env, &token).balance(&env.current_contract_address())
    }

    pub fn is_claimed(env: Env) -> bool {
        env.storage().instance().get(&DataKey::Claimed).unwrap_or(false)
    }

    pub fn vault_amount(env: Env) -> i128 {
        env.storage().instance().get(&DataKey::Amount).unwrap_or(0)
    }
}

#[cfg(test)]
mod test;
