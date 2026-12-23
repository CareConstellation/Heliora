# Offline-First Architecture & Sync Protocols

This document describes Heliora's current offline-first behavior for clinical record drafting/sync and offline record viewing, based on the frontend implementation.

## Scope

- **Clinical outbox**: encrypted local queue for new clinical records created while offline (`src/lib/clinicalOutbox.ts`, `src/components/doctor/NewRecordForm.tsx`).
- **Offline record snapshots**: encrypted local cache of previously decrypted records for offline viewing (`src/lib/offlineRecordCache.ts`).
- **Service worker / PWA shell caching**: app-shell and static asset caching plus Background Sync wake-up (`public/service-worker.js`, `next.config.mjs`).

The service worker does **not** read clinical records or authentication tokens. It only wakes an open app tab; the authenticated page decrypts and syncs its own IndexedDB outbox.

## Clinical Outbox State Machine

```mermaid
stateDiagram-v2
    [*] --> pending: enqueueClinicalRecord()\n(AES-GCM encrypt + store)
    pending --> syncing: syncOutbox() picks pending item
    syncing --> synced: createRecord() succeeds
    syncing --> pending: createRecord() fails / offline / interrupted
    syncing --> conflict: 409 with server version\n(manual_merge policy)
    syncing --> [*]: 409 + server_wins policy\n(offline edit discarded, audited)
    conflict --> pending: resolveClinicalOutboxConflict()\nmerged sections + baseVersion
    conflict --> [*]: merge keeps the server version\n(item removed)
    synced --> [*]: item retained as synced (local record)
```

### State meanings

| State | Meaning | Code |
|---|---|---|
| `pending` | Encrypted record is queued locally and waiting for sync. | `enqueueClinicalRecord()` stores `status: 'pending'`. |
| `syncing` | A sync attempt is in progress for the item. | `setClinicalOutboxStatus(id, 'syncing')` before `createRecord()`. |
| `synced` | Record was successfully submitted to the API. | `setClinicalOutboxStatus(id, 'synced')` after success. |
| `conflict` | The API answered **409** because the record changed on the server while this edit was queued. Parked until a clinician merges it; never replayed automatically. | `parkConflict()` during replay; `resolveClinicalOutboxConflict()` to leave it. |

### Transition rules (actual implementation)

