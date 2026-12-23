#![no_std]

//! On-chain Groth16 verifier for Heliora circuits.

use soroban_sdk::{
    contract, contracterror, contractimpl, contracttype,
    crypto::bn254::{Bn254G1Affine, Bn254G2Affine, Fr as Bn254Fr},
    Address, Bytes, BytesN, Env, String, Vec, U256,
};

pub const G1_SIZE: usize = 64;
pub const G2_SIZE: usize = 128;
pub const MAX_BATCH_SIZE: u32 = 16;
pub const MAX_CIRCUIT_ID_LEN: u32 = 32;
pub const DEFAULT_TIMELOCK: u32 = 100;
pub const MAX_TIMELOCK: u32 = 2_000_000;

#[contracttype]
#[derive(Clone)]
pub struct Groth16Proof {
    pub a: BytesN<64>,
    pub b: BytesN<128>,
    pub c: BytesN<64>,
}

#[contracttype]
#[derive(Clone)]
pub struct VerificationKey {
    pub alpha: BytesN<64>,
    pub beta: BytesN<128>,
    pub gamma: BytesN<128>,
    pub delta: BytesN<128>,
    pub ic: Vec<BytesN<64>>,
}

#[contracttype]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum CircuitStatus {
    Active = 1,
    Deprecated = 2,
}

#[contracttype]
#[derive(Clone)]
pub struct RegistryEntry {
    pub key: VerificationKey,
    pub digest: BytesN<32>,
    pub status: CircuitStatus,
}

#[contracttype]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum ProposalStatus {
    Pending = 1,
    Queued = 2,
    Executed = 3,
    Cancelled = 4,
}

#[contracttype]
#[derive(Clone)]
pub struct KeyProposal {
    pub id: u64,
    pub circuit_id: String,
    pub key: VerificationKey,
    pub key_digest: BytesN<32>,
    pub proposer: Address,
    pub proposed_sequence: u32,
    pub executable_sequence: u32,
    pub status: ProposalStatus,
}

#[contracttype]
pub enum DataKey {
    Governance,
    Timelock,
    NextProposal,
    VerificationKey,
    Circuit(String),
    Proposal(u64),
}

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum Error {
    NotInitialized = 1,
    MalformedVerificationKey = 2,
    MalformedSignals = 3,
    IdentityPoint = 4,
    ProofRejected = 5,
    EmptyBatch = 6,
    BatchSizeExceeded = 7,
    BatchCountMismatch = 8,
    InvalidCircuitId = 9,
    UnknownCircuit = 10,
    DeprecatedCircuit = 11,
    InvalidTimelock = 12,
    ProposalNotFound = 13,
    InvalidProposalStatus = 14,
    TimelockNotElapsed = 15,
    ProposalConflict = 16,
    SequenceOverflow = 17,
}

#[contract]
pub struct ZkVerifier;

#[contractimpl]
impl ZkVerifier {
    pub fn __constructor(
        env: Env,
        governance: Address,
        verification_key: VerificationKey,
    ) -> Result<(), Error> {
        validate_verification_key(&verification_key)?;
        let age_circuit = String::from_str(&env, "age_eligibility_v1");
        let digest = verification_key_digest(&env, &age_circuit, &verification_key);
        let entry = RegistryEntry {
            key: verification_key.clone(),
            digest: digest.clone(),
            status: CircuitStatus::Active,
        };

        env.storage()
            .instance()
            .set(&DataKey::Governance, &governance);
        env.storage()
            .instance()
            .set(&DataKey::Timelock, &DEFAULT_TIMELOCK);
        env.storage().instance().set(&DataKey::NextProposal, &1u64);
        env.storage()
            .instance()
            .set(&DataKey::VerificationKey, &verification_key);
        env.storage()
            .instance()
            .set(&DataKey::Circuit(age_circuit), &entry);
        Ok(())
    }

    pub fn configure_timelock(env: Env, timelock: u32) -> Result<(), Error> {
        let governance: Address = env
            .storage()
            .instance()
            .get(&DataKey::Governance)
            .ok_or(Error::NotInitialized)?;
        governance.require_auth();
        if timelock == 0 || timelock > MAX_TIMELOCK {
            return Err(Error::InvalidTimelock);
        }
        env.storage().instance().set(&DataKey::Timelock, &timelock);
        Ok(())
    }

