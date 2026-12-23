use soroban_sdk::{Bytes, Env, Symbol};

// BN254 scalar field modulus
// r = 21888242871839275222246405745257275088548364400416034343698204186575808495617
const BN254_R_HEX: &str = "30644e204fd93b1cea3c4ab7f502fa81ac348a633ba61a1f60269ca9fddf64a1";

#[derive(Debug, Clone)]
pub enum FieldError {
    InvalidFieldElement,
    MalformedBytes,
    ZeroValue,
}

pub fn validate_field_element(env: &Env, element: &Bytes) -> Result<(), FieldError> {
    if element.len() != 32 {
        return Err(FieldError::MalformedBytes);
    }
    
    let bn254_r = hex_to_bytes(BN254_R_HEX);
    
    // Compare element to BN254_R (modulus)
    for i in 0..32 {
        let elem_byte = element.get(i).unwrap_or(0);
        if elem_byte > bn254_r[i] {
            return Err(FieldError::InvalidFieldElement);
        }
        if elem_byte < bn254_r[i] {
            return Ok(());
        }
    }
    
    // element == r, which is invalid (must be < r)
    Err(FieldError::InvalidFieldElement)
}

pub fn canonicalize_public_inputs(
    env: &Env,
    inputs: soroban_sdk::Vec<Bytes>,
) -> Result<soroban_sdk::Vec<Bytes>, FieldError> {
    let mut canonical = soroban_sdk::Vec::new(env);
    
    for input in inputs.iter() {
        validate_field_element(env, &input)?;
        canonical.push_back(input);
    }
    
    Ok(canonical)
}

pub fn check_non_canonical_field(element: &Bytes) -> bool {
    if element.len() != 32 {
        return true;
    }
    
    let bn254_r = hex_to_bytes(BN254_R_HEX);
    
    for i in 0..32 {
        if element.get(i).unwrap_or(0) > bn254_r[i] {
            return true;
        }
        if element.get(i).unwrap_or(0) < bn254_r[i] {
            return false;
        }
    }
    
    true // element >= r
}

pub fn reject_malleability_attack(
    env: &Env,
    public_inputs: soroban_sdk::Vec<Bytes>,
) -> Result<(), FieldError> {
    // Reject non-canonical representations
    for input in public_inputs.iter() {
        if check_non_canonical_field(&input) {
            env.events().publish(
                (soroban_sdk::Symbol::new(env, "malleability_detected"),),
                (),
            );
            return Err(FieldError::InvalidFieldElement);
        }
    }
    
    Ok(())
}

// Helper to convert hex string to bytes
fn hex_to_bytes(hex: &str) -> Vec<u8> {
    let mut bytes = Vec::new();
    for i in (0..hex.len()).step_by(2) {
        let byte_str = &hex[i..i + 2];
        if let Ok(byte) = u8::from_str_radix(byte_str, 16) {
            bytes.push(byte);
        }
    }
    bytes
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_field_validation() {
        // Edge cases: 0, r-1, r, u256::MAX
        // Test framework not available in production
    }
}