- **Enqueue**: `NewRecordForm` encrypts the `NewRecordPayload` and stores it locally when offline save is used.
- **Sync trigger**: sync is attempted on mount (when online), on browser `online` event, and when the service worker posts `{ type: 'heliora-sync-outbox' }`.
- **Sync order**: pending items are processed in local outbox order returned by `listClinicalOutbox()` (newest-first list is filtered to unsynced items during sync loop).
- **Failure handling**: if `createRecord()` throws, the item is reset to `pending` and the loop stops (`break`) to preserve order and avoid hammering a failing network.
- **Interruption handling**: `listClinicalOutbox()` maps stored `syncing` items back to `pending` when read, so interrupted syncs are retryable.
- **409 conflicts** (#353): `parseRecordConflict()` recognises an `ApiError` with `status: 409` and `data.current` (the server's `MedicalRecord` plus an optional `version` / `updatedAt` concurrency token). A 409 is never retried with backoff. The clinician's saved sync policy (`getClinicalSyncPolicy`) decides what happens:
  - `manual_merge` (default): the item becomes `conflict` and replay **continues with the next item**, so one record's conflict does not block other patients' queued notes. `onConflict` fires and a warning toast points to the outbox.
  - `server_wins`: the offline edit is discarded and the decision is written to the resolution audit log (no note text stored).
  - `client_wins`: the payload is re-sent once with `baseVersion` set to the server's token; a second 409 parks the item as `conflict`.
  - A 409 **without** `data.current` has nothing to merge against and is treated as an ordinary failure.

### Three-way merge

The merge itself is pure and section-based (`src/lib/threeWayMerge.ts`): `diagnosis`, `prescription` and `notes` are compared across **base** (the version the offline edit started from, passed as `enqueueClinicalRecord(owner, payload, { base })`), **offline** and **server**. Sections changed on one side only merge automatically; sections changed on both sides are conflicts. Records created offline have no base, so every differing section is a conflict.

`ThreeWayMergeModal` (`src/components/records/ThreeWayMergeModal.tsx`) shows **Offline Edits**, **Server Version** and **Merged Result** for every section. The clinician picks a version per section (`prescription` and `notes` can also be combined without duplicates; a diagnosis cannot). It is reachable from the conflict banner in `RecordDetailDrawer` and from **Resolve conflict** in the `NewRecordForm` outbox dialog.

`resolveClinicalOutboxConflict(owner, id, merged)` then either removes the item (the merge equals the server version) or re-encrypts the merged payload with `baseVersion`, makes the server version the new base, and returns the item to `pending`.

### Connectivity indicator

`OfflineIndicator` (`src/components/layout/OfflineIndicator.tsx`, mounted in `src/app/layout.tsx`) listens to `online` / `offline` events. Offline, it shows a yellow banner with the connected wallet's unsynced outbox count (`countUnsyncedClinicalOutbox()`, which counts without decrypting). On reconnect it shows a green confirmation that tracks the sync (`Syncing N changes…` → `All changes synced.`) for 4 s, then fades out. The count refreshes on the `clinical-outbox:changed` app event that every outbox write emits.
- **Background Sync fallback**: the form attempts `registration.sync.register('heliora-clinical-outbox')`; if unavailable/blocked, the `online` event path remains active.

## IndexedDB Object Stores

### 1. `heliora-clinical-outbox` (clinical record outbox)

- **DB name**: `heliora-clinical-outbox`
- **DB version**: `1`
- **Object store**: `records` (`keyPath: "id"`)
- **Indexes**: none
- **Record shape** (stored, encrypted):
  - `id` (string, UUID)
  - `ownerHash` (SHA-256 hex of owner address, used for owner filtering)
  - `status` (`pending | syncing | synced | conflict`)
  - `createdAt` / `updatedAt` (epoch ms)
  - `iv` (base64 AES-GCM IV)
  - `ciphertext` (base64 AES-GCM ciphertext of JSON payload)
  - `context?` (`{ iv, ciphertext }`): encrypted merge metadata `{ base?, conflict? }`, holding the merge base and, while in conflict, the server version. Optional, so items queued before #353 still read unchanged (no DB version bump).

**Encryption**: AES-256-GCM via a non-extractable CryptoKey from IndexedDB key store (`heliora-local-keys`). AAD binds the payload ciphertext to `${namespace}:${owner}:${id}` and the context to `${namespace}:${owner}:${id}:context`, so the two cannot be swapped.

### 2. `heliora-offline-records` (offline decrypted-record snapshots)

- **DB name**: `heliora-offline-records`
- **DB version**: `1`
- **Object store**: `record-snapshots` (`keyPath: "id"`)
- **Indexes**:
  - `patientAddress` (non-unique) for patient-scoped listing
  - `expiresAt` (non-unique) for TTL eviction
- **Record shape** (stored, encrypted envelope):
  - `id` (`${patientAddress}:${recordId}`)
  - `recordId`, `patientAddress`
  - `iv`, `ct` (base64 AES-GCM IV/ciphertext)
  - `savedAt`, `expiresAt` (epoch ms)

**TTL behavior**: expired snapshots are evicted on access (`getDecryptedRecordSnapshot` / `listDecryptedRecordSnapshots`) and can be swept with `clearExpiredSnapshots()`.

### 3. `heliora-local-keys` (local encryption keys)

- **DB name**: `heliora-local-keys`
- **DB version**: `1`
- **Object store**: `aes-gcm` (out-of-line keys, key = namespace string)
- **Purpose**: stores non-extractable AES-GCM CryptoKeys used by encrypted local stores (outbox, offline snapshots, etc.).

### 4. `heliora-zk-artifacts` (ZK circuit artifact cache)

- **DB name**: `heliora-zk-artifacts`
- **DB version**: `1`
- **Object store**: `circuit-artifacts` (`keyPath: "key"`)
- **Purpose**: caches circuit `.wasm`/`.zkey` buffers with version/hash metadata for reuse.

## Version Upgrade Migrations

Current stores are all `version: 1` and use simple `onupgradeneeded` initialization:

- `heliora-clinical-outbox` / `records`: creates the object store if missing.
- `heliora-offline-records` / `record-snapshots`: creates store and `patientAddress` / `expiresAt` indexes.
- `heliora-local-keys` / `aes-gcm`: creates key object store.
- `heliora-zk-artifacts` / `circuit-artifacts`: creates keyPath object store.

### Migration guidance (for future versions)

When bumping an IndexedDB version, migrations must run in `onupgradeneeded` using `event.oldVersion` guards:

1. **Additive changes** (new index/store): create only when missing; keep existing records readable.
2. **Record-shape changes**: read old records via cursor, transform, write back in the same upgrade transaction; keep backward-compatible defaults.
3. **Key/crypto changes**: never overwrite existing key material destructively; version envelopes (`v`) and support decrypting prior versions.
4. **Destructive resets**: only as a last resort and with explicit user-facing data-loss handling (not silent).

Because outbox and offline records contain encrypted clinical data, schema migrations should prefer forward-compatible envelope evolution over deletion.

## Background Sync Fallbacks

### Preferred path (when supported)

1. `NewRecordForm` registers Background Sync tag `heliora-clinical-outbox` (if `registration.sync` exists).
2. Service worker `sync` event listens for `heliora-clinical-outbox`.
3. Worker posts `{ type: 'heliora-sync-outbox' }` to open window clients.
4. The page receives the message and runs `syncOutbox()`.

### Fallback path (no Background Sync / blocked / unsupported)

- **Online event**: `window.addEventListener('online', ...)` triggers `syncOutbox()`.
- **Manual/initial attempt**: form attempts sync on mount when `navigator.onLine` is true.
- **Retry on next interaction/session**: pending/syncing-interrupted items remain in IndexedDB and are retried on next sync opportunity.

### Service worker caching fallbacks (network resilience)

- Fonts/static assets: cache-first strategy.
- App shell/navigation: stale-while-revalidate with offline fallback to cached route or `/`.
- Service worker activation removes stale caches and claims clients.

## Operational Notes

- Local outbox payloads are encrypted before storage; only the authenticated page flow decrypts and submits them.
- `purgeLocalData()` (security settings) clears local/session storage, cache storage, service worker registrations, and IndexedDB databases for device-level data removal.
- For compliance, avoid logging decrypted outbox payload contents.
