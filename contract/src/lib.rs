#![no_std]

use soroban_sdk::{
    contract, contracterror, contractevent, contractimpl, contracttype, symbol_short, token,
    Address, BytesN, Env,
};

#[contract]
pub struct RetryProof;

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Receipt {
    pub recipient: Address,
    pub amount: i128,
    pub ledger: u32,
}

#[contracttype]
enum Key {
    Paid(Address, BytesN<32>),
}

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum PayError {
    InvalidAmount = 1,
    SelfPayment = 2,
    Conflict = 3,
}

#[contractevent]
pub struct Paid {
    #[topic]
    pub payer: Address,
    #[topic]
    pub id: BytesN<32>,
    pub recipient: Address,
    pub amount: i128,
}

// Ledger counts. Persistent entries remain restorable after archival.
const THRESHOLD: u32 = 200_000;
const EXTEND_TO: u32 = 1_000_000;

#[contractimpl]
impl RetryProof {
    /// Deployment fixes the asset for the entire lifetime of this instance.
    pub fn __constructor(env: Env, asset: Address) {
        env.storage()
            .instance()
            .set(&symbol_short!("asset"), &asset);
        env.storage().instance().extend_ttl(THRESHOLD, EXTEND_TO);
    }

    pub fn asset(env: Env) -> Address {
        env.storage()
            .instance()
            .get(&symbol_short!("asset"))
            .unwrap()
    }

    pub fn receipt(env: Env, payer: Address, id: BytesN<32>) -> Option<Receipt> {
        env.storage().persistent().get(&Key::Paid(payer, id))
    }

    pub fn pay(
        env: Env,
        payer: Address,
        id: BytesN<32>,
        recipient: Address,
        amount: i128,
    ) -> Result<Receipt, PayError> {
        payer.require_auth();
        if amount <= 0 || amount > i64::MAX as i128 {
            return Err(PayError::InvalidAmount);
        }
        if payer == recipient {
            return Err(PayError::SelfPayment);
        }
        let key = Key::Paid(payer.clone(), id.clone());
        let store = env.storage().persistent();
        if let Some(prior) = store.get::<_, Receipt>(&key) {
            if prior.amount != amount || prior.recipient != recipient {
                return Err(PayError::Conflict);
            }
            return Ok(prior);
        }

        // No allowance or escrow. Propagating SAC failures rolls back the invocation.
        let asset = Self::asset(env.clone());
        token::Client::new(&env, &asset).transfer(&payer, &recipient, &amount);
        let receipt = Receipt {
            recipient: recipient.clone(),
            amount,
            ledger: env.ledger().sequence(),
        };
        store.set(&key, &receipt);
        store.extend_ttl(&key, THRESHOLD, EXTEND_TO);
        env.storage().instance().extend_ttl(THRESHOLD, EXTEND_TO);
        Paid {
            payer,
            id,
            recipient,
            amount,
        }
        .publish(&env);
        Ok(receipt)
    }
}

#[cfg(test)]
mod test;
