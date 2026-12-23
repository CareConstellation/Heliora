use soroban_sdk::{contracttype, Address, Env, Symbol};

#[contracttype]
#[derive(Clone, Debug)]
pub struct PauseState {
    pub global_paused: bool,
    pub paused_circuits: soroban_sdk::Map<u32, bool>,
}

#[contracttype]
#[derive(Clone, Debug)]
pub enum CircuitBreakerEvent {
    GlobalPaused { guardian: Address, timestamp: u64 },
    GlobalUnpaused { admin: Address, timestamp: u64 },
    CircuitPaused { guardian: Address, circuit_id: u32, timestamp: u64 },
    CircuitUnpaused { admin: Address, circuit_id: u32, timestamp: u64 },
}

pub fn init_pause_state(env: &Env) {
    let state = PauseState {
        global_paused: false,
        paused_circuits: soroban_sdk::Map::new(env),
    };
    env.storage().instance().set(&Symbol::new(env, "pause_state"), &state);
}

pub fn is_circuit_paused(env: &Env, circuit_id: u32) -> bool {
    let state: PauseState = env
        .storage()
        .instance()
        .get(&Symbol::new(env, "pause_state"))
        .unwrap_or(PauseState {
            global_paused: false,
            paused_circuits: soroban_sdk::Map::new(env),
        });
    
    state.global_paused || state.paused_circuits.get(circuit_id).unwrap_or(false)
}

pub fn pause_circuit(env: &Env, guardian: Address, circuit_id: u32) {
    guardian.require_auth();
    let mut state: PauseState = env
        .storage()
        .instance()
        .get(&Symbol::new(env, "pause_state"))
        .unwrap_or(PauseState {
            global_paused: false,
            paused_circuits: soroban_sdk::Map::new(env),
        });
    
    state.paused_circuits.set(circuit_id, true);
    env.storage().instance().set(&Symbol::new(env, "pause_state"), &state);
    
    let event = CircuitBreakerEvent::CircuitPaused {
        guardian,
        circuit_id,
        timestamp: env.ledger().timestamp(),
    };
    env.events().publish((Symbol::new(env, "circuit_paused"),), event);
}

pub fn pause_global(env: &Env, guardian: Address) {
    guardian.require_auth();
    let mut state: PauseState = env
        .storage()
        .instance()
        .get(&Symbol::new(env, "pause_state"))
        .unwrap_or(PauseState {
            global_paused: false,
            paused_circuits: soroban_sdk::Map::new(env),
        });
    
    state.global_paused = true;
    env.storage().instance().set(&Symbol::new(env, "pause_state"), &state);
    
    let event = CircuitBreakerEvent::GlobalPaused {
        guardian,
        timestamp: env.ledger().timestamp(),
    };
    env.events().publish((Symbol::new(env, "global_paused"),), event);
}

pub fn unpause_circuit(env: &Env, admin: Address, circuit_id: u32) {
    admin.require_auth();
    let mut state: PauseState = env
        .storage()
        .instance()
        .get(&Symbol::new(env, "pause_state"))
        .unwrap_or(PauseState {
            global_paused: false,
            paused_circuits: soroban_sdk::Map::new(env),
        });
    
    state.paused_circuits.set(circuit_id, false);
    env.storage().instance().set(&Symbol::new(env, "pause_state"), &state);
    
    let event = CircuitBreakerEvent::CircuitUnpaused {
        admin,
        circuit_id,
        timestamp: env.ledger().timestamp(),
    };
    env.events().publish((Symbol::new(env, "circuit_unpaused"),), event);
}

pub fn unpause_global(env: &Env, admin: Address) {
    admin.require_auth();
    let mut state: PauseState = env
        .storage()
        .instance()
        .get(&Symbol::new(env, "pause_state"))
        .unwrap_or(PauseState {
            global_paused: false,
            paused_circuits: soroban_sdk::Map::new(env),
        });
    
    state.global_paused = false;
    env.storage().instance().set(&Symbol::new(env, "pause_state"), &state);
    
    let event = CircuitBreakerEvent::GlobalUnpaused {
        admin,
        timestamp: env.ledger().timestamp(),
    };
    env.events().publish((Symbol::new(env, "global_unpaused"),), event);
}
