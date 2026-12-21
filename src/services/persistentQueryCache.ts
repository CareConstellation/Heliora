import { QueryClient } from '@tanstack/react-query';
import { persistQueryClient, Persister, PersistedClient } from '@tanstack/react-query-persist-client';
import { get, set, del } from 'idb-keyval';
import { eventManager, ContractEvent, EventType } from '@/lib/contractEventListener';

export const STORAGE_KEY = 'heliora-query-cache';
export const ENCRYPTION_KEY_STORAGE_KEY = 'heliora-encryption-key';
export const CACHE_TIMESTAMP_KEY = 'heliora-cache-timestamp';
export const GARBAGE_COLLECTION_INTERVAL = 24 * 60 * 60 * 1000;
const BASE64_CHUNK_SIZE = 8192;

export interface AsyncStorageAdapter {
  getItem: (key: string) => Promise<string | null>;
  setItem: (key: string, value: string) => Promise<void>;
  removeItem: (key: string) => Promise<void>;
}

export interface CreateAsyncStoragePersisterOptions {
  storage: AsyncStorageAdapter;
  key?: string;
  maxAge?: number;
  serialize?: (client: PersistedClient) => Promise<string> | string;
  deserialize?: (cachedString: string) => Promise<PersistedClient> | PersistedClient;
}

export interface EncryptedCacheData {
  data: string;
  iv: string;
  timestamp: number;
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += BASE64_CHUNK_SIZE) {
    const chunk = bytes.subarray(i, i + BASE64_CHUNK_SIZE);
    binary += String.fromCharCode(...chunk);
  }
  return btoa(binary);
}

function base64ToBytes(encoded: string): Uint8Array<ArrayBuffer> {
  const binary = atob(encoded);
  const buffer = new ArrayBuffer(binary.length);
  const bytes = new Uint8Array(buffer);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function isEncryptedCacheData(value: unknown): value is EncryptedCacheData {
  if (!value || typeof value !== 'object') return false;
  const candidate = value as Partial<EncryptedCacheData>;
  return (
    typeof candidate.data === 'string' &&
    typeof candidate.iv === 'string' &&
    typeof candidate.timestamp === 'number' &&
    Number.isFinite(candidate.timestamp)
  );
}

let encryptionKey: CryptoKey | null = null;
let queryClient: QueryClient | null = null;
let unsubscribePersister: (() => void) | null = null;
let garbageCollectionInterval: ReturnType<typeof setInterval> | null = null;
let eventListenerId: string | null = null;

export function resetEphemeralSessionKey(): void {
  encryptionKey = null;
  if (typeof window !== 'undefined' && window.sessionStorage) {
    try {
      sessionStorage.removeItem(ENCRYPTION_KEY_STORAGE_KEY);
    } catch {
      // Ignore sessionStorage errors
    }
  }
}

export async function getOrCreateEphemeralSessionKey(): Promise<CryptoKey> {
  if (encryptionKey) return encryptionKey;

  if (typeof window !== 'undefined' && window.sessionStorage) {
    try {
      const storedKey = sessionStorage.getItem(ENCRYPTION_KEY_STORAGE_KEY);
      if (storedKey) {
        encryptionKey = await crypto.subtle.importKey(
          'jwk',
          JSON.parse(storedKey),
          { name: 'AES-GCM', length: 256 },
          true,
          ['encrypt', 'decrypt']
        );
        return encryptionKey;
      }
    } catch {
      // Ignore and generate new key
    }
  }

  encryptionKey = await crypto.subtle.generateKey(
    { name: 'AES-GCM', length: 256 },
    true,
    ['encrypt', 'decrypt']
  );

  if (typeof window !== 'undefined' && window.sessionStorage) {
    try {
      const exportedKey = await crypto.subtle.exportKey('jwk', encryptionKey);
      sessionStorage.setItem(ENCRYPTION_KEY_STORAGE_KEY, JSON.stringify(exportedKey));
    } catch {
      // Ignore sessionStorage errors
    }
  }

  return encryptionKey;
}

export async function encryptData(data: unknown): Promise<EncryptedCacheData> {
  const key = await getOrCreateEphemeralSessionKey();
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const encodedData = new TextEncoder().encode(JSON.stringify(data));

  const encrypted = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv },
    key,
    encodedData
  );

  return {
    data: bytesToBase64(new Uint8Array(encrypted)),
    iv: bytesToBase64(iv),
    timestamp: Date.now(),
  };
}