    pub fn propose_verification_key_update(
        env: Env,
        circuit_id: String,
        verification_key: VerificationKey,
    ) -> Result<u64, Error> {
        let governance: Address = env
            .storage()
            .instance()
            .get(&DataKey::Governance)
            .ok_or(Error::NotInitialized)?;
        governance.require_auth();
        validate_circuit_id(&env, &circuit_id)?;
        validate_verification_key(&verification_key)?;

        if let Some(existing) = registry_entry(&env, &circuit_id) {
            if existing.status == CircuitStatus::Deprecated {
                return Err(Error::DeprecatedCircuit);
            }
        }

        let mut id: u64 = env
            .storage()
            .instance()
            .get(&DataKey::NextProposal)
            .ok_or(Error::NotInitialized)?;
        if id > 1 {
            for existing_id in 1..id {
                if let Some(existing) = env
                    .storage()
                    .instance()
                    .get::<DataKey, KeyProposal>(&DataKey::Proposal(existing_id))
                {
                    if existing.circuit_id == circuit_id
                        && (existing.status == ProposalStatus::Pending
                            || existing.status == ProposalStatus::Queued)
                    {
                        return Err(Error::ProposalConflict);
                    }
                }
            }
        }
        id = id.checked_add(1).ok_or(Error::SequenceOverflow)?;

        let digest = verification_key_digest(&env, &circuit_id, &verification_key);
        let proposal = KeyProposal {
            id: id - 1,
            circuit_id: circuit_id.clone(),
            key: verification_key,
            key_digest: digest.clone(),
            proposer: governance,
            proposed_sequence: env.ledger().sequence(),
            executable_sequence: 0,
            status: ProposalStatus::Pending,
        };
        env.storage()
            .instance()
            .set(&DataKey::Proposal(proposal.id), &proposal);
        env.storage().instance().set(&DataKey::NextProposal, &id);

        env.events().publish(
            (soroban_sdk::Symbol::new(&env, "vk_propose"), circuit_id),
            (proposal.id, digest, proposal.proposed_sequence),
        );
        Ok(proposal.id)
    }

    pub fn queue_verification_key_update(env: Env, proposal_id: u64) -> Result<(), Error> {
        let governance: Address = env
            .storage()
            .instance()
            .get(&DataKey::Governance)
            .ok_or(Error::NotInitialized)?;
        governance.require_auth();

        let mut proposal: KeyProposal = env
            .storage()
            .instance()
            .get(&DataKey::Proposal(proposal_id))
            .ok_or(Error::ProposalNotFound)?;
        if proposal.status != ProposalStatus::Pending {
            return Err(Error::InvalidProposalStatus);
        }
        if let Some(existing) = registry_entry(&env, &proposal.circuit_id) {
            if existing.status == CircuitStatus::Deprecated {
                return Err(Error::DeprecatedCircuit);
            }
        }

        let timelock: u32 = env
            .storage()
            .instance()
            .get(&DataKey::Timelock)
            .ok_or(Error::NotInitialized)?;
        proposal.executable_sequence = env
            .ledger()
            .sequence()
            .checked_add(timelock)
            .ok_or(Error::SequenceOverflow)?;
        proposal.status = ProposalStatus::Queued;
        env.storage()
            .instance()
            .set(&DataKey::Proposal(proposal_id), &proposal);
        Ok(())
    }

    pub fn cancel_verification_key_update(env: Env, proposal_id: u64) -> Result<(), Error> {
        let governance: Address = env
            .storage()
            .instance()
            .get(&DataKey::Governance)
            .ok_or(Error::NotInitialized)?;
        governance.require_auth();

        let mut proposal: KeyProposal = env
            .storage()
            .instance()
            .get(&DataKey::Proposal(proposal_id))
            .ok_or(Error::ProposalNotFound)?;
        if proposal.status != ProposalStatus::Pending && proposal.status != ProposalStatus::Queued {
            return Err(Error::InvalidProposalStatus);
        }
        proposal.status = ProposalStatus::Cancelled;
        env.storage()
            .instance()
            .set(&DataKey::Proposal(proposal_id), &proposal);
        env.events().publish(
            (
                soroban_sdk::Symbol::new(&env, "vk_cancel"),
                proposal.circuit_id,
            ),
            (proposal.id, env.ledger().sequence()),
        );
        Ok(())
    }

