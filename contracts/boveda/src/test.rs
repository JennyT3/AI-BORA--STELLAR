#![cfg(test)]
extern crate std;
use super::*;
use soroban_sdk::{testutils::Address as _, token::StellarAssetClient, Bytes, Env};

const AMOUNT: i128 = 55_550_000_000;

fn setup() -> (Env, BoveDaClients, Address) {
    let env = Env::default();
    env.mock_all_auths();
    let admin = Address::generate(&env);
    let sac = env.register_stellar_asset_contract_v2(admin.clone());
    let token_addr = sac.address();
    StellarAssetClient::new(&env, &token_addr).mint(&admin, &(AMOUNT * 2));
    let id = env.register(Boveda, ());
    let client = BovedaClient::new(&env, &id);
    // "open sesame" is 11 bytes, but MIN_CODE_LEN is 16 — use a 16-byte code in setup.
    let code = b"open sesame keys";
    let hash: BytesN<32> = env.crypto().sha256(&Bytes::from_slice(&env, code)).into();
    client.init(&admin, &token_addr, &hash, &AMOUNT);
    (env.clone(), BoveDaClients { id, token: token_addr }, admin)
}

struct BoveDaClients { id: Address, token: Address }

#[test]
fn wrong_code_fails_and_balance_stays() {
    let (env, c, _) = setup();
    let client = BovedaClient::new(&env, &c.id);
    let user = Address::generate(&env);
    let r = client.try_claim(&user, &Bytes::from_slice(&env, b"Open Sesame keys"));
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
    let got = client.claim(&user, &Bytes::from_slice(&env, b"open sesame keys"));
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
    client.claim(&u1, &Bytes::from_slice(&env, b"open sesame keys"));
    assert!(client.try_claim(&u2, &Bytes::from_slice(&env, b"open sesame keys")).is_err());
    assert_eq!(token::Client::new(&env, &c.token).balance(&u2), 0);
}

#[test]
fn double_init_fails() {
    let (env, c, admin) = setup();
    let client = BovedaClient::new(&env, &c.id);
    let hash: BytesN<32> = env.crypto().sha256(&Bytes::from_slice(&env, b"x123456789012345")).into();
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
    assert!(client.try_claim(&user, &Bytes::from_slice(&env, b"open sesame keys")).is_err());
}

#[test]
fn admin_can_extend_ttl() {
    let (env, c, admin) = setup();
    let client = BovedaClient::new(&env, &c.id);
    // Should succeed without panicking.
    client.extend_ttl_vault(&admin);
    assert!(!client.is_claimed());
}