export async function decryptData(encryptedData: EncryptedCacheData): Promise<unknown> {
  if (!isEncryptedCacheData(encryptedData)) {
    throw new Error('Encrypted cache envelope is malformed.');
  }
  const key = await getOrCreateEphemeralSessionKey();
  const iv = base64ToBytes(encryptedData.iv);
  const data = base64ToBytes(encryptedData.data);

  const decrypted = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv },
    key,
    data
  );

  return JSON.parse(new TextDecoder().decode(decrypted));
}

/**
 * `idb-keyval`-backed {@link AsyncStorageAdapter} for TanStack Query persistence.
 * Stores serialized string envelopes in IndexedDB without localStorage's 5 MB cap.
 */
export function createIDBAsyncStorage(): AsyncStorageAdapter {
  return {
    getItem: async (key: string) => {
      const value = await get<unknown>(key);
      if (value === undefined || value === null) return null;
      return typeof value === 'string' ? value : JSON.stringify(value);
    },
    setItem: async (key: string, value: string) => {
      await set(key, value);
    },
    removeItem: async (key: string) => {
      await del(key);
    },
  };
}

/**
 * Creates a TanStack Query `Persister` backed by an async storage adapter (e.g.
 * {@link createIDBAsyncStorage}). Uses AES-256-GCM encryption by default and
 * enforces a 24-hour max cache age with fail-closed corruption recovery.
 */
export function createAsyncStoragePersister({
  storage,
  key = STORAGE_KEY,
  maxAge = GARBAGE_COLLECTION_INTERVAL,
  serialize = async (client) => JSON.stringify(await encryptData(client)),
  deserialize = async (cached) => {
    const parsed: unknown = JSON.parse(cached);
    if (!isEncryptedCacheData(parsed)) {
      throw new Error('Persisted query cache entry is not a valid encrypted envelope.');
    }
    if (Date.now() - parsed.timestamp > maxAge) {
      throw new Error('Persisted query cache entry has expired.');
    }
    return (await decryptData(parsed)) as PersistedClient;
  },
}: CreateAsyncStoragePersisterOptions): Persister {
  const timestampKey = key === STORAGE_KEY ? CACHE_TIMESTAMP_KEY : `${key}:timestamp`;

  return {
    persistClient: async (persistedClient: PersistedClient) => {
      try {
        if (typeof window === 'undefined') return;
        const payload = await serialize(persistedClient);
        await storage.setItem(key, payload);
        await set(timestampKey, Date.now());
      } catch (error) {
        console.error('Failed to persist query cache to IndexedDB:', error);
      }
    },
    restoreClient: async (): Promise<PersistedClient | undefined> => {
      try {
        if (typeof window === 'undefined') return undefined;

        const timestamp = await get<number>(timestampKey);
        if (timestamp && Date.now() - timestamp > maxAge) {
          await storage.removeItem(key);
          await del(timestampKey);
          return undefined;
        }

        const raw = await storage.getItem(key);
        if (!raw) return undefined;

        return await deserialize(raw);
      } catch (error) {
        console.error('Failed to restore query cache from IndexedDB:', error);
        await storage.removeItem(key);
        await del(timestampKey);
        return undefined;
      }
    },
    removeClient: async () => {
      try {
        if (typeof window === 'undefined') return;
        await storage.removeItem(key);
        await del(timestampKey);
      } catch (error) {
        console.error('Failed to remove query cache from IndexedDB:', error);
      }
    },
  };
}

export function createEncryptedIDBPersister(
  storageKey = STORAGE_KEY,
  maxAge = GARBAGE_COLLECTION_INTERVAL
): Persister {
  return createAsyncStoragePersister({
    storage: createIDBAsyncStorage(),
    key: storageKey,
    maxAge,
  });
}

export async function clearCache(): Promise<void> {
  try {
    await del(STORAGE_KEY);
    await del(CACHE_TIMESTAMP_KEY);
  } catch {
    // Ignore error if storage is unavailable
  }
}

export async function performGarbageCollection(): Promise<void> {
  try {
    const timestamp = await get<number>(CACHE_TIMESTAMP_KEY);
    if (!timestamp) return;

    const now = Date.now();
    if (now - timestamp > GARBAGE_COLLECTION_INTERVAL) {
      await clearCache();
      if (queryClient) {
        queryClient.getQueryCache().clear();
      }
    }
  } catch {
    // Ignore storage errors
  }
}