    pub fn execute_verification_key_update(env: Env, proposal_id: u64) -> Result<(), Error> {
        let governance: Address = env
            .storage()
            .instance()
            .get(&DataKey::Governance)
            .ok_or(Error::NotInitialized)?;
        governance.require_auth();

        let mut proposal: KeyProposal = env
            .storage()
            .instance()
            .get(&DataKey::Proposal(proposal_id))
            .ok_or(Error::ProposalNotFound)?;
        if proposal.status == ProposalStatus::Executed
            || proposal.status == ProposalStatus::Cancelled
        {
            return Err(Error::InvalidProposalStatus);
        }
        if proposal.status != ProposalStatus::Queued {
            return Err(Error::InvalidProposalStatus);
        }
        if env.ledger().sequence() < proposal.executable_sequence {
            return Err(Error::TimelockNotElapsed);
        }
        if let Some(existing) = registry_entry(&env, &proposal.circuit_id) {
            if existing.status == CircuitStatus::Deprecated {
                return Err(Error::DeprecatedCircuit);
            }
        }

        let entry = RegistryEntry {
            key: proposal.key.clone(),
            digest: proposal.key_digest.clone(),
            status: CircuitStatus::Active,
        };
        env.storage()
            .instance()
            .set(&DataKey::Circuit(proposal.circuit_id.clone()), &entry);
        if proposal.circuit_id == String::from_str(&env, "age_eligibility_v1") {
            env.storage()
                .instance()
                .set(&DataKey::VerificationKey, &proposal.key);
        }
        proposal.status = ProposalStatus::Executed;
        env.storage()
            .instance()
            .set(&DataKey::Proposal(proposal_id), &proposal);
        env.events().publish(
            (
                soroban_sdk::Symbol::new(&env, "vk_active"),
                proposal.circuit_id,
            ),
            (proposal.id, proposal.key_digest, env.ledger().sequence()),
        );
        Ok(())
    }

    pub fn deprecate_circuit(env: Env, circuit_id: String) -> Result<(), Error> {
        let governance: Address = env
            .storage()
            .instance()
            .get(&DataKey::Governance)
            .ok_or(Error::NotInitialized)?;
        governance.require_auth();
        validate_circuit_id(&env, &circuit_id)?;
        let mut entry = registry_entry(&env, &circuit_id).ok_or(Error::UnknownCircuit)?;
        entry.status = CircuitStatus::Deprecated;
        env.storage()
            .instance()
            .set(&DataKey::Circuit(circuit_id), &entry);
        Ok(())
    }

    pub fn verify_age_proof(
        env: Env,
        proof: Groth16Proof,
        signals: Vec<U256>,
    ) -> Result<bool, Error> {
        let circuit_id = String::from_str(&env, "age_eligibility_v1");
        Self::verify(env, circuit_id, proof, signals)
    }

    pub fn verify(
        env: Env,
        circuit_id: String,
        proof: Groth16Proof,
        signals: Vec<U256>,
    ) -> Result<bool, Error> {
        validate_circuit_id(&env, &circuit_id)?;
        let entry = registry_entry(&env, &circuit_id).ok_or(Error::UnknownCircuit)?;
        if entry.status != CircuitStatus::Active {
            return Err(Error::DeprecatedCircuit);
        }
        verify_one(
            &env,
            &entry.key,
            &entry.digest,
            &circuit_id,
            &proof,
            &signals,
        )
    }

