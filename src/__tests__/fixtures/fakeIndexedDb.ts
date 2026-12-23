/**
 * Minimal in-memory IndexedDB for code that only uses a single object store
 * through `add` / `put` / `get` / `getAll` / `delete` inside transactions
 * (e.g. `src/lib/clinicalOutbox.ts`). Mirrors the fake in
 * `clinicalOutboxSync.test.tsx` so it can be shared by new tests.
 */
export type FakeStoredRecord = Record<string, unknown> & { id: string };

const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

export function installFakeIndexedDb(): Map<string, FakeStoredRecord> {
  const store = new Map<string, FakeStoredRecord>();

  const openRequest = () => {
    const req: {
      result?: unknown;
      error?: Error | null;
      onsuccess?: (() => void) | null;
      onerror?: (() => void) | null;
      onupgradeneeded?: (() => void) | null;
    } = {};
    queueMicrotask(() => {
      req.result = {
        close: () => undefined,
        createObjectStore: () => undefined,
        transaction: () => {
          const tx: {
            oncomplete?: (() => void) | null;
            onabort?: (() => void) | null;
            onerror?: (() => void) | null;
            error?: Error | null;
            objectStore: () => Record<string, unknown>;
          } = {
            objectStore: () => {
              const done = <T>(result: T) => {
                queueMicrotask(() => tx.oncomplete?.());
                return { result };
              };
              return {
                add: (item: FakeStoredRecord) => {
                  store.set(item.id, clone(item));
                  return done(item.id);
                },
                put: (item: FakeStoredRecord) => {
                  store.set(item.id, clone(item));
                  return done(item.id);
                },
                get: (id: string) => {
                  const found = store.get(id);
                  return done(found ? clone(found) : undefined);
                },
                getAll: () => done(Array.from(store.values()).map((item) => clone(item))),
                delete: (id: string) => {
                  store.delete(id);
                  return done(undefined);
                },
              };
            },
          };
          return tx;
        },
      };
      req.onsuccess?.();
    });
    return req;
  };

  Object.defineProperty(globalThis, 'indexedDB', {
    configurable: true,
    value: { open: openRequest },
  });
  return store;
}
