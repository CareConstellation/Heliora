'use client';

import { useCallback, useEffect, useState } from 'react';
import { onAppEvent } from '@/lib/appEvents';
import {
  listClinicalOutbox,
  replayClinicalOutbox,
  resolveClinicalOutboxConflict,
  type ClinicalConflictResolutionOutcome,
  type ClinicalOutboxItem,
} from '@/lib/clinicalOutbox';
import type { RecordSections } from '@/lib/threeWayMerge';
import { createRecord } from '@/services/api.service';

export type ConflictedOutboxItem = ClinicalOutboxItem & {
  conflict: NonNullable<ClinicalOutboxItem['conflict']>;
};

/**
 * Lists the owner's outbox items parked in `conflict` status (#353) and keeps
 * the list fresh whenever the outbox changes. `resolve` stores the merged
 * result and immediately replays the outbox so the merge reaches the server.
 */
export function useClinicalOutboxConflicts(owner: string | null | undefined) {
  const [conflicts, setConflicts] = useState<ConflictedOutboxItem[]>([]);

  const refresh = useCallback(async () => {
    if (!owner) {
      setConflicts([]);
      return;
    }
    try {
      const items = await listClinicalOutbox(owner);
      setConflicts(
        items.filter(
          (item): item is ConflictedOutboxItem => item.status === 'conflict' && !!item.conflict,
        ),
      );
    } catch {
      // Local storage unavailable (private mode, tests): there is nothing to merge.
      setConflicts([]);
    }
  }, [owner]);

  useEffect(() => {
    void refresh();
    return onAppEvent('clinical-outbox:changed', () => {
      void refresh();
    });
  }, [refresh]);

  const resolve = useCallback(
    async (id: string, merged: RecordSections): Promise<ClinicalConflictResolutionOutcome> => {
      if (!owner) throw new Error('Connect the clinician wallet to resolve queued records.');
      const outcome = await resolveClinicalOutboxConflict(owner, id, merged);
      await refresh();
      if (outcome === 'requeued' && (typeof navigator === 'undefined' || navigator.onLine)) {
        void replayClinicalOutbox(owner, createRecord).catch(() => undefined);
      }
      return outcome;
    },
    [owner, refresh],
  );

  return { conflicts, refresh, resolve };
}
