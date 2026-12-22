import { Buffer } from 'buffer';
import { emitToast } from '@/components/ui/Toast';
import { indexedDbKeyProvider } from '@/lib/encryptedLocalStore';
import { emitAppEvent } from '@/lib/appEvents';
import { sectionsEqual, toRecordSections, type RecordSections } from '@/lib/threeWayMerge';
import type { NewRecordPayload } from '@/types';

export const CLINICAL_OUTBOX_SYNC_TAG = 'heliora-clinical-outbox';

/**
 * `conflict`: the backend answered 409 because the record changed on the server
 * while this edit was queued offline. The item is parked (never auto-replayed)
 * until a clinician merges it with {@link resolveClinicalOutboxConflict}.
 */
export type OutboxStatus = 'pending' | 'syncing' | 'synced' | 'conflict';
export type ClinicalSyncPolicy = 'server_wins' | 'client_wins' | 'manual_merge';

export interface OutboxReplayOptions {
  maxRetries?: number;
  baseDelayMs?: number;
  maxDelayMs?: number;
  jitter?: boolean;
  notify?: boolean;
  isOnline?: () => boolean;
  sleep?: (ms: number) => Promise<void>;
  random?: () => number;
  onItemSynced?: (item: ClinicalOutboxItem) => void;
  /** Called when an item is parked for a manual three-way merge. */
  onConflict?: (item: ClinicalOutboxItem) => void;
  /** Overrides the clinician's saved {@link ClinicalSyncPolicy} for 409 conflicts. */
  conflictPolicy?: ClinicalSyncPolicy;
}

export interface OutboxReplayResult {
  syncedCount: number;
  failedCount: number;
  /** Items still unsynced afterwards, including parked conflicts. */
  remainingCount: number;
  /** Items parked in `conflict` status during this replay. */
  conflictCount: number;
  /** 409 conflicts settled automatically by a `server_wins` / `client_wins` policy. */
  autoResolvedCount: number;
}

/** The server's current version of a record, as returned in a 409 body. */
export interface ServerRecordVersion {
  id: string;
  diagnosis: string;
  prescription?: string;
  notes?: string;
  /** Opaque optimistic-concurrency token (ETag, revision or CID). */
  version?: string;
  updatedAt?: string;
}

export interface ClinicalOutboxConflict {
  server: ServerRecordVersion;
  /** Common ancestor of the offline edit, or `null` when it has none. */
  base: RecordSections | null;
  detectedAt: number;
}

export interface ClinicalOutboxItem {
  id: string;
  status: OutboxStatus;
  createdAt: number;
  payload: NewRecordPayload;
  /** Version the offline edit started from, when it edits an existing record. */
  base?: RecordSections | null;
  /** Present while `status === 'conflict'`. */
  conflict?: ClinicalOutboxConflict;
}

export interface EnqueueClinicalRecordOptions {
  /**
   * Snapshot of the record before the offline edit. Enables a true three-way
   * merge if the server rejects the edit with 409; without it, every differing
   * section is treated as a conflict.
   */
  base?: RecordSections | null;
}

export type ClinicalConflictResolutionOutcome = 'requeued' | 'discarded';

export interface ClinicalResolutionAuditEntry {
  id: string;
  resolvedAt: number;
  policy: Exclude<ClinicalSyncPolicy, 'manual_merge'>;
  discardedClinicalNotes: boolean;
}

export interface ClinicalConflictResolution<T extends { notes?: string }> {
  payload: T | null;
  policy: ClinicalSyncPolicy;
  discardedClinicalNotes: boolean;
}

interface StoredItem {
  id: string;
  ownerHash: string;
  status: OutboxStatus;
  createdAt: number;
  updatedAt: number;
  iv: string;
  ciphertext: string;
  /** Encrypted {@link StoredContext}; absent on items queued before #353. */
  context?: { iv: string; ciphertext: string };
}

/** Merge metadata stored next to the payload; contains PHI, so it is encrypted. */
interface StoredContext {
  base?: RecordSections | null;
  conflict?: ClinicalOutboxConflict;
}

const DB_NAME = 'heliora-clinical-outbox';
const STORE_NAME = 'records';
const KEY_NAMESPACE = 'heliora-clinical-outbox';
const SETTINGS_NAMESPACE = 'heliora-clinical-sync';

function getLocalStorage(): Storage {
  if (typeof localStorage === 'undefined') throw new Error('Local storage is unavailable.');
  return localStorage;
}

