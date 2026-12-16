use super::*;
use soroban_sdk::{
    testutils::{Address as _, Ledger},
    token::StellarAssetClient,
};

struct Fixture {
    env: Env,
    payer: Address,
    recipient: Address,
    id: BytesN<32>,
    contract: Address,
    asset: Address,
}

impl Fixture {
    fn new() -> Self {
        let env = Env::default();
        env.mock_all_auths();
        let payer = Address::generate(&env);
        let recipient = Address::generate(&env);
        let admin = Address::generate(&env);
        let asset = env.register_stellar_asset_contract_v2(admin).address();
        let contract = env.register(RetryProof, (&asset,));
        StellarAssetClient::new(&env, &asset).mint(&payer, &100);
        let id = BytesN::from_array(&env, &[42; 32]);
        Self {
            env,
            payer,
            recipient,
            id,
            contract,
            asset,
        }
    }
    fn client(&self) -> RetryProofClient<'_> {
        RetryProofClient::new(&self.env, &self.contract)
    }
    fn balance(&self, who: &Address) -> i128 {
        token::Client::new(&self.env, &self.asset).balance(who)
    }
}

#[test]
fn replay_returns_original_ledger_and_transfers_once() {
    let f = Fixture::new();
    let c = f.client();
    assert_eq!(c.asset(), f.asset);
    f.env.ledger().set_sequence_number(11);
    let r = c.pay(&f.payer, &f.id, &f.recipient, &30);
    assert_eq!(r.ledger, 11);
    f.env.ledger().set_sequence_number(35);
    for _ in 0..3 {
        assert_eq!(c.pay(&f.payer, &f.id, &f.recipient, &30), r);
    }
    assert_eq!(c.receipt(&f.payer, &f.id), Some(r));
    assert_eq!(f.balance(&f.payer), 70);
    assert_eq!(f.balance(&f.recipient), 30);
}

#[test]
fn immutable_terms() {
    let f = Fixture::new();
    let c = f.client();
    let original = c.pay(&f.payer, &f.id, &f.recipient, &30);
    let other = Address::generate(&f.env);
    for (dest, amount) in [(&other, 30), (&f.recipient, 31)] {
        assert_eq!(
            c.try_pay(&f.payer, &f.id, dest, &amount),
            Err(Ok(PayError::Conflict))
        );
    }
    assert_eq!(c.receipt(&f.payer, &f.id), Some(original));
    assert_eq!(f.balance(&other), 0);
    assert_eq!(f.balance(&f.payer), 70);
}

#[test]
fn payer_and_id_isolation() {
    let f = Fixture::new();
    let c = f.client();
    let other = Address::generate(&f.env);
    StellarAssetClient::new(&f.env, &f.asset).mint(&other, &100);
    c.pay(&f.payer, &f.id, &f.recipient, &15);
    c.pay(&other, &f.id, &f.recipient, &20);
    c.pay(
        &f.payer,
        &BytesN::from_array(&f.env, &[2; 32]),
        &f.recipient,
        &15,
    );
    assert_eq!(f.balance(&f.recipient), 50);
}

#[test]
fn bad_input_never_creates_receipt() {
    let f = Fixture::new();
    let c = f.client();
    for n in [0, -1, i64::MAX as i128 + 1] {
        assert_eq!(
            c.try_pay(&f.payer, &f.id, &f.recipient, &n),
            Err(Ok(PayError::InvalidAmount))
        );
    }
    assert_eq!(
        c.try_pay(&f.payer, &f.id, &f.payer, &1),
        Err(Ok(PayError::SelfPayment))
    );
    assert!(c.receipt(&f.payer, &f.id).is_none());
}

#[test]
fn failed_transfer_can_be_retried_after_funding() {
    let f = Fixture::new();
    let c = f.client();
    assert!(c.try_pay(&f.payer, &f.id, &f.recipient, &101).is_err());
    assert!(c.receipt(&f.payer, &f.id).is_none());
    assert_eq!(f.balance(&f.recipient), 0);
    StellarAssetClient::new(&f.env, &f.asset).mint(&f.payer, &1);
    c.pay(&f.payer, &f.id, &f.recipient, &101);
    assert_eq!(f.balance(&f.recipient), 101);
}

#[test]
fn unauthorized_call_fails() {
    let f = Fixture::new();
    f.env.set_auths(&[]);
    assert!(f
        .client()
        .try_pay(&f.payer, &f.id, &f.recipient, &1)
        .is_err());
    assert!(f.client().receipt(&f.payer, &f.id).is_none());
    assert_eq!(f.balance(&f.recipient), 0);
}

#[test]
fn first_successful_writer_wins_in_either_ledger_order() {
    // Cover both serialization orders for two workers that saw an empty key.
    for (first, second) in [(7, 11), (11, 7)] {
        let f = Fixture::new();
        let c = f.client();
        for _ in 0..2 {
            assert!(c.receipt(&f.payer, &f.id).is_none());
        }
        let won = c.pay(&f.payer, &f.id, &f.recipient, &first);
        assert_eq!(
            c.try_pay(&f.payer, &f.id, &f.recipient, &second),
            Err(Ok(PayError::Conflict))
        );
        assert_eq!(c.pay(&f.payer, &f.id, &f.recipient, &first), won);
        assert_eq!(f.balance(&f.recipient), first);
        assert_eq!(f.balance(&f.payer), 100 - first);
    }
}

#[test]
fn replay_still_needs_authorization() {
    let f = Fixture::new();
    let c = f.client();
    let first = c.pay(&f.payer, &f.id, &f.recipient, &5);
    f.env.set_auths(&[]);
    assert!(c.try_pay(&f.payer, &f.id, &f.recipient, &5).is_err());
    assert_eq!(c.receipt(&f.payer, &f.id), Some(first));
    assert_eq!(f.balance(&f.recipient), 5);
}
