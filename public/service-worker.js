/* eslint-disable */
/// <reference lib="webworker" />

const FONTS_CACHE = 'heliora-fonts-v1';
const STATIC_CACHE = 'heliora-static-v1';
const SHELL_CACHE = 'heliora-shell-v1';
const API_CACHE = 'heliora-api-v1';
const ACTIVE_CACHES = new Set([FONTS_CACHE, STATIC_CACHE, SHELL_CACHE, API_CACHE]);
const MAX_API_CACHE_ENTRIES = 64;

// Sensitive paths must never be cached in the Service Worker CacheStorage.
const SENSITIVE_API_PATTERNS = [
  /\/admin\/role-verifications\/[^/]+\/documents\//,
  /\/auth(?:\/|$)/,
  /\/sep10(?:\/|$)/,
];

function isCacheableApiGet(request, url) {
  if (request.method !== 'GET') return false;
  if (!url.pathname.startsWith('/api/')) return false;
  return !SENSITIVE_API_PATTERNS.some((pattern) => pattern.test(url.pathname));
}

function isCacheableResponse(response) {
  if (!response || !response.ok) return false;
  const cacheControl = response.headers.get('Cache-Control') || '';
  return !/\b(?:no-store|private)\b/i.test(cacheControl);
}

// Bounds API cache size (FIFO eviction) so storage stays O(MAX_API_CACHE_ENTRIES).
async function trimCache(cache, maxEntries) {
  const keys = await cache.keys();
  const excess = keys.length - maxEntries;
  for (let i = 0; i < excess; i++) {
    await cache.delete(keys[i]);
  }
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(SHELL_CACHE).then((cache) => {
      return cache.addAll(['/']);
    }),
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) => {
      return Promise.all(
        keys.filter((k) => !ACTIVE_CACHES.has(k)).map((k) => caches.delete(k)),
      );
    }),
  );
  self.clients.claim();
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  const url = new URL(request.url);

  if (request.method !== 'GET') return;

  // 1. Web fonts: Cache-first
  if (
    url.hostname.includes('fonts.googleapis.com') ||
    url.hostname.includes('fonts.gstatic.com') ||
    request.destination === 'font' ||
    url.pathname.match(/\.(?:woff2?|eot|ttf|otf)$/)
  ) {
    event.respondWith(
      caches.open(FONTS_CACHE).then((cache) =>
        cache.match(request).then((cached) => {
          if (cached) return cached;
          return fetch(request).then((res) => {
            if (res.ok) cache.put(request, res.clone());
            return res;
          });
        }),
      ),
    );
    return;
  }

  // 2. Static assets & Next.js chunks: Cache-first
  if (
    url.pathname.startsWith('/_next/static/') ||
    request.destination === 'style' ||
    request.destination === 'script' ||
    request.destination === 'image'
  ) {
    event.respondWith(
      caches.open(STATIC_CACHE).then((cache) =>
        cache.match(request).then((cached) => {
          if (cached) return cached;
          return fetch(request).then((res) => {
            if (res.ok) cache.put(request, res.clone());
            return res;
          });
        }),
      ),
    );
    return;
  }

  // 3. Safe GET API reads: Stale-While-Revalidate (never caches auth or credential docs)
  if (isCacheableApiGet(request, url)) {
    event.respondWith(
      caches.open(API_CACHE).then((cache) =>
        cache.match(request).then((cached) => {
          const networkPromise = fetch(request)
            .then((res) => {
              if (isCacheableResponse(res)) {
                cache
                  .put(request, res.clone())
                  .then(() => trimCache(cache, MAX_API_CACHE_ENTRIES))
                  .catch(() => {});
              }
              return res;
            })
            .catch(() => cached || Response.error());

          return cached || networkPromise;
        }),
      ),
    );
    return;
  }

  // 4. App Shell / Navigation: Stale-While-Revalidate with offline fallback
  if (request.mode === 'navigate') {
    event.respondWith(
      caches.open(SHELL_CACHE).then((cache) =>
        cache.match(request).then((cached) => {
          const fetchPromise = fetch(request)
            .then((res) => {
              if (res.ok) cache.put(request, res.clone());
              return res;
            })
            .catch(() => cached || cache.match('/'));

          return cached || fetchPromise;
        }),
      ),
    );
  }
});

self.addEventListener('push', (event) => {
  let payload = {};
  try {
    payload = event.data?.json() ?? {};
  } catch {
    payload = { body: event.data?.text() ?? 'You have a new notification.' };
  }

  event.waitUntil(
    self.registration.showNotification(payload.title || 'Heliora reminder', {
      body: payload.body || 'You have an upcoming appointment.',
      tag: payload.tag,
      data: { url: payload.url || '/dashboard/patient/appointments' },
    }),
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const targetUrl = new URL(event.notification.data?.url || '/dashboard/patient/appointments', self.location.origin).href;
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clients) => {
      const existing = clients.find((client) => client.url === targetUrl);
      return existing ? existing.focus() : self.clients.openWindow(targetUrl);
    }),
  );
});

/* The worker never reads clinical records or authentication tokens. It only
 * wakes an open app tab, where the authenticated page decrypts and syncs its
 * own IndexedDB outbox. */
self.addEventListener('sync', (event) => {
  if (event.tag !== 'heliora-clinical-outbox') return;
  event.waitUntil(
    (async () => {
      const clients = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      for (const client of clients) {
        client.postMessage({ type: 'heliora-sync-outbox' });
      }
    })(),
  );
});
