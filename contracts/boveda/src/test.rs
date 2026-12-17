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
    let hash: BytesN<32> = env.crypto().sha256(&Bytes::from_slice(&env, b"open sesame")).into();
    client.init(&admin, &token_addr, &hash, &AMOUNT);
    (env.clone(), BoveDaClients { id, token: token_addr }, admin)
}

struct BoveDaClients { id: Address, token: Address }

#[test]
fn wrong_code_fails_and_balance_stays() {
    let (env, c, _) = setup();
    let client = BovedaClient::new(&env, &c.id);
    let user = Address::generate(&env);
    let r = client.try_claim(&user, &Bytes::from_slice(&env, b"Open Sesame"));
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
    let got = client.claim(&user, &Bytes::from_slice(&env, b"open sesame"));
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
    client.claim(&u1, &Bytes::from_slice(&env, b"open sesame"));
    assert!(client.try_claim(&u2, &Bytes::from_slice(&env, b"open sesame")).is_err());
    assert_eq!(token::Client::new(&env, &c.token).balance(&u2), 0);
}

#[test]
fn double_init_fails() {
    let (env, c, admin) = setup();
    let client = BovedaClient::new(&env, &c.id);
    let hash: BytesN<32> = env.crypto().sha256(&Bytes::from_slice(&env, b"x")).into();
    assert!(client.try_init(&admin, &c.token, &hash, &1).is_err());
}