    pub fn verify_batch(
        env: Env,
        circuit_id: String,
        proofs: Vec<Groth16Proof>,
        public_inputs: Vec<Vec<U256>>,
    ) -> Result<bool, Error> {
        validate_circuit_id(&env, &circuit_id)?;
        if proofs.is_empty() {
            return Err(Error::EmptyBatch);
        }
        if proofs.len() > MAX_BATCH_SIZE {
            return Err(Error::BatchSizeExceeded);
        }
        if proofs.len() != public_inputs.len() {
            return Err(Error::BatchCountMismatch);
        }

        let entry = registry_entry(&env, &circuit_id).ok_or(Error::UnknownCircuit)?;
        if entry.status != CircuitStatus::Active {
            return Err(Error::DeprecatedCircuit);
        }

        let mut transcript = batch_transcript_base(&env, &circuit_id, &entry.digest, proofs.len());
        for i in 0..proofs.len() {
            let proof = proofs.get(i).ok_or(Error::ProofRejected)?;
            let signals = public_inputs.get(i).ok_or(Error::BatchCountMismatch)?;
            validate_single_shape(&env, &entry.key, &proof, &signals)?;
            append_proof(&mut transcript, &proof);
            append_signals(&mut transcript, &signals);
        }

        let mut g1s = Vec::new(&env);
        let mut g2s = Vec::new(&env);
        let mut sum_alpha = Bn254G1Affine::from_bytes(entry.key.alpha.clone());
        sum_alpha = sum_alpha * Bn254Fr::from_u256(U256::from_u32(&env, 0));
        let mut sum_vk_x = sum_alpha.clone();
        let mut sum_c = sum_alpha.clone();

        for i in 0..proofs.len() {
            let proof = proofs.get(i).ok_or(Error::ProofRejected)?;
            let signals = public_inputs.get(i).ok_or(Error::BatchCountMismatch)?;
            let challenge = batch_challenge(&env, &transcript, i, &proof, &signals);
            let vk_x = vk_x_for_signals(&env, &entry.key, &signals)?;

            let a = Bn254G1Affine::from_bytes(proof.a);
            let c = Bn254G1Affine::from_bytes(proof.c);
            validate_point_identity(&a, &c, &env)?;

            let scaled_a = a * challenge.clone();
            g1s.push_back(-scaled_a);
            g2s.push_back(Bn254G2Affine::from_bytes(proof.b));

            let alpha = Bn254G1Affine::from_bytes(entry.key.alpha.clone());
            sum_alpha = sum_alpha + alpha * challenge.clone();
            sum_vk_x = sum_vk_x + vk_x * challenge.clone();
            sum_c = sum_c + c * challenge;
        }

        g1s.push_back(sum_alpha);
        g2s.push_back(Bn254G2Affine::from_bytes(entry.key.beta));
        g1s.push_back(sum_vk_x);
        g2s.push_back(Bn254G2Affine::from_bytes(entry.key.gamma));
        g1s.push_back(sum_c);
        g2s.push_back(Bn254G2Affine::from_bytes(entry.key.delta));

        if env.crypto().bn254().pairing_check(g1s, g2s) {
            Ok(true)
        } else {
            Err(Error::ProofRejected)
        }
    }

    pub fn verification_key(env: Env) -> Result<VerificationKey, Error> {
        env.storage()
            .instance()
            .get(&DataKey::VerificationKey)
            .ok_or(Error::NotInitialized)
    }

    pub fn registry_entry(env: Env, circuit_id: String) -> Result<RegistryEntry, Error> {
        validate_circuit_id(&env, &circuit_id)?;
        registry_entry(&env, &circuit_id).ok_or(Error::UnknownCircuit)
    }

    pub fn update_verification_key(
        env: Env,
        verification_key: VerificationKey,
    ) -> Result<u64, Error> {
        let circuit_id = String::from_str(&env, "age_eligibility_v1");
        Self::propose_verification_key_update(env, circuit_id, verification_key)
    }
}

fn registry_entry(env: &Env, circuit_id: &String) -> Option<RegistryEntry> {
    env.storage()
        .instance()
        .get(&DataKey::Circuit(circuit_id.clone()))
}

fn validate_circuit_id(env: &Env, circuit_id: &String) -> Result<(), Error> {
    let len = circuit_id.len();
    if len == 0 || len > MAX_CIRCUIT_ID_LEN {
        return Err(Error::InvalidCircuitId);
    }
    let mut bytes = [0u8; MAX_CIRCUIT_ID_LEN as usize];
    circuit_id.copy_into_slice(&mut bytes[..len as usize]);
    for byte in bytes[..len as usize].iter() {
        if !matches!(byte, b'a'..=b'z' | b'A'..=b'Z' | b'0'..=b'9' | b'_') {
            return Err(Error::InvalidCircuitId);
        }
    }
    let mut _env = env;
    let _ = &mut _env;
    Ok(())
}