function isClinicalSyncPolicy(value: unknown): value is ClinicalSyncPolicy {
  return value === 'server_wins' || value === 'client_wins' || value === 'manual_merge';
}

function isAuditEntry(value: unknown): value is ClinicalResolutionAuditEntry {
  if (!value || typeof value !== 'object') return false;
  const entry = value as Partial<ClinicalResolutionAuditEntry>;
  return (
    typeof entry.id === 'string' &&
    typeof entry.resolvedAt === 'number' &&
    (entry.policy === 'server_wins' || entry.policy === 'client_wins') &&
    typeof entry.discardedClinicalNotes === 'boolean'
  );
}

function readAuditEntries(value: string | null): ClinicalResolutionAuditEntry[] {
  if (!value) return [];
  const parsed: unknown = JSON.parse(value);
  if (!Array.isArray(parsed) || !parsed.every(isAuditEntry)) {
    throw new Error('Clinical sync audit history is invalid.');
  }
  return parsed;
}

export async function getClinicalSyncPolicy(owner: string): Promise<ClinicalSyncPolicy> {
  const hash = await ownerHash(owner);
  const stored = getLocalStorage().getItem(`${SETTINGS_NAMESPACE}:${hash}:policy`);
  if (stored === null) return 'manual_merge';
  if (!isClinicalSyncPolicy(stored)) throw new Error('Saved clinical sync policy is invalid.');
  return stored;
}

export async function setClinicalSyncPolicy(
  owner: string,
  policy: ClinicalSyncPolicy,
): Promise<void> {
  if (!isClinicalSyncPolicy(policy)) throw new Error('Clinical sync policy is invalid.');
  const hash = await ownerHash(owner);
  getLocalStorage().setItem(`${SETTINGS_NAMESPACE}:${hash}:policy`, policy);
}

export async function listClinicalResolutionAudit(
  owner: string,
): Promise<ClinicalResolutionAuditEntry[]> {
  const hash = await ownerHash(owner);
  return readAuditEntries(
    getLocalStorage().getItem(`${SETTINGS_NAMESPACE}:${hash}:audit`),
  ).sort((a, b) => b.resolvedAt - a.resolvedAt);
}

async function logClinicalResolution(
  owner: string,
  entry: ClinicalResolutionAuditEntry,
): Promise<void> {
  const hash = await ownerHash(owner);
  const storage = getLocalStorage();
  const key = `${SETTINGS_NAMESPACE}:${hash}:audit`;
  const entries = readAuditEntries(storage.getItem(key));
  storage.setItem(key, JSON.stringify([entry, ...entries].slice(0, 100)));
}

/** Applies a saved conflict policy and audits automated choices without storing note text. */
export async function resolveClinicalConflict<T extends { notes?: string }>(
  owner: string,
  serverPayload: T,
  clientPayload: T,
  configuredPolicy?: ClinicalSyncPolicy,
): Promise<ClinicalConflictResolution<T>> {
  const policy = configuredPolicy ?? (await getClinicalSyncPolicy(owner));
  if (policy === 'manual_merge') {
    return { payload: null, policy, discardedClinicalNotes: false };
  }

  const payload = policy === 'server_wins' ? serverPayload : clientPayload;
  const discardedClinicalNotes =
    policy === 'server_wins'
      ? Boolean(clientPayload.notes?.trim() && clientPayload.notes !== serverPayload.notes)
      : Boolean(serverPayload.notes?.trim() && serverPayload.notes !== clientPayload.notes);
  await logClinicalResolution(owner, {
    id: crypto.randomUUID(),
    resolvedAt: Date.now(),
    policy,
    discardedClinicalNotes,
  });
  return { payload, policy, discardedClinicalNotes };
}

function openDatabase(): Promise<IDBDatabase> {
  if (typeof indexedDB === 'undefined')
    return Promise.reject(new Error('IndexedDB is unavailable.'));
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE_NAME, { keyPath: 'id' });
    request.onerror = () => reject(request.error);
    request.onsuccess = () => resolve(request.result);
  });
}

function ownerHash(owner: string): Promise<string> {
  return crypto.subtle
    .digest('SHA-256', new TextEncoder().encode(owner))
    .then((hash) => Buffer.from(new Uint8Array(hash)).toString('hex'));
}

