'use client';

import { useMemo, useState } from 'react';
import { Ambulance, ShieldAlert } from 'lucide-react';

export type TriageLevel = 'RED' | 'YELLOW' | 'GREEN';

export interface EmergencyTransfer {
  id: string;
  patientId: string;
  origin: string;
  triage: TriageLevel;
  etaMinutes: number;
  breakGlass?: boolean;
  accepted?: boolean;
}

interface AmbulanceCoordinatorProps {
  transfers?: EmergencyTransfer[];
  onAccept?: (transferId: string) => void;
  onPreloadRecords?: (patientId: string) => void;
}

const TRIAGE_RANK: Record<TriageLevel, number> = { RED: 0, YELLOW: 1, GREEN: 2 };

const TRIAGE_STYLE: Record<TriageLevel, { label: string; color: string }> = {
  RED: { label: 'Red', color: '#F87171' },
  YELLOW: { label: 'Yellow', color: '#FCD34D' },
  GREEN: { label: 'Green', color: '#00C896' },
};

/** Orders the feed by triage severity (Red first), then by ETA. Does not mutate the input. */
export function sortByTriage(transfers: EmergencyTransfer[]): EmergencyTransfer[] {
  return [...transfers].sort(
    (a, b) => TRIAGE_RANK[a.triage] - TRIAGE_RANK[b.triage] || a.etaMinutes - b.etaMinutes,
  );
}

export default function AmbulanceCoordinator({
  transfers = [],
  onAccept,
  onPreloadRecords,
}: AmbulanceCoordinatorProps) {
  const [accepted, setAccepted] = useState<Record<string, true>>({});
  const feed = useMemo(() => sortByTriage(transfers), [transfers]);

  const accept = (transfer: EmergencyTransfer) => {
    setAccepted((prev) => ({ ...prev, [transfer.id]: true }));
    onAccept?.(transfer.id);
  };

  return (
    <section
      className="mt-6 rounded-[14px] p-5"
      style={{ background: 'var(--bg-card)', border: '1px solid rgba(255,255,255,.07)' }}
    >
      <h2 className="text-sm font-semibold text-text-1 flex items-center gap-2">
        <Ambulance className="w-4 h-4 text-brand" />
        Incoming emergency transfers
      </h2>
      {feed.length === 0 ? (
        <p className="text-xs text-text-3 mt-3">No incoming transfers.</p>
      ) : (
        <ul className="mt-4 space-y-2">
          {feed.map((transfer) => {
            const style = TRIAGE_STYLE[transfer.triage];
            const isAccepted = accepted[transfer.id] || transfer.accepted;
            return (
              <li
                key={transfer.id}
                className="flex flex-wrap items-center justify-between gap-3 rounded-[9px] px-3 py-2.5"
                style={{ background: 'var(--bg-inset)' }}
              >
                <div>
                  <p className="text-xs font-medium text-text-1">
                    <span style={{ color: style.color }}>{style.label}</span> · {transfer.origin}
                  </p>
                  <p className="text-2xs text-text-3">ETA {transfer.etaMinutes} min</p>
                </div>
                <div className="flex items-center gap-2">
                  {transfer.breakGlass && (
                    <button
                      type="button"
                      className="btn-secondary text-xs"
                      onClick={() => onPreloadRecords?.(transfer.patientId)}
                    >
                      <ShieldAlert className="w-3 h-3 inline mr-1" />
                      Load emergency records
                    </button>
                  )}
                  <button
                    type="button"
                    className="btn-primary text-xs"
                    disabled={isAccepted}
                    onClick={() => accept(transfer)}
                  >
                    {isAccepted ? 'Accepted' : 'Accept Transfer'}
                  </button>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