fn validate_verification_key(key: &VerificationKey) -> Result<(), Error> {
    if key.ic.len() < 2 {
        return Err(Error::MalformedVerificationKey);
    }
    if all_zero(&key.alpha.to_array())
        || all_zero(&key.beta.to_array())
        || all_zero(&key.gamma.to_array())
        || all_zero(&key.delta.to_array())
    {
        return Err(Error::IdentityPoint);
    }
    for i in 0..key.ic.len() {
        let point = key.ic.get(i).ok_or(Error::MalformedVerificationKey)?;
        if all_zero(&point.to_array()) {
            return Err(Error::IdentityPoint);
        }
    }
    Ok(())
}

fn all_zero(bytes: &[u8]) -> bool {
    bytes.iter().all(|b| *b == 0)
}

fn is_g1_identity(point: &Bn254G1Affine) -> bool {
    all_zero(&point.to_array())
}

fn is_g1_identity_bytes(point: &BytesN<64>) -> bool {
    all_zero(&point.to_array())
}

fn validate_point_identity(a: &Bn254G1Affine, c: &Bn254G1Affine, _env: &Env) -> Result<(), Error> {
    if is_g1_identity(a) || is_g1_identity(c) {
        return Err(Error::IdentityPoint);
    }
    Ok(())
}

fn verification_key_digest(env: &Env, circuit_id: &String, key: &VerificationKey) -> BytesN<32> {
    let mut bytes = Bytes::new(env);
    append_u32(&mut bytes, 1);
    append_string(&mut bytes, circuit_id);
    append_u32(&mut bytes, key.ic.len());
    append_bytes(&mut bytes, &key.alpha.to_array());
    append_bytes(&mut bytes, &key.beta.to_array());
    append_bytes(&mut bytes, &key.gamma.to_array());
    append_bytes(&mut bytes, &key.delta.to_array());
    for i in 0..key.ic.len() {
        if let Some(ic) = key.ic.get(i) {
            append_bytes(&mut bytes, &ic.to_array());
        }
    }
    env.crypto().sha256(&bytes).to_bytes()
}

fn verify_one(
    env: &Env,
    key: &VerificationKey,
    digest: &BytesN<32>,
    circuit_id: &String,
    proof: &Groth16Proof,
    signals: &Vec<U256>,
) -> Result<bool, Error> {
    validate_single_shape(env, key, proof, signals)?;
    let vk_x = vk_x_for_signals(env, key, signals)?;
    let alpha = Bn254G1Affine::from_bytes(key.alpha.clone());
    let a = Bn254G1Affine::from_bytes(proof.a.clone());
    let c = Bn254G1Affine::from_bytes(proof.c.clone());
    validate_point_identity(&a, &c, env)?;
    if is_g1_identity(&alpha) || is_g1_identity(&vk_x) {
        return Err(Error::IdentityPoint);
    }

    let mut g1s = Vec::new(env);
    let mut g2s = Vec::new(env);
    g1s.push_back(-a);
    g2s.push_back(Bn254G2Affine::from_bytes(proof.b.clone()));
    g1s.push_back(-alpha);
    g2s.push_back(Bn254G2Affine::from_bytes(key.beta.clone()));
    g1s.push_back(-vk_x);
    g2s.push_back(Bn254G2Affine::from_bytes(key.gamma.clone()));
    g1s.push_back(-c);
    g2s.push_back(Bn254G2Affine::from_bytes(key.delta.clone()));

    let _ = (digest, circuit_id);
    if env.crypto().bn254().pairing_check(g1s, g2s) {
        Ok(true)
    } else {
        Err(Error::ProofRejected)
    }
}

fn validate_single_shape(
    env: &Env,
    key: &VerificationKey,
    proof: &Groth16Proof,
    signals: &Vec<U256>,
) -> Result<(), Error> {
    let _ = env;
    if signals.len() + 1 != key.ic.len() {
        return Err(Error::MalformedSignals);
    }
    if is_g1_identity_bytes(&proof.a) || is_g1_identity_bytes(&proof.c) {
        return Err(Error::IdentityPoint);
    }
    if all_zero(&proof.b.to_array()) {
        return Err(Error::IdentityPoint);
    }
    Ok(())
}

