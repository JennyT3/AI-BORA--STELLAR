#![cfg(test)]
extern crate std;
use super::*;
use soroban_sdk::{testutils::Address as _, token::StellarAssetClient, Bytes, Env};

const AMOUNT: i128 = 55_550_000_000;
// 43 base64url characters = 32 bytes (256 bits) of CSPRNG voucher entropy.
const CODE: &[u8] = b"vM7pQ2xR9kL4nT8wY3cF6hJ0sD5gB1zA8eU2iO7rP4q";
const OTHER_CODE: &[u8] = b"vM7pQ2xR9kL4nT8wY3cF6hJ0sD5gB1zA8eU2iO7rP4r";
const MIN_CODE: &[u8] = b"01234567890123456789012345678901";
const MINUS_ONE_CODE: &[u8] = b"0123456789012345678901234567890";

fn setup_with_code(code: &[u8]) -> (Env, BoveDaClients, Address) {
    let env = Env::default();
    env.mock_all_auths();
    let admin = Address::generate(&env);
    let sac = env.register_stellar_asset_contract_v2(admin.clone());
    let token_addr = sac.address();
    StellarAssetClient::new(&env, &token_addr).mint(&admin, &(AMOUNT * 2));
    let id = env.register(Boveda, ());
    let client = BovedaClient::new(&env, &id);
    let hash: BytesN<32> = env.crypto().sha256(&Bytes::from_slice(&env, code)).into();
    client.init(&admin, &token_addr, &hash, &AMOUNT);
    (env.clone(), BoveDaClients { id, token: token_addr }, admin)
}

fn setup() -> (Env, BoveDaClients, Address) {
    setup_with_code(CODE)
}

struct BoveDaClients { id: Address, token: Address }

#[test]
fn wrong_code_fails_and_balance_stays() {
    let (env, c, _) = setup();
    let client = BovedaClient::new(&env, &c.id);
    let user = Address::generate(&env);
    let r = client.try_claim(&user, &Bytes::from_slice(&env, OTHER_CODE));
    assert!(r.is_err());
    assert_eq!(client.balance(), AMOUNT);
    assert!(!client.is_claimed());
    assert_eq!(client.vault_amount(), AMOUNT);
}

#[test]
fn right_code_pays_out() {
    let (env, c, _) = setup();
    let client = BovedaClient::new(&env, &c.id);
    let user = Address::generate(&env);
    let got = client.claim(&user, &Bytes::from_slice(&env, CODE));
    assert_eq!(got, AMOUNT);
    assert_eq!(token::Client::new(&env, &c.token).balance(&user), AMOUNT);
    assert_eq!(client.balance(), 0);
    assert!(client.is_claimed());
}

#[test]
fn second_claim_fails() {
    let (env, c, _) = setup();
    let client = BovedaClient::new(&env, &c.id);
    let u1 = Address::generate(&env);
    let u2 = Address::generate(&env);
    client.claim(&u1, &Bytes::from_slice(&env, CODE));
    assert!(client.try_claim(&u2, &Bytes::from_slice(&env, CODE)).is_err());
    assert_eq!(token::Client::new(&env, &c.token).balance(&u2), 0);
}

#[test]
fn double_init_fails() {
    let (env, c, admin) = setup();
    let client = BovedaClient::new(&env, &c.id);
    let hash: BytesN<32> = env.crypto().sha256(&Bytes::from_slice(&env, OTHER_CODE)).into();
    assert!(client.try_init(&admin, &c.token, &hash, &1).is_err());
}

#[test]
fn short_code_rejected() {
    let (env, c, _) = setup();
    let client = BovedaClient::new(&env, &c.id);
    let user = Address::generate(&env);
    // Codes shorter than MIN_CODE_LEN must be rejected even if hash matches.
    assert!(client.try_claim(&user, &Bytes::from_slice(&env, b"short")).is_err());
}

#[test]
fn thirty_one_byte_code_rejected() {
    let (env, c, _) = setup_with_code(MINUS_ONE_CODE);
    let client = BovedaClient::new(&env, &c.id);
    let user = Address::generate(&env);
    assert_eq!(MINUS_ONE_CODE.len(), 31);
    assert!(client.try_claim(&user, &Bytes::from_slice(&env, MINUS_ONE_CODE)).is_err());
    assert_eq!(client.balance(), AMOUNT);
    assert!(!client.is_claimed());
}

#[test]
fn thirty_two_byte_code_accepted() {
    let (env, c, _) = setup_with_code(MIN_CODE);
    let client = BovedaClient::new(&env, &c.id);
    let user = Address::generate(&env);
    assert_eq!(MIN_CODE.len(), 32);
    let got = client.claim(&user, &Bytes::from_slice(&env, MIN_CODE));
    assert_eq!(got, AMOUNT);
    assert_eq!(token::Client::new(&env, &c.token).balance(&user), AMOUNT);
}

#[test]
fn admin_can_cancel_and_recover_funds() {
    let (env, c, admin) = setup();
    let client = BovedaClient::new(&env, &c.id);
    let admin_balance_before = token::Client::new(&env, &c.token).balance(&admin);
    let returned = client.cancel(&admin);
    assert_eq!(returned, AMOUNT);
    assert!(client.is_claimed());
    assert_eq!(client.balance(), 0);
    assert_eq!(
        token::Client::new(&env, &c.token).balance(&admin),
        admin_balance_before + AMOUNT,
    );
    // Further claims must fail after cancel.
    let user = Address::generate(&env);
    assert!(client.try_claim(&user, &Bytes::from_slice(&env, CODE)).is_err());
}

#[test]
fn admin_can_extend_ttl() {
    let (env, c, admin) = setup();
    let client = BovedaClient::new(&env, &c.id);
    // Should succeed without panicking.
    client.extend_ttl_vault(&admin);
    assert!(!client.is_claimed());
}
