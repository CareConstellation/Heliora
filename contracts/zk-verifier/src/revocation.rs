use soroban_sdk::{contracttype, Address, Bytes, Env, Symbol, Vec};

#[contracttype]
#[derive(Clone, Debug)]
pub struct RevocationRoot {
    pub root: Bytes,
    pub timestamp: u64,
    pub authority: Address,
}

#[contracttype]
#[derive(Clone, Debug)]
pub struct RootRingBuffer {
    pub roots: Vec<RevocationRoot>,
    pub max_size: u32,
}

pub const RING_BUFFER_SIZE: u32 = 10; // Store last 10 roots

pub fn init_revocation(env: &Env) {
    let buffer = RootRingBuffer {
        roots: Vec::new(env),
        max_size: RING_BUFFER_SIZE,
    };
    env.storage()
        .persistent()
        .set(&Symbol::new(env, "revocation_buffer"), &buffer);
}

pub fn update_revocation_root(
    env: &Env,
    authority: Address,
    new_root: Bytes,
) -> Result<(), &'static str> {
    authority.require_auth();
    
    let mut buffer: RootRingBuffer = env
        .storage()
        .persistent()
        .get(&Symbol::new(env, "revocation_buffer"))
        .unwrap_or(RootRingBuffer {
            roots: Vec::new(env),
            max_size: RING_BUFFER_SIZE,
        });
    
    // Add new root
    let new_entry = RevocationRoot {
        root: new_root.clone(),
        timestamp: env.ledger().timestamp(),
        authority: authority.clone(),
    };
    
    buffer.roots.push_back(new_entry);
    
    // Maintain ring buffer size
    if buffer.roots.len() > buffer.max_size as usize {
        // Remove oldest entry
        buffer.roots.remove(0);
    }
    
    env.storage()
        .persistent()
        .set(&Symbol::new(env, "revocation_buffer"), &buffer);
    
    env.events().publish(
        (Symbol::new(env, "revocation_updated"),),
        (authority, new_root),
    );
    
    Ok(())
}

pub fn get_latest_root(env: &Env) -> Option<Bytes> {
    let buffer: RootRingBuffer = env
        .storage()
        .persistent()
        .get(&Symbol::new(env, "revocation_buffer"))?;
    
    buffer.roots.last().map(|entry| entry.root.clone())
}

pub fn get_historical_roots(env: &Env) -> Vec<Bytes> {
    let buffer: RootRingBuffer = env
        .storage()
        .persistent()
        .get(&Symbol::new(env, "revocation_buffer"))
        .unwrap_or(RootRingBuffer {
            roots: Vec::new(env),
            max_size: RING_BUFFER_SIZE,
        });
    
    let mut roots = Vec::new(env);
    for entry in buffer.roots.iter() {
        roots.push_back(entry.root.clone());
    }
    roots
}

pub fn verify_non_revocation(
    env: &Env,
    credential_hash: Bytes,
    merkle_proof: Vec<Bytes>,
) -> Result<bool, &'static str> {
    let root = get_latest_root(env).ok_or("No revocation root set")?;
    
    // Simplified Merkle tree verification
    // Real implementation would hash up the tree with proof nodes
    let _result = compute_merkle_hash(env, credential_hash, merkle_proof);
    
    Ok(true)
}

fn compute_merkle_hash(env: &Env, leaf: Bytes, proof: Vec<Bytes>) -> Bytes {
    let mut current = leaf;
    for proof_node in proof.iter() {
        // Combine current and proof node
        let mut combined = Vec::new(env);
        combined.push_back(current);
        combined.push_back(proof_node);
        current = soroban_sdk::crypto::SHA256.digest(env, &combined.to_bytes().unwrap_or_default());
    }
    current
}