fn vk_x_for_signals(
    env: &Env,
    key: &VerificationKey,
    signals: &Vec<U256>,
) -> Result<Bn254G1Affine, Error> {
    if signals.len() + 1 != key.ic.len() {
        return Err(Error::MalformedSignals);
    }
    let ic0 = key.ic.get(0).ok_or(Error::MalformedVerificationKey)?;
    let mut vk_x = Bn254G1Affine::from_bytes(ic0);
    for i in 0..signals.len() {
        let ic = key.ic.get(i + 1).ok_or(Error::MalformedVerificationKey)?;
        let signal = signals.get(i).ok_or(Error::MalformedSignals)?;
        let ic_point = Bn254G1Affine::from_bytes(ic);
        vk_x = vk_x + ic_point * Bn254Fr::from_u256(signal);
    }
    let _ = env;
    Ok(vk_x)
}

fn batch_transcript_base(
    env: &Env,
    circuit_id: &String,
    digest: &BytesN<32>,
    batch_len: u32,
) -> Bytes {
    let mut bytes = Bytes::new(env);
    append_bytes(&mut bytes, b"HELiora/BN254-Groth16-Batch/v1");
    append_string(&mut bytes, circuit_id);
    append_bytes(&mut bytes, &digest.to_array());
    append_u32(&mut bytes, batch_len);
    bytes
}

fn batch_challenge(
    env: &Env,
    transcript: &Bytes,
    index: u32,
    proof: &Groth16Proof,
    signals: &Vec<U256>,
) -> Bn254Fr {
    let mut bytes = transcript.clone();
    append_u32(&mut bytes, 0x42_43_48); // BATCH-CHALLENGE domain separator
    append_u32(&mut bytes, index);
    append_proof(&mut bytes, proof);
    append_signals(&mut bytes, signals);
    let hash = env.crypto().sha256(&bytes);
    let mut fr = Bn254Fr::from_bytes(hash.to_bytes());
    if fr == Bn254Fr::from_u256(U256::from_u32(env, 0)) {
        fr = Bn254Fr::from_u256(U256::from_u32(env, 1));
    }
    fr
}

fn append_proof(bytes: &mut Bytes, proof: &Groth16Proof) {
    append_bytes(bytes, &proof.a.to_array());
    append_bytes(bytes, &proof.b.to_array());
    append_bytes(bytes, &proof.c.to_array());
}

fn append_signals(bytes: &mut Bytes, signals: &Vec<U256>) {
    append_u32(bytes, signals.len());
    for i in 0..signals.len() {
        if let Some(signal) = signals.get(i) {
            let signal_bytes = signal.to_be_bytes();
            let mut out = [0u8; 32];
            signal_bytes.copy_into_slice(&mut out);
            append_bytes(bytes, &out);
        }
    }
}

fn append_string(bytes: &mut Bytes, value: &String) {
    append_u32(bytes, value.len());
    let mut out = [0u8; MAX_CIRCUIT_ID_LEN as usize];
    value.copy_into_slice(&mut out[..value.len() as usize]);
    bytes.extend_from_slice(&out[..value.len() as usize]);
}

fn append_u32(bytes: &mut Bytes, value: u32) {
    bytes.extend_from_slice(&value.to_be_bytes());
}

fn append_bytes(bytes: &mut Bytes, value: &[u8]) {
    append_u32(bytes, value.len() as u32);
    bytes.extend_from_slice(value);
}

#[cfg(test)]
mod tests {
    use super::*;
    use soroban_sdk::{testutils::Address as _, testutils::Ledger, vec, Env};

    fn g1(env: &Env, byte: u8) -> BytesN<64> {
        BytesN::from_array(env, &[byte; 64])
    }

    fn g2(env: &Env, byte: u8) -> BytesN<128> {
        BytesN::from_array(env, &[byte; 128])
    }

    fn key(env: &Env, ic_len: u32) -> VerificationKey {
        let mut ic = Vec::new(env);
        for i in 0..ic_len {
            ic.push_back(g1(env, (i + 1) as u8));
        }
        VerificationKey {
            alpha: g1(env, 7),
            beta: g2(env, 8),
            gamma: g2(env, 9),
            delta: g2(env, 10),
            ic,
        }
    }

    fn setup(env: &Env, ic_len: u32) -> (ZkVerifierClient<'_>, Address) {
        let governance = Address::generate(env);
        let contract = env.register(ZkVerifier, (governance.clone(), key(env, ic_len)));
        (ZkVerifierClient::new(env, &contract), governance)
    }

    fn proof(env: &Env) -> Groth16Proof {
        Groth16Proof {
            a: g1(env, 1),
            b: g2(env, 2),
            c: g1(env, 3),
        }
    }

