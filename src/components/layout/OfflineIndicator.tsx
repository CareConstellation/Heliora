'use client';

import { useCallback, useEffect, useState } from 'react';
import { CheckCircle2, CloudUpload, WifiOff } from 'lucide-react';
import { onAppEvent } from '@/lib/appEvents';
import { countUnsyncedClinicalOutbox } from '@/lib/clinicalOutbox';
import { useWalletStore } from '@/store/useWalletStore';

/** How long the green "back online" confirmation stays fully visible. */
export const SYNC_CONFIRMATION_MS = 4000;
/** Duration of the fade-out that follows the confirmation. */
export const FADE_OUT_MS = 600;

type Phase = 'online' | 'offline' | 'reconnected' | 'fading';

interface Props {
  /** Overrides {@link SYNC_CONFIRMATION_MS} (tests, stories). */
  confirmationMs?: number;
  /** Overrides {@link FADE_OUT_MS} (tests, stories). */
  fadeMs?: number;
}

function changes(count: number): string {
  return `${count} change${count === 1 ? '' : 's'}`;
}

/**
 * App-wide connectivity banner (#355).
 *
 * - Offline: a yellow banner with the number of clinical outbox items still
 *   waiting to sync for the connected wallet.
 * - Reconnected: a green confirmation that reports the sync progress, then
 *   fades out.
 *
 * The `role="status"` live region is always mounted (empty while online) so
 * assistive technology announces each transition politely.
 */
export default function OfflineIndicator({
  confirmationMs = SYNC_CONFIRMATION_MS,
  fadeMs = FADE_OUT_MS,
}: Props) {
  const publicKey = useWalletStore((state) => state.publicKey);
  const [phase, setPhase] = useState<Phase>('online');
  const [pendingCount, setPendingCount] = useState(0);

  const refreshCount = useCallback(async () => {
    if (!publicKey) {
      setPendingCount(0);
      return;
    }
    try {
      setPendingCount(await countUnsyncedClinicalOutbox(publicKey));
    } catch {
      // No IndexedDB (private browsing, SSR, tests): nothing can be queued.
      setPendingCount(0);
    }
  }, [publicKey]);

  useEffect(() => {
    if (typeof navigator !== 'undefined' && !navigator.onLine) setPhase('offline');
    void refreshCount();

    const handleOffline = () => {
      setPhase('offline');
      void refreshCount();
    };
    const handleOnline = () => {
      setPhase('reconnected');
      void refreshCount();
    };
    window.addEventListener('offline', handleOffline);
    window.addEventListener('online', handleOnline);
    const unsubscribe = onAppEvent('clinical-outbox:changed', () => {
      void refreshCount();
    });
    return () => {
      window.removeEventListener('offline', handleOffline);
      window.removeEventListener('online', handleOnline);
      unsubscribe();
    };
  }, [refreshCount]);

  useEffect(() => {
    if (phase === 'reconnected') {
      const timer = setTimeout(() => setPhase('fading'), confirmationMs);
      return () => clearTimeout(timer);
    }
    if (phase === 'fading') {
      const timer = setTimeout(() => setPhase('online'), fadeMs);
      return () => clearTimeout(timer);
    }
    return undefined;
  }, [phase, confirmationMs, fadeMs]);

  return (
    <div role="status" aria-live="polite" aria-atomic="true" data-testid="offline-indicator">
      {phase === 'offline' && (
        <div className="flex w-full flex-wrap items-center justify-center gap-x-2 gap-y-1 bg-amber-300 px-4 py-2 text-xs text-amber-950 shadow-sm">
          <WifiOff className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span className="font-semibold">You&apos;re offline.</span>
          {pendingCount > 0 ? (
            <span className="inline-flex items-center gap-1">
              <CloudUpload className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span
                data-testid="offline-pending-count"
                className="rounded-full bg-amber-950 px-1.5 py-0.5 font-mono text-2xs font-bold text-amber-100"
              >
                {pendingCount}
              </span>
              <span>{pendingCount === 1 ? 'change' : 'changes'} waiting to sync.</span>
            </span>
          ) : (
            <span>Changes you make are encrypted on this device and sync when you reconnect.</span>
          )}
        </div>
      )}

      {(phase === 'reconnected' || phase === 'fading') && (
        <div
          data-testid="online-confirmation"
          data-phase={phase}
          style={{ transitionDuration: `${fadeMs}ms` }}
          className={`flex w-full items-center justify-center gap-2 bg-emerald-700 px-4 py-2 text-xs text-white shadow-sm transition-opacity motion-reduce:transition-none ${
            phase === 'fading' ? 'opacity-0' : 'opacity-100'
          }`}
        >
          <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span className="font-semibold">Back online.</span>
          <span>
            {pendingCount > 0 ? `Syncing ${changes(pendingCount)}…` : 'All changes synced.'}
          </span>
        </div>
      )}
    </div>
  );
}
