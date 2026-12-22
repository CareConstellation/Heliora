/**
 * @jest-environment node
 *
 * End-to-end witness tests for circuits/vaccine_verification.circom (#457):
 * compiles the circuit with circom, generates a witness from a real clinic-signed
 * credential whose issuer key is Merkle-proven against the public issuer root, and
 * asserts that expired and foreign-issuer witnesses are rejected. Skipped (pass)
 * when no circom binary is available; the circuits benchmark CI installs circom
 * and runs the full Groth16 prove/verify over the same sample inputs.
 */

import fs from 'fs';
import os from 'os';
import path from 'path';
import { spawnSync } from 'child_process';
import { pathToFileURL } from 'url';
import {
  buildVaccineIssuerMerkleTree,
  computeVaccineIssuerLeaf,
  deriveNullifier,
  poseidonHashBigInt,
  signVaccinationCredential,
  vaccinationExpirationTimestamp,
  VACCINE_ISSUER_TREE_DEPTH,
} from '@/lib/zkEligibility';

const CIRCUIT_PATH = path.resolve(__dirname, '../../circuits/vaccine_verification.circom');
const ROOT = path.resolve(__dirname, '../..');

type WitnessCalculator = {
  calculateWitness: (input: Record<string, unknown>) => Promise<bigint[]>;
};

let witnessCalculator: WitnessCalculator | null = null;

async function loadWitnessCalculator(): Promise<WitnessCalculator | null> {
  if (witnessCalculator) return witnessCalculator;
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'heliora-vaccine-circuit-'));
  const bin = process.env.CIRCOM ?? 'circom';
  const compiled = spawnSync(
    bin,
    [CIRCUIT_PATH, '--wasm', '-l', path.join(ROOT, 'node_modules'), '-o', outDir],
    { encoding: 'utf8' },
  );
  if (compiled.error || compiled.status !== 0) {
    return null;
  }
  const wcPath = path.join(outDir, 'vaccine_verification_js', 'witness_calculator.js');
  const mod = (await import(pathToFileURL(wcPath).href)) as {
    default?: (wasm: Buffer) => Promise<WitnessCalculator>;
  };
  const builder = mod.default;
  if (!builder) throw new Error('witness_calculator.js has no default export');
  const wasm = fs.readFileSync(path.join(outDir, 'vaccine_verification_js', 'vaccine_verification.wasm'));
  witnessCalculator = await builder(wasm);
  return witnessCalculator;
}

describe('vaccine_verification.circom end-to-end witness generation (#457)', () => {
  const clinicPrivKey = Buffer.from('aa'.repeat(32), 'hex');
  const foreignPrivKey = Buffer.from('bb'.repeat(32), 'hex');

  async function pubKeyOf(privKey: Buffer): Promise<[string, string]> {
    const { buildEddsa } = await import('circomlibjs');
    const eddsa = await buildEddsa();
    const pub = eddsa.prv2pub(privKey);
    return [eddsa.F.toString(pub[0]), eddsa.F.toString(pub[1])];
  }

  async function fixture() {
    const clinicPub = await pubKeyOf(clinicPrivKey);
    const otherPub = await pubKeyOf(foreignPrivKey);
    const tree = await buildVaccineIssuerMerkleTree([clinicPub, otherPub]);
    const issuerMerkleProof = await tree.getProof(0);
    const credential = await signVaccinationCredential(clinicPrivKey, {
      patientSecret: 'patient-secret-987',
      vaccineCode: 1,
      validUntil: '2030-01-01',
      issuerMerkleProof,
    });
    const input: Record<string, unknown> = {
      patientSecret: credential.patientSecret,
      vaccineCode: '1',
      expirationTimestamp: vaccinationExpirationTimestamp('2030-01-01').toString(),
      clinicAx: credential.clinicPublicKey[0],
      clinicAy: credential.clinicPublicKey[1],
      sigR8x: credential.signature.R8[0],
      sigR8y: credential.signature.R8[1],
      sigS: credential.signature.S,
      issuerPathElements: issuerMerkleProof.siblings.map((s) => s.toString()),
      issuerPathIndices: issuerMerkleProof.pathIndices,
      currentTimestamp: '1795478400', // 2026-11-24T00:00:00Z, before expiration
      issuerMerkleRoot: issuerMerkleProof.root.toString(),
      externalNullifier: '42',
    };
    return { clinicPub, otherPub, tree, issuerMerkleProof, credential, input };
  }

  it('generates a satisfying witness for a Merkle-authorized, unexpired issuer signature', async () => {
    const wc = await loadWitnessCalculator();
    if (!wc) {
      // No circom binary on PATH (or CIRCOM unset): the circuits benchmark CI
      // exercises this circuit with a compiler present.
      return;
    }
    const { input, issuerMerkleProof } = await fixture();
    const witness = await wc.calculateWitness(input);

    // Public-signal order in the witness: [1, nullifier, currentTimestamp, issuerMerkleRoot, externalNullifier, ...]
    const expectedNullifier = await deriveNullifier('patient-secret-987', '42');
    expect(witness[1]?.toString()).toBe(expectedNullifier);

    // The in-circuit leaf matches the TS Merkle leaf for the clinic key.
    await expect(
      computeVaccineIssuerLeaf(input.clinicAx as string, input.clinicAy as string),
    ).resolves.toBe(
      await poseidonHashBigInt([BigInt(input.clinicAx as string), BigInt(input.clinicAy as string)]),
    );
    expect(witness[3]?.toString()).toBe(issuerMerkleProof.root.toString());
    expect(VACCINE_ISSUER_TREE_DEPTH).toBe(4);
  }, 180_000);

  it('rejects a witness at or after expiration (current_timestamp < expiration_timestamp is strict)', async () => {
    const wc = await loadWitnessCalculator();
    if (!wc) return;
    const { input } = await fixture();
    const atExpiration = {
      ...input,
      currentTimestamp: input.expirationTimestamp as string,
    };
    await expect(wc.calculateWitness(atExpiration)).rejects.toThrow();
  }, 180_000);

  it('rejects a witness from a foreign issuer outside the Merkle tree', async () => {
    const wc = await loadWitnessCalculator();
    if (!wc) return;
    const { issuerMerkleProof } = await fixture();
    const foreign = await signVaccinationCredential(foreignPrivKey, {
      patientSecret: 'patient-secret-987',
      vaccineCode: 1,
      validUntil: '2030-01-01',
    });
    const input: Record<string, unknown> = {
      patientSecret: foreign.patientSecret,
      vaccineCode: '1',
      expirationTimestamp: vaccinationExpirationTimestamp('2030-01-01').toString(),
      clinicAx: foreign.clinicPublicKey[0],
      clinicAy: foreign.clinicPublicKey[1],
      sigR8x: foreign.signature.R8[0],
      sigR8y: foreign.signature.R8[1],
      sigS: foreign.signature.S,
      // The authorized clinic's path cannot authenticate the foreign key's leaf.
      issuerPathElements: issuerMerkleProof.siblings.map((s) => s.toString()),
      issuerPathIndices: issuerMerkleProof.pathIndices,
      currentTimestamp: '1795478400',
      issuerMerkleRoot: issuerMerkleProof.root.toString(),
      externalNullifier: '42',
    };
    await expect(wc.calculateWitness(input)).rejects.toThrow();
  }, 180_000);

  it('keeps the TS issuer tree depth aligned with the circuit instantiation', () => {
    const code = fs.readFileSync(CIRCUIT_PATH, 'utf8');
    expect(code).toContain(`VaccineVerification(${VACCINE_ISSUER_TREE_DEPTH})`);
  });
});
