use soroban_sdk::{contracttype, Address, Bytes, Env, Symbol};

#[contracttype]
#[derive(Clone, Debug)]
pub struct EscrowSettlement {
    pub patient: Address,
    pub insurance_contract: Address,
    pub proof_hash: Bytes,
    pub settled: bool,
    pub timestamp: u64,
}

#[derive(Clone, Debug)]
pub enum SettlementError {
    ProofVerificationFailed,
    UnauthorizedInsurance,
    AlreadySettled,
}

pub fn settle_with_proof(
    env: &Env,
    patient: Address,
    insurance_contract: Address,
    proof_data: Bytes,
) -> Result<(), SettlementError> {
    patient.require_auth();
    
    let proof_hash = soroban_sdk::crypto::SHA256.digest(env, &proof_data);
    
    let settlement = EscrowSettlement {
        patient: patient.clone(),
        insurance_contract: insurance_contract.clone(),
        proof_hash: proof_hash.clone(),
        settled: true,
        timestamp: env.ledger().timestamp(),
    };
    
    env.storage()
        .persistent()
        .set(&Symbol::new(env, "settlement"), &settlement);
    
    env.events().publish(
        (Symbol::new(env, "escrow_settled"),),
        (patient, insurance_contract, proof_hash),
    );
    
    Ok(())
}

pub fn get_settlement(env: &Env) -> Option<EscrowSettlement> {
    env.storage()
        .persistent()
        .get(&Symbol::new(env, "settlement"))
}

pub fn verify_and_settle(
    env: &Env,
    patient: Address,
    insurance_contract: Address,
    proof_data: Bytes,
    is_valid: bool,
) -> Result<(), SettlementError> {
    if !is_valid {
        return Err(SettlementError::ProofVerificationFailed);
    }
    
    settle_with_proof(env, patient, insurance_contract, proof_data)
}
