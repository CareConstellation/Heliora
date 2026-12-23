import React from 'react';
import { render, waitFor } from '@testing-library/react';
import {
  CLINICAL_OUTBOX_SYNC_TAG,
  computeBackoffDelay,
  registerClinicalOutboxSync,
  replayClinicalOutbox,
  type ClinicalOutboxItem,
} from '@/lib/clinicalOutbox';
import { emitToast } from '@/components/ui/Toast';
import { useSessionSync } from '@/hooks/useSessionSync';
import { createRecord } from '@/services/api.service';
import type { NewRecordPayload } from '@/types';

jest.mock('@/components/ui/Toast', () => ({
  emitToast: jest.fn(),
}));

jest.mock('@/services/api.service', () => ({
  createRecord: jest.fn(),
}));

jest.mock('next/navigation', () => ({
  useRouter: () => ({ replace: jest.fn() }),
}));

jest.mock('@/lib/sessionSync', () => ({
  sessionSync: {
    initialize: jest.fn(),
    cleanup: jest.fn(),
    getLastActivityAt: () => Date.now(),
    resetInactivityTimer: jest.fn(),
  },
}));

const mockWalletState = { publicKey: 'GDOCTOR1', disconnect: jest.fn() };
jest.mock('@/store/useWalletStore', () => ({
  useWalletStore: () => mockWalletState,
}));

jest.mock('@/store/authStore', () => ({
  useAuthStore: Object.assign(
    () => ({
      clearAuth: jest.fn(),
      lockSession: jest.fn(),
      setLastActivityAt: jest.fn(),
    }),
    { getState: () => ({ walletAddress: 'GDOCTOR1', isLocked: false }) },
  ),
}));

// Lightweight in-memory IndexedDB fake for offline/online replay tests.
type StoredRecord = Record<string, unknown> & { id: string };
const fakeDbStore = new Map<string, StoredRecord>();

function installFakeIndexedDb() {
  const makeRequest = <T,>(resolver: () => T) => {
    const req: {
      result?: T;
      error?: Error | null;
      onsuccess?: (() => void) | null;
      onerror?: (() => void) | null;
    } = {};
    queueMicrotask(() => {
      try {
        req.result = resolver();
        req.onsuccess?.();
      } catch (err) {
        req.error = err as Error;
        req.onerror?.();
      }
    });
    return req;
  };

  Object.defineProperty(globalThis, 'indexedDB', {
    configurable: true,
    value: {
      open: () => {
        const db = {
          close: jest.fn(),
          createObjectStore: jest.fn(),
          transaction: () => {
            const tx: {
              oncomplete?: (() => void) | null;
              onabort?: (() => void) | null;
              onerror?: (() => void) | null;
              error?: Error | null;
              objectStore: () => Record<string, unknown>;
            } = {
              objectStore: () => ({
                add: (item: StoredRecord) => {
                  fakeDbStore.set(item.id, item);
                  queueMicrotask(() => tx.oncomplete?.());
                  return { result: item.id };
                },
                put: (item: StoredRecord) => {
                  fakeDbStore.set(item.id, item);
                  queueMicrotask(() => tx.oncomplete?.());
                  return { result: item.id };
                },
                get: (id: string) => {
                  const req = { result: fakeDbStore.get(id) };
                  queueMicrotask(() => tx.oncomplete?.());
                  return req;
                },
                getAll: () => {
                  const req = { result: Array.from(fakeDbStore.values()) };
                  queueMicrotask(() => tx.oncomplete?.());
                  return req;
                },
                delete: (id: string) => {
                  fakeDbStore.delete(id);
                  queueMicrotask(() => tx.oncomplete?.());
                  return { result: undefined };
                },
              }),
            };
            return tx;
          },
        };
        const openReq = makeRequest(() => db);
        return openReq;
      },
    },
  });
}

// Stub key provider to avoid needing a full IndexedDB key-store backend in jsdom.
let mockAesKey: CryptoKey;
jest.mock('@/lib/encryptedLocalStore', () => ({
  indexedDbKeyProvider: {
    getKey: () => Promise.resolve(mockAesKey),
  },
}));

const samplePayload = (label: string): NewRecordPayload => ({
  patientAddress: 'GPATIENT1',
  diagnosis: label,
  notes: `Note for ${label}`,
});

function setOnline(online: boolean) {
  Object.defineProperty(navigator, 'onLine', { configurable: true, value: online });
}