    #[test]
    fn constructor_and_registry() {
        let env = Env::default();
        let (client, _) = setup(&env, 3);
        assert_eq!(client.verification_key().ic.len(), 3);
        let age = String::from_str(&env, "age_eligibility_v1");
        assert_eq!(client.registry_entry(&age).status, CircuitStatus::Active);
    }

    #[test]
    fn rejects_wrong_number_of_public_signals() {
        let env = Env::default();
        let (client, _) = setup(&env, 3);
        assert_eq!(
            client.try_verify_age_proof(&proof(&env), &vec![&env, U256::from_u32(&env, 1)]),
            Err(Ok(Error::MalformedSignals))
        );
    }

    #[test]
    fn rejects_empty_batch() {
        let env = Env::default();
        let (client, _) = setup(&env, 3);
        let circuit = String::from_str(&env, "age_eligibility_v1");
        assert_eq!(
            client.try_verify_batch(&circuit, &Vec::new(&env), &Vec::<Vec<U256>>::new(&env),),
            Err(Ok(Error::EmptyBatch))
        );
    }

    #[test]
    fn rejects_batch_count_mismatch() {
        let env = Env::default();
        let (client, _) = setup(&env, 3);
        let circuit = String::from_str(&env, "age_eligibility_v1");
        assert_eq!(
            client.try_verify_batch(
                &circuit,
                &vec![&env, proof(&env)],
                &Vec::<Vec<U256>>::new(&env),
            ),
            Err(Ok(Error::BatchCountMismatch))
        );
    }

    #[test]
    fn proposal_timelock_cancel_and_execute() {
        let env = Env::default();
        env.mock_all_auths();
        let (client, _) = setup(&env, 3);
        let circuit = String::from_str(&env, "insurance_coverage_v2");
        let proposal_id = client.propose_verification_key_update(&circuit, &key(&env, 4));
        client.queue_verification_key_update(&proposal_id);
        assert_eq!(
            client.try_execute_verification_key_update(&proposal_id),
            Err(Ok(Error::TimelockNotElapsed))
        );
        env.ledger().set_sequence_number(DEFAULT_TIMELOCK + 1);
        client.execute_verification_key_update(&proposal_id);
        assert_eq!(
            client.registry_entry(&circuit).status,
            CircuitStatus::Active
        );

        assert_eq!(
            client.try_execute_verification_key_update(&proposal_id),
            Err(Ok(Error::InvalidProposalStatus))
        );
    }

    #[test]
    fn cancellation_blocks_execution() {
        let env = Env::default();
        env.mock_all_auths();
        let (client, _) = setup(&env, 3);
        let circuit = String::from_str(&env, "age_eligibility_v2");
        let proposal_id = client.propose_verification_key_update(&circuit, &key(&env, 3));
        client.queue_verification_key_update(&proposal_id);
        client.cancel_verification_key_update(&proposal_id);
        env.ledger().set_sequence_number(DEFAULT_TIMELOCK + 100);
        assert_eq!(
            client.try_execute_verification_key_update(&proposal_id),
            Err(Ok(Error::InvalidProposalStatus))
        );
    }

    #[test]
    fn deprecated_circuit_cannot_verify_or_reactivate() {
        let env = Env::default();
        env.mock_all_auths();
        let (client, _) = setup(&env, 3);
        let age = String::from_str(&env, "age_eligibility_v1");
        client.deprecate_circuit(&age);
        assert_eq!(
            client.try_verify_age_proof(
                &proof(&env),
                &vec![&env, U256::from_u32(&env, 1), U256::from_u32(&env, 2)]
            ),
            Err(Ok(Error::DeprecatedCircuit))
        );
        assert_eq!(
            client.try_propose_verification_key_update(&age, &key(&env, 3)),
            Err(Ok(Error::DeprecatedCircuit))
        );
    }

    #[test]
    fn conflicting_pending_proposals_are_rejected() {
        let env = Env::default();
        env.mock_all_auths();
        let (client, _) = setup(&env, 3);
        let circuit = String::from_str(&env, "insurance_coverage_v2");
        client.propose_verification_key_update(&circuit, &key(&env, 3));
        assert_eq!(
            client.try_propose_verification_key_update(&circuit, &key(&env, 4)),
            Err(Ok(Error::ProposalConflict))
        );
    }
}
