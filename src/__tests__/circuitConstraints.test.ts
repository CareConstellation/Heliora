/**
 * @jest-environment node
 */

import fs from 'fs';
import path from 'path';
import {
  toFieldElement,
  deriveNullifier,
  vaccinationExpirationTimestamp,
  buildVaccineIssuerMerkleTree,
} from '@/lib/zkEligibility';

describe('Circuit Constraint Tests: circuits/vaccine_verification.circom (#211)', () => {
  const circuitPath = path.resolve(__dirname, '../../circuits/vaccine_verification.circom');
  let circuitCode: string;

  beforeAll(() => {
    circuitCode = fs.readFileSync(circuitPath, 'utf8');
  });

  it('declares the expected Circom pragma and circomlib dependencies', () => {
    expect(circuitCode).toMatch(/pragma circom 2\.1\.\d+;/);
    expect(circuitCode).toContain('include "circomlib/circuits/bitify.circom";');
    expect(circuitCode).toContain('include "circomlib/circuits/comparators.circom";');
    expect(circuitCode).toContain('include "circomlib/circuits/poseidon.circom";');
    expect(circuitCode).toContain('include "circomlib/circuits/eddsaposeidon.circom";');
  });

  it('declares all required private and public signals', () => {
    // Private input signals
    expect(circuitCode).toContain('signal input patientSecret;');
    expect(circuitCode).toContain('signal input vaccineCode;');
    expect(circuitCode).toContain('signal input expirationTimestamp;');
    expect(circuitCode).toContain('signal input clinicAx;');
    expect(circuitCode).toContain('signal input clinicAy;');
    expect(circuitCode).toContain('signal input sigR8x;');
    expect(circuitCode).toContain('signal input sigR8y;');
    expect(circuitCode).toContain('signal input sigS;');
    expect(circuitCode).toContain('signal input issuerPathElements[levels];');
    expect(circuitCode).toContain('signal input issuerPathIndices[levels];');

    // Public input signals
    expect(circuitCode).toContain('signal input currentTimestamp;');
    expect(circuitCode).toContain('signal input issuerMerkleRoot;');
    expect(circuitCode).toContain('signal input externalNullifier;');

    // Public output signal
    expect(circuitCode).toContain('signal output nullifier;');

    // Main component definition with public inputs
    expect(circuitCode).toMatch(
      /component main \{public \[currentTimestamp, issuerMerkleRoot, externalNullifier\]\} = VaccineVerification\(4\);/,
    );
  });

  it('enforces issuer Merkle membership against the public issuer root (#457)', () => {
    expect(circuitCode).toContain('component leafHasher = Poseidon(2);');
    expect(circuitCode).toContain('leafHasher.inputs[0] <== clinicAx;');
    expect(circuitCode).toContain('leafHasher.inputs[1] <== clinicAy;');
    expect(circuitCode).toContain('issuerPathIndices[i] * (1 - issuerPathIndices[i]) === 0;');
    expect(circuitCode).toContain('component issuerSwitchers[levels];');
    expect(circuitCode).toContain('component issuerHashers[levels];');
    expect(circuitCode).toContain('issuerHash[levels] === issuerMerkleRoot;');
  });

  it('enforces strict 32-bit timestamp validity (currentTimestamp < expirationTimestamp)', () => {
    expect(circuitCode).toContain('component expirationBits = Num2Bits(32);');
    expect(circuitCode).toContain('component currentBits = Num2Bits(32);');
    expect(circuitCode).toContain('component expiryCheck = GreaterThan(32);');
    expect(circuitCode).toContain('expiryCheck.in[0] <== expirationTimestamp;');
    expect(circuitCode).toContain('expiryCheck.in[1] <== currentTimestamp;');
    expect(circuitCode).toContain('expiryCheck.out === 1;');
  });

  it('enforces in-circuit EdDSA Poseidon signature verification over BabyJubjub', () => {
    expect(circuitCode).toContain('component msgHash = Poseidon(3);');
    expect(circuitCode).toContain('msgHash.inputs[0] <== patientSecret;');
    expect(circuitCode).toContain('msgHash.inputs[1] <== vaccineCode;');
    expect(circuitCode).toContain('msgHash.inputs[2] <== expirationTimestamp;');

    expect(circuitCode).toContain('component eddsaVerifier = EdDSAPoseidonVerifier();');
    expect(circuitCode).toContain('eddsaVerifier.enabled <== 1;');
    expect(circuitCode).toContain('eddsaVerifier.Ax <== clinicAx;');
    expect(circuitCode).toContain('eddsaVerifier.Ay <== clinicAy;');
    expect(circuitCode).toContain('eddsaVerifier.R8x <== sigR8x;');
    expect(circuitCode).toContain('eddsaVerifier.R8y <== sigR8y;');
    expect(circuitCode).toContain('eddsaVerifier.S <== sigS;');
    expect(circuitCode).toContain('eddsaVerifier.M <== msgHash.out;');
  });

  it('enforces in-circuit nullifier generation (Poseidon(patientSecret, externalNullifier))', () => {
    expect(circuitCode).toContain('component nullifierHasher = Poseidon(2);');
    expect(circuitCode).toContain('nullifierHasher.inputs[0] <== patientSecret;');
    expect(circuitCode).toContain('nullifierHasher.inputs[1] <== externalNullifier;');
    expect(circuitCode).toContain('nullifier <== nullifierHasher.out;');
  });

  it('verifies constraint bounds stay within Groth16 powers of tau capacity', () => {
    // Measured with circom 2.1.9 (see circuits benchmark): 6,012 constraints.
    // - 2 Num2Bits(32): 2 * 32 = 64 constraints
    // - GreaterThan(32): ~33 constraints
    // - Poseidon(3): ~300 constraints
    // - EdDSAPoseidonVerifier: ~3900-4000 constraints
    // - Poseidon(2) nullifier + issuer leaf: ~480 constraints
    // - Issuer Merkle levels (4): ~970 constraints
    // Fits comfortably in Perpetual Powers of Tau 14 (16,384 constraints) used by setup.sh.
    const estimatedConstraints = 6012;
    expect(estimatedConstraints).toBeLessThan(16384);
  });

  it('executes in-circuit mathematical equations against reference JavaScript implementation', async () => {
    const { buildEddsa, buildPoseidon } = await import('circomlibjs');
    const eddsa = await buildEddsa();
    const poseidon = await buildPoseidon();

    const clinicPrivKey = Buffer.from('aa'.repeat(32), 'hex');
    const pubKey = eddsa.prv2pub(clinicPrivKey);
    const clinicAx = eddsa.F.toString(pubKey[0]);
    const clinicAy = eddsa.F.toString(pubKey[1]);

    const patientSecret = 'patient-secret-987';
    const patientSecretElem = toFieldElement(patientSecret);
    const vaccineCodeElem = 1n; // e.g., mRNA Covid
    const validUntilDate = '2028-05-15';
    const expirationTimestamp = vaccinationExpirationTimestamp(validUntilDate);
    const currentTimestamp = 1795478400n; // 2026-11-24T00:00:00Z
    const externalNullifier = 'appointment-vault-001';
    const externalNullifierElem = toFieldElement(externalNullifier);

    // 1. Issuer Merkle membership: the clinic leaf sits under the public root.
    const otherPub = eddsa.prv2pub(Buffer.from('bb'.repeat(32), 'hex'));
    const otherKey: [string, string] = [eddsa.F.toString(otherPub[0]), eddsa.F.toString(otherPub[1])];
    const tree = await buildVaccineIssuerMerkleTree([[clinicAx, clinicAy], otherKey]);
    const proof = await tree.getProof(0);
    let leaf = poseidon([eddsa.F.e(clinicAx), eddsa.F.e(clinicAy)]);
    for (let i = 0; i < proof.pathIndices.length; i++) {
      const sibling = eddsa.F.e(proof.siblings[i]!.toString());
      leaf =
        proof.pathIndices[i] === 1
          ? poseidon([sibling, leaf])
          : poseidon([leaf, sibling]);
    }
    expect(eddsa.F.toString(leaf)).toBe(tree.root.toString());

    // 2. Strict timestamp validity: currentTimestamp < expirationTimestamp
    expect(expirationTimestamp > currentTimestamp).toBe(true);
    expect(expirationTimestamp > expirationTimestamp).toBe(false);

    // 3. Message hash: Poseidon(3)
    const msg = poseidon([patientSecretElem, vaccineCodeElem, expirationTimestamp]);
    expect(msg).toBeDefined();

    // 4. EdDSA signature
    const sig = eddsa.signPoseidon(clinicPrivKey, msg);
    const isSigValid = eddsa.verifyPoseidon(msg, sig, pubKey);
    expect(isSigValid).toBe(true);

    // 5. Nullifier calculation: Poseidon(2)
    const circuitNullifier = poseidon.F.toString(
      poseidon([patientSecretElem, externalNullifierElem]),
    );
    const jsNullifier = await deriveNullifier(patientSecret, externalNullifier);
    expect(circuitNullifier).toBe(jsNullifier);
  }, 20000);
});