function runTransaction<T>(
  mode: IDBTransactionMode,
  action: (store: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  return openDatabase().then(
    (db) =>
      new Promise<T>((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, mode);
        const request = action(tx.objectStore(STORE_NAME));
        tx.oncomplete = () => {
          db.close();
          resolve(request.result);
        };
        tx.onabort = () => {
          db.close();
          reject(request.error ?? tx.error);
        };
        tx.onerror = () => {
          db.close();
          reject(tx.error);
        };
      }),
  );
}

function aad(owner: string, id: string): ArrayBuffer {
  return new TextEncoder().encode(`${KEY_NAMESPACE}:${owner}:${id}`).buffer as ArrayBuffer;
}

// The context is bound to a different AAD than the payload so the two
// ciphertexts cannot be swapped for one another.
const contextAadId = (id: string) => `${id}:context`;

async function encryptJson(owner: string, aadId: string, value: unknown) {
  const key = await indexedDbKeyProvider.getKey(KEY_NAMESPACE);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  // Pass the IV view, not `iv.buffer`: both are valid BufferSources in browsers,
  // but a cross-realm ArrayBuffer is rejected by Node's WebCrypto under Jest.
  const ciphertext = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv, additionalData: aad(owner, aadId) },
    key,
    new TextEncoder().encode(JSON.stringify(value)),
  );
  return {
    iv: Buffer.from(iv).toString('base64'),
    ciphertext: Buffer.from(new Uint8Array(ciphertext)).toString('base64'),
  };
}

async function decryptJson<T>(
  owner: string,
  aadId: string,
  sealed: { iv: string; ciphertext: string },
): Promise<T> {
  const key = await indexedDbKeyProvider.getKey(KEY_NAMESPACE);
  const plaintext = await crypto.subtle.decrypt(
    {
      name: 'AES-GCM',
      iv: Uint8Array.from(Buffer.from(sealed.iv, 'base64')),
      additionalData: aad(owner, aadId),
    },
    key,
    new Uint8Array(Buffer.from(sealed.ciphertext, 'base64')),
  );
  return JSON.parse(new TextDecoder().decode(plaintext)) as T;
}

const encrypt = (owner: string, id: string, payload: NewRecordPayload) =>
  encryptJson(owner, id, payload);

const decrypt = (owner: string, item: StoredItem) =>
  decryptJson<NewRecordPayload>(owner, item.id, item);

const encryptContext = (owner: string, id: string, context: StoredContext) =>
  encryptJson(owner, contextAadId(id), context);

async function decryptContext(owner: string, item: StoredItem): Promise<StoredContext> {
  if (!item.context) return {};
  return decryptJson<StoredContext>(owner, contextAadId(item.id), item.context);
}

function notifyOutboxChanged(): void {
  emitAppEvent('clinical-outbox:changed', {});
}

export async function enqueueClinicalRecord(
  owner: string,
  payload: NewRecordPayload,
  options: EnqueueClinicalRecordOptions = {},
): Promise<string> {
  const id = crypto.randomUUID();
  const encrypted = await encrypt(owner, id, payload);
  const context = options.base ? await encryptContext(owner, id, { base: options.base }) : null;
  const hash = await ownerHash(owner);
  const now = Date.now();
  await runTransaction('readwrite', (store) =>
    store.add({
      id,
      ownerHash: hash,
      status: 'pending',
      createdAt: now,
      updatedAt: now,
      ...encrypted,
      ...(context ? { context } : {}),
    } satisfies StoredItem),
  );
  notifyOutboxChanged();
  // Schedule background sync when supported; online-event replay remains as fallback.
  void registerClinicalOutboxSync();
  return id;
}

export async function listClinicalOutbox(owner: string): Promise<ClinicalOutboxItem[]> {
  const hash = await ownerHash(owner);
  const all = (await runTransaction('readonly', (store) => store.getAll())) as StoredItem[];
  const items = await Promise.all(
    all
      .filter((item) => item.ownerHash === hash)
      .map(async (item): Promise<ClinicalOutboxItem> => {
        const context = await decryptContext(owner, item);
        return {
          id: item.id,
          status: item.status === 'syncing' ? ('pending' as const) : item.status,
          createdAt: item.createdAt,
          payload: await decrypt(owner, item),
          ...(context.base !== undefined ? { base: context.base } : {}),
          ...(item.status === 'conflict' && context.conflict ? { conflict: context.conflict } : {}),
        };
      }),
  );
  return items.sort((a, b) => b.createdAt - a.createdAt);
}

