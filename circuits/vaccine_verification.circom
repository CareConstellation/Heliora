pragma circom 2.1.6;

include "circomlib/circuits/bitify.circom";
include "circomlib/circuits/comparators.circom";
include "circomlib/circuits/poseidon.circom";
include "circomlib/circuits/eddsaposeidon.circom";
include "circomlib/circuits/switcher.circom";

// Proves the holder possesses an approved vaccination attested by an authorized issuer's
// EdDSA signature over BabyJubjub, that the issuer's public key belongs to the public
// issuer Merkle root, that the vaccination is not expired
// (currentTimestamp < expirationTimestamp), and outputs a deterministic nullifier to
// prevent double-spending or credential sharing.
//
// Timestamps are unix seconds and must fit in 32 bits (sound until 2106-02-07).
// The issuer signs M = Poseidon(patientSecret, vaccineCode, expirationTimestamp).
//
// Parameters:
//   levels: Depth of the issuer Merkle tree (depth 4 supports up to 16 issuers)
template VaccineVerification(levels) {
    // ---------------- Private Inputs ----------------
    signal input patientSecret;     // Patient secret entropy
    signal input vaccineCode;      // Numeric vaccine code (e.g., ICD/SNOMED / integer ID)
    signal input expirationTimestamp; // Expiration time (unix seconds, < 2^32)
    signal input clinicAx;         // Clinic BabyJubjub public key Ax
    signal input clinicAy;         // Clinic BabyJubjub public key Ay
    signal input sigR8x;           // Clinic EdDSA signature R8x point
    signal input sigR8y;           // Clinic EdDSA signature R8y point
    signal input sigS;             // Clinic EdDSA signature S scalar
    signal input issuerPathElements[levels]; // Merkle sibling hashes for the clinic leaf
    signal input issuerPathIndices[levels];  // Merkle path routing bits (0 = left, 1 = right)

    // ---------------- Public Inputs ----------------
    signal input currentTimestamp;  // Current time (unix seconds, < 2^32)
    signal input issuerMerkleRoot;  // Public root over authorized issuer public keys
    signal input externalNullifier; // Context-binding nullifier seed (e.g. appointment or verifier ID)

    // ---------------- Public Outputs ----------------
    signal output nullifier;        // Deterministic nullifier preventing credential sharing

    // 1. Verify the clinic public key is an authorized issuer: its leaf
    //    Poseidon(clinicAx, clinicAy) must sit under the public issuerMerkleRoot.
    component leafHasher = Poseidon(2);
    leafHasher.inputs[0] <== clinicAx;
    leafHasher.inputs[1] <== clinicAy;
    signal issuerLeaf <== leafHasher.out;

    component issuerSwitchers[levels];
    component issuerHashers[levels];
    signal issuerHash[levels + 1];
    issuerHash[0] <== issuerLeaf;
    for (var i = 0; i < levels; i++) {
        issuerPathIndices[i] * (1 - issuerPathIndices[i]) === 0;

        issuerSwitchers[i] = Switcher();
        issuerSwitchers[i].sel <== issuerPathIndices[i];
        issuerSwitchers[i].L <== issuerHash[i];
        issuerSwitchers[i].R <== issuerPathElements[i];

        issuerHashers[i] = Poseidon(2);
        issuerHashers[i].inputs[0] <== issuerSwitchers[i].outL;
        issuerHashers[i].inputs[1] <== issuerSwitchers[i].outR;

        issuerHash[i + 1] <== issuerHashers[i].out;
    }
    issuerHash[levels] === issuerMerkleRoot;

    // 2. Verify Vaccination is not expired: currentTimestamp < expirationTimestamp.
    //    Num2Bits(32) is only sound for values below 2^32.
    component expirationBits = Num2Bits(32);
    expirationBits.in <== expirationTimestamp;
    component currentBits = Num2Bits(32);
    currentBits.in <== currentTimestamp;

    component expiryCheck = GreaterThan(32);
    expiryCheck.in[0] <== expirationTimestamp;
    expiryCheck.in[1] <== currentTimestamp;
    expiryCheck.out === 1;

    // 3. Compute message hash M = Poseidon(patientSecret, vaccineCode, expirationTimestamp)
    component msgHash = Poseidon(3);
    msgHash.inputs[0] <== patientSecret;
    msgHash.inputs[1] <== vaccineCode;
    msgHash.inputs[2] <== expirationTimestamp;

    // 4. Verify EdDSA Poseidon signature from the clinic over the message
    component eddsaVerifier = EdDSAPoseidonVerifier();
    eddsaVerifier.enabled <== 1;
    eddsaVerifier.Ax <== clinicAx;
    eddsaVerifier.Ay <== clinicAy;
    eddsaVerifier.R8x <== sigR8x;
    eddsaVerifier.R8y <== sigR8y;
    eddsaVerifier.S <== sigS;
    eddsaVerifier.M <== msgHash.out;

    // 5. Generate Nullifier = Poseidon(patientSecret, externalNullifier)
    component nullifierHasher = Poseidon(2);
    nullifierHasher.inputs[0] <== patientSecret;
    nullifierHasher.inputs[1] <== externalNullifier;
    nullifier <== nullifierHasher.out;
}

component main {public [currentTimestamp, issuerMerkleRoot, externalNullifier]} = VaccineVerification(4);
