#![no_std]
use soroban_sdk::{contract, contracterror, contractimpl, contracttype, panic_with_error, token, Address, Bytes, BytesN, Env};

const TTL_THRESHOLD: u32 = 100_000;
const TTL_EXTEND: u32 = 500_000;
/// Minimum length of the on-chain secret (bytes). The claim preimage MUST be a
/// high-entropy CSPRNG voucher (e.g. 32 random bytes encoded as 43 base64url
/// characters), never a low-entropy human access code.
const MIN_CODE_LEN: u32 = 32;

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
    CodeTooShort = 6,
}

#[contract]
pub struct Boveda;

fn bump(env: &Env) {
    env.storage().instance().extend_ttl(TTL_THRESHOLD, TTL_EXTEND);
}

fn require_admin(env: &Env, caller: &Address) {
    let admin: Address = env
        .storage()
        .instance()
        .get(&DataKey::Admin)
        .unwrap_or_else(|| panic_with_error!(env, VaultError::NotInitialized));
    if &admin != caller {
        panic_with_error!(env, VaultError::NotInitialized);
    }
    caller.require_auth();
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
    /// `code_hash` must be sha256(voucher) where `voucher` is a high-entropy
    /// CSPRNG secret; human access codes are verified off-chain.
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

    /// Releases the whole vault to `recipient` if sha256(voucher) matches.
    /// The preimage must be at least MIN_CODE_LEN (32) bytes so the public
    /// on-chain hash cannot be brute-forced offline.
    pub fn claim(env: Env, recipient: Address, code: Bytes) -> i128 {
        recipient.require_auth();
        if code.len() < MIN_CODE_LEN {
            panic_with_error!(&env, VaultError::CodeTooShort);
        }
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

    /// Admin can cancel an unclaimed vault and recover the locked tokens.
    pub fn cancel(env: Env, admin: Address) -> i128 {
        require_admin(&env, &admin);
        let st = env.storage().instance();
        let claimed: bool = st.get(&DataKey::Claimed).unwrap_or(false);
        if claimed {
            panic_with_error!(&env, VaultError::AlreadyClaimed);
        }
        let token = get_token(&env);
        let amount: i128 = st.get(&DataKey::Amount).unwrap();
        st.set(&DataKey::Claimed, &true);
        token::Client::new(&env, &token).transfer(&env.current_contract_address(), &admin, &amount);
        bump(&env);
        amount
    }

    /// Admin can extend the vault TTL to prevent expiry before it is claimed.
    pub fn extend_ttl_vault(env: Env, admin: Address) {
        require_admin(&env, &admin);
        bump(&env);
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