/**
 * Counts the owner's unsynced items (pending, syncing or in conflict) without
 * decrypting anything, so it is cheap enough for an always-visible indicator.
 */
export async function countUnsyncedClinicalOutbox(owner: string): Promise<number> {
  const hash = await ownerHash(owner);
  const all = (await runTransaction('readonly', (store) => store.getAll())) as StoredItem[];
  return all.filter((item) => item.ownerHash === hash && item.status !== 'synced').length;
}

async function getStoredItem(id: string): Promise<StoredItem | undefined> {
  return (await runTransaction('readonly', (store) => store.get(id))) as StoredItem | undefined;
}

async function putStoredItem(item: StoredItem): Promise<void> {
  await runTransaction('readwrite', (store) => store.put(item));
  notifyOutboxChanged();
}

export async function setClinicalOutboxStatus(id: string, status: OutboxStatus): Promise<void> {
  const item = await getStoredItem(id);
  if (!item) return;
  await putStoredItem({ ...item, status, updatedAt: Date.now() });
}

export async function removeClinicalOutboxItem(id: string): Promise<void> {
  await runTransaction('readwrite', (store) => store.delete(id));
  notifyOutboxChanged();
}

/* ─── 409 conflict detection & three-way merge resolution (#353) ─── */

function isServerRecordVersion(value: unknown): value is ServerRecordVersion {
  if (!value || typeof value !== 'object') return false;
  const record = value as Record<string, unknown>;
  const optionalString = (key: string) =>
    record[key] === undefined || record[key] === null || typeof record[key] === 'string';
  return (
    typeof record.id === 'string' &&
    typeof record.diagnosis === 'string' &&
    optionalString('prescription') &&
    optionalString('notes') &&
    optionalString('version') &&
    optionalString('updatedAt')
  );
}

/**
 * Extracts the server's current record from a 409 Conflict raised by the API
 * layer (`ApiError` with `data: { current: MedicalRecord & { version } }`).
 * Returns `null` for any other error, including a 409 without a usable body:
 * without the server version there is nothing to merge against, so that case
 * is retried like an ordinary failure instead of being parked.
 */
export function parseRecordConflict(error: unknown): ServerRecordVersion | null {
  if (!error || typeof error !== 'object') return null;
  const { status, data } = error as { status?: unknown; data?: unknown };
  if (status !== 409 || !data || typeof data !== 'object') return null;
  const current = (data as { current?: unknown }).current;
  if (!isServerRecordVersion(current)) return null;
  return {
    id: current.id,
    diagnosis: current.diagnosis,
    ...(current.prescription ? { prescription: current.prescription } : {}),
    ...(current.notes ? { notes: current.notes } : {}),
    ...(current.version ? { version: current.version } : {}),
    ...(current.updatedAt ? { updatedAt: current.updatedAt } : {}),
  };
}

/** Records an automated policy decision in the audit log (no note text is stored). */
function auditAutomatedResolution(
  owner: string,
  server: ServerRecordVersion,
  offline: NewRecordPayload,
  policy: 'server_wins' | 'client_wins',
) {
  return resolveClinicalConflict<{ notes?: string }>(
    owner,
    { notes: server.notes ?? '' },
    { notes: offline.notes ?? '' },
    policy,
  );
}

/** The token sent as {@link NewRecordPayload.baseVersion} after a merge. */
function concurrencyToken(server: ServerRecordVersion): string | undefined {
  return server.version ?? server.updatedAt;
}

async function parkConflict(
  owner: string,
  item: ClinicalOutboxItem,
  server: ServerRecordVersion,
): Promise<ClinicalOutboxItem> {
  const stored = await getStoredItem(item.id);
  const conflict: ClinicalOutboxConflict = {
    server,
    base: item.base ?? null,
    detectedAt: Date.now(),
  };
  if (stored) {
    const context = await encryptContext(owner, item.id, { base: conflict.base, conflict });
    await putStoredItem({ ...stored, status: 'conflict', updatedAt: Date.now(), context });
  }
  return { ...item, status: 'conflict', conflict };
}

/**
 * Applies a clinician's merged sections to a parked conflict.
 *
 * - If the merge equals the server version, the offline edit has nothing left
 *   to contribute and the item is removed (`'discarded'`).
 * - Otherwise the payload is rewritten with the merged sections plus the
 *   server's concurrency token, the server version becomes the new merge base,
 *   and the item is re-queued as `pending` (`'requeued'`) for the next replay.
 *
 * @throws {Error} If the item does not exist or is not in conflict.
 */
