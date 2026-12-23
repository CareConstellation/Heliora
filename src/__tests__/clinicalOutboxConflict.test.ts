import {
  countUnsyncedClinicalOutbox,
  enqueueClinicalRecord,
  listClinicalOutbox,
  listClinicalResolutionAudit,
  parseRecordConflict,
  replayClinicalOutbox,
  resolveClinicalOutboxConflict,
  setClinicalSyncPolicy,
} from '@/lib/clinicalOutbox';
import { onAppEvent } from '@/lib/appEvents';
import { emitToast } from '@/components/ui/Toast';
import type { NewRecordPayload } from '@/types';
import { installFakeIndexedDb, type FakeStoredRecord } from './fixtures/fakeIndexedDb';

jest.mock('@/components/ui/Toast', () => ({ emitToast: jest.fn() }));

let mockAesKey: CryptoKey;
jest.mock('@/lib/encryptedLocalStore', () => ({
  indexedDbKeyProvider: { getKey: () => Promise.resolve(mockAesKey) },
}));

const OWNER = 'GDOCTORCONFLICT';

const offlinePayload = (overrides: Partial<NewRecordPayload> = {}): NewRecordPayload => ({
  patientAddress: 'GPATIENT1',
  diagnosis: 'Hypertension',
  prescription: 'Lisinopril 20mg',
  notes: 'BP rechecked at home: 148/92.',
  ...overrides,
});

const serverCurrent = {
  id: 'rec-42',
  diagnosis: 'Hypertension',
  prescription: 'Lisinopril 10mg',
  notes: 'Labs ordered by Dr. Okafor.',
  version: 'etag-7',
  updatedAt: '2026-12-21T10:00:00.000Z',
};

const conflictError = (current: unknown = serverCurrent) => ({
  message: 'Conflict',
  status: 409,
  code: 'ERR_BAD_REQUEST',
  data: { current },
});

const noSleep = { sleep: () => Promise.resolve(), isOnline: () => true, jitter: false } as const;

let db: Map<string, FakeStoredRecord>;

beforeAll(async () => {
  mockAesKey = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, [
    'encrypt',
    'decrypt',
  ]);
});

beforeEach(() => {
  db = installFakeIndexedDb();
  localStorage.clear();
  jest.clearAllMocks();
});

describe('parseRecordConflict', () => {
  it('extracts the server version from a 409 ApiError body', () => {
    expect(parseRecordConflict(conflictError())).toEqual(serverCurrent);
  });

  it('ignores non-409 errors and 409s without a usable body', () => {
    expect(parseRecordConflict({ status: 500, data: { current: serverCurrent } })).toBeNull();
    expect(parseRecordConflict({ status: 409, data: {} })).toBeNull();
    expect(parseRecordConflict({ status: 409, data: { current: { id: 1 } } })).toBeNull();
    expect(parseRecordConflict(new Error('offline'))).toBeNull();
    expect(parseRecordConflict(null)).toBeNull();
  });
});

describe('clinical outbox 409 conflict handling (#353)', () => {
  it('parks a 409 as a conflict without retrying, and keeps replaying other items', async () => {
    const first = await enqueueClinicalRecord(OWNER, offlinePayload({ diagnosis: 'First' }));
    await new Promise((r) => setTimeout(r, 2));
    await enqueueClinicalRecord(
      OWNER,
      offlinePayload({ diagnosis: 'Second', patientAddress: 'GPATIENT2' }),
    );

    const submit = jest
      .fn()
      .mockRejectedValueOnce(conflictError())
      .mockResolvedValueOnce({ id: 'rec-new' });
    const onConflict = jest.fn();

    const result = await replayClinicalOutbox(OWNER, submit, { ...noSleep, onConflict });

    expect(submit).toHaveBeenCalledTimes(2); // 409 is not retried with backoff
    expect(result).toMatchObject({
      syncedCount: 1,
      conflictCount: 1,
      failedCount: 0,
      remainingCount: 1,
      autoResolvedCount: 0,
    });
    expect(onConflict).toHaveBeenCalledWith(
      expect.objectContaining({ id: first, status: 'conflict', conflict: expect.any(Object) }),
    );

    const items = await listClinicalOutbox(OWNER);
    const parked = items.find((item) => item.id === first)!;
    expect(parked.status).toBe('conflict');
    expect(parked.conflict?.server).toEqual(serverCurrent);
    expect(parked.conflict?.base).toBeNull();
    expect(emitToast).toHaveBeenCalledWith(
      expect.stringMatching(/changed on the server/),
      'warning',
    );
  });

  it('never replays a parked conflict automatically', async () => {
    await enqueueClinicalRecord(OWNER, offlinePayload());
    await replayClinicalOutbox(OWNER, jest.fn().mockRejectedValue(conflictError()), noSleep);

    const submit = jest.fn().mockResolvedValue({});
    const result = await replayClinicalOutbox(OWNER, submit, noSleep);
    expect(submit).not.toHaveBeenCalled();
    expect(result.remainingCount).toBe(1);
    expect(await countUnsyncedClinicalOutbox(OWNER)).toBe(1);
  });

  it('keeps the conflict details encrypted at rest', async () => {
    await enqueueClinicalRecord(OWNER, offlinePayload(), {
      base: { diagnosis: 'Hypertension', prescription: 'Lisinopril 10mg', notes: '' },
    });
    await replayClinicalOutbox(OWNER, jest.fn().mockRejectedValue(conflictError()), noSleep);

    const raw = JSON.stringify(Array.from(db.values()));
    expect(raw).not.toContain('Labs ordered');
    expect(raw).not.toContain('Lisinopril');

    const [item] = await listClinicalOutbox(OWNER);
    expect(item!.conflict?.base).toEqual({
      diagnosis: 'Hypertension',
      prescription: 'Lisinopril 10mg',
      notes: '',
    });
  });

  it('still treats a 409 without a server version as an ordinary failure', async () => {
    await enqueueClinicalRecord(OWNER, offlinePayload());
    const submit = jest.fn().mockRejectedValue({ status: 409, data: {} });
    const result = await replayClinicalOutbox(OWNER, submit, { ...noSleep, maxRetries: 1 });
    expect(result).toMatchObject({ failedCount: 1, conflictCount: 0 });
    expect((await listClinicalOutbox(OWNER))[0]!.status).toBe('pending');
  });

  it('server_wins policy discards the offline edit and audits it', async () => {
    await setClinicalSyncPolicy(OWNER, 'server_wins');
    await enqueueClinicalRecord(OWNER, offlinePayload());

    const result = await replayClinicalOutbox(
      OWNER,
      jest.fn().mockRejectedValue(conflictError()),
      noSleep,
    );

    expect(result).toMatchObject({ autoResolvedCount: 1, conflictCount: 0, remainingCount: 0 });
    expect(await listClinicalOutbox(OWNER)).toHaveLength(0);
    const [audit] = await listClinicalResolutionAudit(OWNER);
    expect(audit).toMatchObject({ policy: 'server_wins', discardedClinicalNotes: true });
  });

  it('client_wins policy re-submits once with the server concurrency token', async () => {
    await enqueueClinicalRecord(OWNER, offlinePayload());
    const submit = jest.fn().mockRejectedValueOnce(conflictError()).mockResolvedValueOnce({});

    const result = await replayClinicalOutbox(OWNER, submit, {
      ...noSleep,
      conflictPolicy: 'client_wins',
      maxRetries: 0,
    });

    expect(submit).toHaveBeenCalledTimes(2);
    expect(submit.mock.calls[1]![0]).toMatchObject({
      baseVersion: 'etag-7',
      diagnosis: 'Hypertension',
    });
    expect(result).toMatchObject({ syncedCount: 1, autoResolvedCount: 1 });
  });

  it('client_wins parks the item if the forced write conflicts again', async () => {
    await enqueueClinicalRecord(OWNER, offlinePayload());
    const submit = jest.fn().mockRejectedValue(conflictError());
    const result = await replayClinicalOutbox(OWNER, submit, {
      ...noSleep,
      conflictPolicy: 'client_wins',
    });
    expect(submit).toHaveBeenCalledTimes(2);
    expect(result.conflictCount).toBe(1);
  });
});

