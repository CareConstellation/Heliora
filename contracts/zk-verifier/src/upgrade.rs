use soroban_sdk::{contracttype, Address, BytesN, Env, Symbol};

#[contracttype]
#[derive(Clone, Debug)]
pub struct UpgradeConfig {
    pub version: u32,
    pub admin: Address,
    pub wasm_hash: BytesN<32>,
}

#[contracttype]
#[derive(Clone, Debug)]
pub enum MigrationEvent {
    UpgradeInitiated { old_version: u32, new_version: u32 },
    MigrationComplete { version: u32 },
}

pub fn get_version(env: &Env) -> u32 {
    env.storage()
        .instance()
        .get(&Symbol::new(env, "version"))
        .unwrap_or(0)
}

pub fn set_version(env: &Env, version: u32) {
    env.storage()
        .instance()
        .set(&Symbol::new(env, "version"), &version);
}

pub fn upgrade_contract(
    env: &Env,
    admin: Address,
    new_wasm_hash: BytesN<32>,
) -> Result<(), &'static str> {
    admin.require_auth();
    
    let old_version = get_version(env);
    let new_version = old_version + 1;
    
    env.events().publish(
        (Symbol::new(env, "upgrade_initiated"),),
        MigrationEvent::UpgradeInitiated {
            old_version,
            new_version,
        },
    );
    
    // Deploy new WASM
    env.deployer().update_current_contract_wasm(new_wasm_hash);
    
    // Run migration
    migrate_state(env, old_version, new_version)?;
    
    Ok(())
}

pub fn migrate_state(env: &Env, from_version: u32, to_version: u32) -> Result<(), &'static str> {
    match (from_version, to_version) {
        (0, 1) => migrate_v0_to_v1(env)?,
        (1, 2) => migrate_v1_to_v2(env)?,
        _ => return Err("Unsupported migration path"),
    }
    
    set_version(env, to_version);
    
    env.events().publish(
        (Symbol::new(env, "migration_complete"),),
        MigrationEvent::MigrationComplete {
            version: to_version,
        },
    );
    
    Ok(())
}

fn migrate_v0_to_v1(env: &Env) -> Result<(), &'static str> {
    // Idempotent schema migrations
    // - Initialize new storage keys if missing
    // - Preserve existing data
    
    if !env
        .storage()
        .instance()
        .has(&Symbol::new(env, "migration_v0_v1_done"))
    {
        env.storage()
            .instance()
            .set(&Symbol::new(env, "migration_v0_v1_done"), &true);
    }
    
    Ok(())
}

fn migrate_v1_to_v2(env: &Env) -> Result<(), &'static str> {
    if !env
        .storage()
        .instance()
        .has(&Symbol::new(env, "migration_v1_v2_done"))
    {
        env.storage()
            .instance()
            .set(&Symbol::new(env, "migration_v1_v2_done"), &true);
    }
    
    Ok(())
}

pub fn is_upgrade_safe(env: &Env) -> bool {
    // Check if no critical operations in progress
    !env.storage()
        .instance()
        .get(&Symbol::new(env, "upgrading"))
        .unwrap_or(false)
}