export async function resolveClinicalOutboxConflict(
  owner: string,
  id: string,
  merged: RecordSections,
): Promise<ClinicalConflictResolutionOutcome> {
  const stored = await getStoredItem(id);
  if (!stored || stored.status !== 'conflict') {
    throw new Error('This queued record is no longer in conflict.');
  }
  const [payload, context] = await Promise.all([
    decrypt(owner, stored),
    decryptContext(owner, stored),
  ]);
  const conflict = context.conflict;
  if (!conflict) throw new Error('Conflict details for this queued record are missing.');

  const serverSections = toRecordSections(conflict.server);
  if (sectionsEqual(merged, serverSections)) {
    await removeClinicalOutboxItem(id);
    return 'discarded';
  }

  const token = concurrencyToken(conflict.server);
  const { diagnosisCode, baseVersion: _previousBase, ...rest } = payload;
  const nextPayload: NewRecordPayload = {
    ...rest,
    diagnosis: merged.diagnosis,
    prescription: merged.prescription,
    notes: merged.notes,
    // A picked diagnosis code only describes the offline diagnosis text.
    ...(diagnosisCode && merged.diagnosis.trim() === payload.diagnosis.trim()
      ? { diagnosisCode }
      : {}),
    ...(token ? { baseVersion: token } : {}),
  };

  const [sealedPayload, sealedContext] = await Promise.all([
    encrypt(owner, id, nextPayload),
    encryptContext(owner, id, { base: serverSections }),
  ]);
  await putStoredItem({
    ...stored,
    ...sealedPayload,
    context: sealedContext,
    status: 'pending',
    updatedAt: Date.now(),
  });
  void registerClinicalOutboxSync();
  return 'requeued';
}

/* ─── Background Sync registration & sequential replay (#342) ────── */

const DEFAULT_MAX_RETRIES = 3;
const DEFAULT_BASE_DELAY_MS = 500;
const DEFAULT_MAX_DELAY_MS = 30_000;

// Ensures at most one concurrent replay loop runs per owner (O(1) lookup).
const activeReplays = new Map<string, Promise<OutboxReplayResult>>();

interface SyncCapableRegistration extends ServiceWorkerRegistration {
  sync?: { register: (tag: string) => Promise<void> };
}

/**
 * Registers the `SyncManager` background sync task for the clinical outbox.
 * Returns `true` if registered, or `false` when unsupported/blocked so callers
 * can rely on the `online` event fallback without throwing.
 */
export async function registerClinicalOutboxSync(): Promise<boolean> {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return false;
  try {
    const registration = (await navigator.serviceWorker.ready) as SyncCapableRegistration;
    if (!registration?.sync?.register) return false;
    await registration.sync.register(CLINICAL_OUTBOX_SYNC_TAG);
    return true;
  } catch {
    return false;
  }
}

/**
 * Computes a bounded exponential backoff delay (equal jitter by default to
 * prevent synchronized retry storms while guaranteeing a floor of cap/2).
 */
export function computeBackoffDelay(
  attempt: number,
  baseDelayMs = DEFAULT_BASE_DELAY_MS,
  maxDelayMs = DEFAULT_MAX_DELAY_MS,
  jitter = true,
  random: () => number = Math.random,
): number {
  const cap = Math.min(maxDelayMs, baseDelayMs * 2 ** Math.max(0, attempt));
  return jitter ? Math.round(cap * (0.5 + 0.5 * random())) : cap;
}

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function defaultIsOnline(): boolean {
  return typeof navigator === 'undefined' ? true : navigator.onLine;
}