describe('clinicalOutbox background sync & replay (#342)', () => {
  beforeAll(async () => {
    installFakeIndexedDb();
    mockAesKey = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, true, [
      'encrypt',
      'decrypt',
    ]);
  });

  beforeEach(() => {
    fakeDbStore.clear();
    jest.clearAllMocks();
    setOnline(true);
  });

  it('registers SyncManager background sync task and falls back gracefully when unavailable', async () => {
    const register = jest.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'serviceWorker', {
      configurable: true,
      value: { ready: Promise.resolve({ sync: { register } }) },
    });

    await expect(registerClinicalOutboxSync()).resolves.toBe(true);
    expect(register).toHaveBeenCalledWith(CLINICAL_OUTBOX_SYNC_TAG);

    Object.defineProperty(navigator, 'serviceWorker', {
      configurable: true,
      value: { ready: Promise.resolve({}) },
    });
    await expect(registerClinicalOutboxSync()).resolves.toBe(false);
  });

  it('computes bounded exponential backoff delays deterministically', () => {
    expect(computeBackoffDelay(0, 500, 10_000, false)).toBe(500);
    expect(computeBackoffDelay(1, 500, 10_000, false)).toBe(1000);
    expect(computeBackoffDelay(2, 500, 10_000, false)).toBe(2000);
    expect(computeBackoffDelay(10, 500, 10_000, false)).toBe(10_000);
    // Equal jitter floors at cap / 2 when random() === 0
    expect(computeBackoffDelay(2, 500, 10_000, true, () => 0)).toBe(1000);
    expect(computeBackoffDelay(2, 500, 10_000, true, () => 1)).toBe(2000);
  });

  it('replays queued records sequentially (FIFO) with exponential backoff and emits success toast', async () => {
    const { enqueueClinicalRecord } = await import('@/lib/clinicalOutbox');
    const nowSpy = jest.spyOn(Date, 'now');
    nowSpy.mockReturnValueOnce(1000).mockReturnValueOnce(2000);
    await enqueueClinicalRecord('GDOCTOR1', samplePayload('First visit'));
    await enqueueClinicalRecord('GDOCTOR1', samplePayload('Follow-up'));
    nowSpy.mockRestore();

    const submittedOrder: string[] = [];
    const sleepCalls: number[] = [];
    const syncedItems: ClinicalOutboxItem[] = [];
    let firstAttempts = 0;

    const submit = jest.fn(async (payload: NewRecordPayload) => {
      if (payload.diagnosis === 'First visit' && firstAttempts < 2) {
        firstAttempts++;
        throw new Error('Temporary 503');
      }
      submittedOrder.push(payload.diagnosis);
    });

    const result = await replayClinicalOutbox('GDOCTOR1', submit, {
      maxRetries: 3,
      baseDelayMs: 100,
      jitter: false,
      sleep: async (ms) => {
        sleepCalls.push(ms);
      },
      onItemSynced: (item) => syncedItems.push(item),
    });

    expect(result).toEqual({
      syncedCount: 2,
      failedCount: 0,
      remainingCount: 0,
      conflictCount: 0,
      autoResolvedCount: 0,
    });
    expect(submittedOrder).toEqual(['First visit', 'Follow-up']);
    expect(sleepCalls).toEqual([100, 200]);
    expect(syncedItems).toHaveLength(2);
    expect(emitToast).toHaveBeenCalledWith('Synced 2 queued clinical records.', 'success');
  });

  it('stops on exhausted retries to preserve FIFO order and skips replay while offline', async () => {
    const { enqueueClinicalRecord, listClinicalOutbox } = await import('@/lib/clinicalOutbox');
    await enqueueClinicalRecord('GDOCTOR1', samplePayload('Record A'));
    await enqueueClinicalRecord('GDOCTOR1', samplePayload('Record B'));

    const offlineResult = await replayClinicalOutbox('GDOCTOR1', jest.fn(), {
      isOnline: () => false,
    });
    expect(offlineResult).toEqual({
      syncedCount: 0,
      failedCount: 0,
      remainingCount: 2,
      conflictCount: 0,
      autoResolvedCount: 0,
    });

    const submit = jest.fn().mockRejectedValue(new Error('Persistent failure'));
    const failResult = await replayClinicalOutbox('GDOCTOR1', submit, {
      maxRetries: 1,
      baseDelayMs: 50,
      jitter: false,
      sleep: async () => undefined,
    });

    expect(failResult).toEqual({
      syncedCount: 0,
      failedCount: 1,
      remainingCount: 2,
      conflictCount: 0,
      autoResolvedCount: 0,
    });
    expect(submit).toHaveBeenCalledTimes(2);
    const items = await listClinicalOutbox('GDOCTOR1');
    expect(items.every((item) => item.status === 'pending')).toBe(true);
    expect(emitToast).not.toHaveBeenCalled();
  });

  it('triggers outbox replay from useSessionSync on online and service-worker sync messages', async () => {
    const listeners = new Map<string, EventListener>();
    const swMock = {
      ready: Promise.resolve({ sync: { register: jest.fn().mockResolvedValue(undefined) } }),
      addEventListener: jest.fn((type: string, cb: EventListener) => listeners.set(type, cb)),
      removeEventListener: jest.fn(),
    };
    Object.defineProperty(navigator, 'serviceWorker', { configurable: true, value: swMock });
    (createRecord as jest.Mock).mockResolvedValue({ id: 'srv-1' });

    const { enqueueClinicalRecord } = await import('@/lib/clinicalOutbox');
    setOnline(false);
    await enqueueClinicalRecord('GDOCTOR1', samplePayload('Offline note'));

    function Harness() {
      useSessionSync();
      return null;
    }

    render(<Harness />);
    expect(createRecord).not.toHaveBeenCalled();

    setOnline(true);
    window.dispatchEvent(new Event('online'));
    await waitFor(() =>
      expect(emitToast).toHaveBeenCalledWith('Synced 1 queued clinical record.', 'success'),
    );
    expect(createRecord).toHaveBeenCalledTimes(1);

    // Service worker postMessage wake-up also triggers replay cleanly.
    await enqueueClinicalRecord('GDOCTOR1', samplePayload('SW wake note'));
    const messageHandler = listeners.get('message');
    messageHandler?.(new MessageEvent('message', { data: { type: 'heliora-sync-outbox' } }));
    await waitFor(() => expect(createRecord).toHaveBeenCalledTimes(2));
  });
});