describe('resolveClinicalOutboxConflict', () => {
  async function parkOne(
    payload = offlinePayload({
      diagnosisCode: { code: 'I10', system: 'ICD-10-CM', display: 'Hypertension' },
    }),
  ) {
    const id = await enqueueClinicalRecord(OWNER, payload);
    await replayClinicalOutbox(OWNER, jest.fn().mockRejectedValue(conflictError()), noSleep);
    return id;
  }

  it('re-queues the merged sections with the server version as the new base', async () => {
    const id = await parkOne();
    const merged = {
      diagnosis: 'Hypertension',
      prescription: 'Lisinopril 20mg',
      notes: 'Labs ordered by Dr. Okafor.\n\nBP rechecked at home: 148/92.',
    };

    await expect(resolveClinicalOutboxConflict(OWNER, id, merged)).resolves.toBe('requeued');

    const [item] = await listClinicalOutbox(OWNER);
    expect(item!.status).toBe('pending');
    expect(item!.conflict).toBeUndefined();
    expect(item!.payload).toMatchObject({
      ...merged,
      baseVersion: 'etag-7',
      patientAddress: 'GPATIENT1',
    });
    expect(item!.payload.diagnosisCode?.code).toBe('I10');
    expect(item!.base).toEqual({
      diagnosis: 'Hypertension',
      prescription: 'Lisinopril 10mg',
      notes: 'Labs ordered by Dr. Okafor.',
    });

    const submit = jest.fn().mockResolvedValue({});
    await replayClinicalOutbox(OWNER, submit, noSleep);
    expect(submit).toHaveBeenCalledWith(expect.objectContaining({ baseVersion: 'etag-7' }));
  });

  it('drops a diagnosis code that no longer matches the merged diagnosis', async () => {
    const id = await parkOne();
    await resolveClinicalOutboxConflict(OWNER, id, {
      diagnosis: 'Essential hypertension, uncontrolled',
      prescription: 'Lisinopril 20mg',
      notes: 'x',
    });
    const [item] = await listClinicalOutbox(OWNER);
    expect(item!.payload.diagnosisCode).toBeUndefined();
  });

  it('discards the offline item when the merge keeps the server version', async () => {
    const id = await parkOne();
    await expect(
      resolveClinicalOutboxConflict(OWNER, id, {
        diagnosis: serverCurrent.diagnosis,
        prescription: serverCurrent.prescription,
        notes: serverCurrent.notes,
      }),
    ).resolves.toBe('discarded');
    expect(await listClinicalOutbox(OWNER)).toHaveLength(0);
  });

  it('rejects items that are not in conflict', async () => {
    const id = await enqueueClinicalRecord(OWNER, offlinePayload());
    await expect(
      resolveClinicalOutboxConflict(OWNER, id, { diagnosis: 'x', prescription: '', notes: '' }),
    ).rejects.toThrow(/no longer in conflict/);
  });

  it('announces outbox changes for live indicators', async () => {
    const listener = jest.fn();
    const unsubscribe = onAppEvent('clinical-outbox:changed', listener);
    await enqueueClinicalRecord(OWNER, offlinePayload());
    expect(listener).toHaveBeenCalled();
    unsubscribe();
  });
});