async function runSequentialReplay(
  owner: string,
  submit: (payload: NewRecordPayload) => Promise<unknown>,
  options: OutboxReplayOptions,
): Promise<OutboxReplayResult> {
  const maxRetries = options.maxRetries ?? DEFAULT_MAX_RETRIES;
  const baseDelayMs = options.baseDelayMs ?? DEFAULT_BASE_DELAY_MS;
  const maxDelayMs = options.maxDelayMs ?? DEFAULT_MAX_DELAY_MS;
  const jitter = options.jitter ?? true;
  const isOnline = options.isOnline ?? defaultIsOnline;
  const sleep = options.sleep ?? defaultSleep;
  const random = options.random ?? Math.random;

  if (!isOnline()) {
    const queued = (await listClinicalOutbox(owner)).filter((item) => item.status !== 'synced');
    return {
      syncedCount: 0,
      failedCount: 0,
      remainingCount: queued.length,
      conflictCount: 0,
      autoResolvedCount: 0,
    };
  }

  const all = await listClinicalOutbox(owner);
  const alreadyParked = all.filter((item) => item.status === 'conflict').length;
  // Sort oldest-first (FIFO) so dependent clinical updates replay in causal order.
  // Parked conflicts wait for a clinician and are never replayed automatically.
  const pending = all
    .filter((item) => item.status === 'pending')
    .sort((a, b) => a.createdAt - b.createdAt);

  let syncedCount = 0;
  let failedCount = 0;
  let conflictCount = 0;
  let autoResolvedCount = 0;
  let discardedCount = 0;
  let policy: ClinicalSyncPolicy | undefined = options.conflictPolicy;

  for (let i = 0; i < pending.length; i++) {
    const item = pending[i]!;
    if (!isOnline()) break;

    await setClinicalOutboxStatus(item.id, 'syncing');

    let payload = item.payload;
    let delivered = false;
    let conflict: ServerRecordVersion | null = null;
    let forcedClientWrite = false;
    for (let attempt = 0; attempt <= maxRetries; attempt++) {
      try {
        await submit(payload);
        delivered = true;
        break;
      } catch (error) {
        const serverVersion = parseRecordConflict(error);
        if (serverVersion) {
          // A 409 is a deterministic answer, not a transient fault: never back off on it.
          policy ??= await getClinicalSyncPolicy(owner).catch(() => 'manual_merge' as const);
          if (policy === 'client_wins' && !forcedClientWrite) {
            await auditAutomatedResolution(owner, serverVersion, payload, 'client_wins');
            const token = concurrencyToken(serverVersion);
            payload = { ...payload, ...(token ? { baseVersion: token } : {}) };
            forcedClientWrite = true;
            attempt--; // the forced rewrite does not consume a retry
            continue;
          }
          conflict = serverVersion;
          break;
        }
        if (attempt === maxRetries || !isOnline()) break;
        await sleep(computeBackoffDelay(attempt, baseDelayMs, maxDelayMs, jitter, random));
      }
    }

    if (delivered) {
      await setClinicalOutboxStatus(item.id, 'synced');
      syncedCount++;
      if (forcedClientWrite) autoResolvedCount++;
      options.onItemSynced?.(item);
    } else if (conflict && policy === 'server_wins') {
      await auditAutomatedResolution(owner, conflict, payload, 'server_wins');
      await removeClinicalOutboxItem(item.id);
      autoResolvedCount++;
      discardedCount++;
    } else if (conflict) {
      // Park it and keep going: one record's conflict must not hold every other
      // patient's queued notes hostage behind a modal.
      const parked = await parkConflict(owner, item, conflict);
      conflictCount++;
      options.onConflict?.(parked);
    } else {
      // Revert to pending and stop to preserve strict FIFO ordering.
      await setClinicalOutboxStatus(item.id, 'pending');
      failedCount++;
      break;
    }
  }

  if (options.notify !== false) {
    if (syncedCount > 0) {
      emitToast(
        `Synced ${syncedCount} queued clinical record${syncedCount === 1 ? '' : 's'}.`,
        'success',
      );
    }
    if (conflictCount > 0) {
      emitToast(
        `${conflictCount} queued clinical record${conflictCount === 1 ? '' : 's'} changed on the server while you were offline. Review and merge ${conflictCount === 1 ? 'it' : 'them'} in the clinical outbox.`,
        'warning',
      );
    }
  }

  return {
    syncedCount,
    failedCount,
    // Parked conflicts (old and new) stay unsynced; server-wins discards do not.
    remainingCount: pending.length - syncedCount - discardedCount + alreadyParked,
    conflictCount,
    autoResolvedCount,
  };
}

/**
 * Replays pending clinical outbox items sequentially (FIFO) with bounded
 * exponential backoff and per-owner concurrency deduplication. Emits a success
 * toast when one or more queued records finish syncing.
 */
export function replayClinicalOutbox(
  owner: string,
  submit: (payload: NewRecordPayload) => Promise<unknown>,
  options: OutboxReplayOptions = {},
): Promise<OutboxReplayResult> {
  const existing = activeReplays.get(owner);
  if (existing) return existing;

  const task = runSequentialReplay(owner, submit, options).finally(() => {
    activeReplays.delete(owner);
  });
  activeReplays.set(owner, task);
  return task;
}
