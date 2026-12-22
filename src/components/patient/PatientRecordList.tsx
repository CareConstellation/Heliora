'use client';

import type { MedicalRecord } from '@/types';
import RecordCard from '@/components/records/RecordCard';

interface Props {
  records: MedicalRecord[];
}

/**
 * Starting point for #417: renders the patient's records via RecordCard.
 * Not yet virtualized — @tanstack/react-virtual wiring for 500+ item lists
 * is the follow-up, not done in this pass.
 */
export default function PatientRecordList({ records }: Props) {
  return (
    <div role="list" className="flex flex-col gap-3">
      {records.map((record) => (
        <div role="listitem" key={record.id}>
          <RecordCard record={record} />
        </div>
      ))}
    </div>
  );
}