function startGarbageCollection(): void {
  if (garbageCollectionInterval) return;

  garbageCollectionInterval = setInterval(() => {
    performGarbageCollection();
  }, GARBAGE_COLLECTION_INTERVAL);
}

function stopGarbageCollection(): void {
  if (garbageCollectionInterval) {
    clearInterval(garbageCollectionInterval);
    garbageCollectionInterval = null;
  }
}

export function invalidateQueriesOnChainEvent(event: ContractEvent): void {
  if (!queryClient) return;

  const invalidationMap: Record<EventType, string[][]> = {
    [EventType.AccessGranted]: [['records'], ['doctorPatients']],
    [EventType.AccessRevoked]: [['records'], ['doctorPatients']],
    [EventType.RecordShared]: [['records'], ['sharedRecords']],
    [EventType.EscrowReleased]: [['appointments'], ['payments']],
    [EventType.ConsultationCompleted]: [['appointments'], ['encounterNotes']],
    [EventType.PaymentProcessed]: [['payments'], ['appointments']],
    [EventType.DelegationCreated]: [['delegations']],
    [EventType.DelegationExpired]: [['delegations']],
  };

  const queryKeysToInvalidate = invalidationMap[event.type];
  if (queryKeysToInvalidate) {
    queryKeysToInvalidate.forEach((key) => {
      queryClient?.invalidateQueries({ queryKey: key });
    });
  }
}

function setupEventListener(): void {
  if (eventListenerId) return;

  eventListenerId = eventManager.registerListener(
    'heliora-contracts',
    Object.values(EventType),
    invalidateQueriesOnChainEvent
  );
}

function teardownEventListener(): void {
  if (eventListenerId) {
    eventManager.unregisterListener(eventListenerId);
    eventListenerId = null;
  }
}

export function createPersistedQueryClient(): QueryClient {
  const client = new QueryClient({
    defaultOptions: {
      queries: {
        // Issue #135: granular stale-time per resource category.
        // The query meta field `category` is read by the custom staleTime
        // function below; every query that does not set it falls back to 5 m.
        //
        // Category           staleTime   rationale
        // ─────────────────  ──────────  ──────────────────────────────────
        // staff              30 m        near-static hospital directory
        // records            5 m         immutable after creation
        // appointments       30 s        slots fill and cancel in real-time
        // payments / subsidy 2 m         settlement may lag a few seconds
        // (default)          5 m         safe conservative fallback
        staleTime: (query) => {
          const category = (query.meta as Record<string, unknown> | undefined)?.category;
          switch (category) {
            case 'staff':       return 30 * 60 * 1000;   // 30 m
            case 'records':     return  5 * 60 * 1000;   //  5 m
            case 'appointments':return       30 * 1000;  // 30 s
            case 'payments':
            case 'subsidy':     return  2 * 60 * 1000;   //  2 m
            default:            return  5 * 60 * 1000;   //  5 m
          }
        },
        gcTime: GARBAGE_COLLECTION_INTERVAL,
        // Issue #135: disable window-focus refetch globally; individual
        // time-sensitive queries (e.g. appointments) opt back in via
        // refetchOnWindowFocus: true in their useQuery call.
        refetchOnWindowFocus: false,
        // Issue #341: optimistically revalidate cached offline data in the background on reconnect.
        refetchOnReconnect: true,
      },
    },
  });

  queryClient = client;

  if (typeof window !== 'undefined') {
    const persister = createEncryptedIDBPersister();
    const [unsubscribe] = persistQueryClient({
      queryClient: client,
      persister,
      maxAge: GARBAGE_COLLECTION_INTERVAL,
      buster: 'v1',
    });
    unsubscribePersister = unsubscribe;

    performGarbageCollection();
    startGarbageCollection();
    setupEventListener();
  }

  return client;
}

export function getPersistedQueryClient(): QueryClient | null {
  return queryClient;
}

export function cleanupPersistedQueryCache(): void {
  stopGarbageCollection();
  teardownEventListener();
  if (unsubscribePersister) {
    unsubscribePersister();
    unsubscribePersister = null;
  }
  queryClient = null;
}
