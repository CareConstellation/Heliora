'use client';

/**
 * Organ donor / advance directive declaration form (#347).
 * Starting scaffold only: captures the two directive fields and prepares the
 * payload, but does not yet sign with the patient's wallet keypair, persist
 * on-chain, or implement the trauma-staff emergency badge visibility — those
 * need real wallet-signing and role/permission wiring beyond this pass.
 */
import { useState } from 'react';
import { useWalletStore } from '@/store/useWalletStore';

export interface AdvanceDirectivesDeclaration {
  organDonor: boolean;
  doNotResuscitate: boolean;
  patientAddress: string;
}

export default function AdvanceDirectives() {
  const address = useWalletStore((s) => s.publicKey);
  const [organDonor, setOrganDonor] = useState(false);
  const [doNotResuscitate, setDoNotResuscitate] = useState(false);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const declaration: AdvanceDirectivesDeclaration = {
      organDonor,
      doNotResuscitate,
      patientAddress: address ?? '',
    };
    // TODO: sign `declaration` with the patient's wallet keypair and submit
    // to the on-chain registry; not implemented in this pass.
    console.log('advance directive declaration (unsigned, not yet submitted)', declaration);
  };

  return (
    <form onSubmit={handleSubmit} aria-label="Advance directives">
      <label>
        <input type="checkbox" checked={organDonor} onChange={(e) => setOrganDonor(e.target.checked)} />
        Organ donor
      </label>
      <label>
        <input
          type="checkbox"
          checked={doNotResuscitate}
          onChange={(e) => setDoNotResuscitate(e.target.checked)}
        />
        Do Not Resuscitate (DNR)
      </label>
      <button type="submit">Save declaration</button>
    </form>
  );
}
