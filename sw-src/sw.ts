/// <reference lib="webworker" />

import {
  filterSafePrecacheManifest,
  isCacheableStaticPathname,
  isSensitiveOrApiPath,
  OFFLINE_FALLBACK_URL,
  type PrecacheEntry,
} from './cachePolicy';

declare const self: ServiceWorkerGlobalScope & {
  __WB_MANIFEST: Array<string | PrecacheEntry>;
};

const rawManifest = self.__WB_MANIFEST || [];
const SAFE_PRECACHE_URLS = filterSafePrecacheManifest(rawManifest);

function computeManifestVersion(entries: Array<string | PrecacheEntry>): string {
  const seed = entries
    .map((entry) => (typeof entry === 'string' ? entry : `${entry.url}@${entry.revision || ''}`))
    .join('|');
  let hash = 2166136261;
  for (let i = 0; i < seed.length; i++) {
    hash ^= seed.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(16);
}

const CACHE_VERSION = computeManifestVersion(rawManifest);
const PRECACHE_NAME = `djv-precache-${CACHE_VERSION}`;
const RUNTIME_STATIC_CACHE = `djv-static-runtime-${CACHE_VERSION}`;
const ACTIVE_CACHES = new Set([PRECACHE_NAME, RUNTIME_STATIC_CACHE]);

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(PRECACHE_NAME).then((cache) => cache.addAll(SAFE_PRECACHE_URLS))
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys.filter((key) => !ACTIVE_CACHES.has(key)).map((staleKey) => caches.delete(staleKey))
        )
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener('message', (event) => {
  const data = event.data as { type?: unknown } | null;
  if (data && data.type === 'SKIP_WAITING') {
    void self.skipWaiting();
  }
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') {
    return;
  }

  let url: URL;
  try {
    url = new URL(request.url);
  } catch {
    return;
  }

  // Never cache or intercept cross-origin traffic (Firebase Auth, Firestore, Cloudinary, etc.)
  if (url.origin !== self.location.origin) {
    return;
  }

  // Never cache API endpoints or protected route data/responses
  if (isSensitiveOrApiPath(url.pathname) && request.mode !== 'navigate') {
    return;
  }

  // HTML navigations always go Network-Only; offline navigations fall back exclusively to /offline.html
  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request).catch(async () => {
        const cache = await caches.open(PRECACHE_NAME);
        const fallback = await cache.match(OFFLINE_FALLBACK_URL);
        if (fallback) {
          return fallback;
        }
        return new Response('You are offline. Please reconnect to access Deven Jha Vault.', {
          status: 503,
          headers: { 'Content-Type': 'text/plain; charset=utf-8' },
        });
      })
    );
    return;
  }

  // Never cache /manifest.webmanifest aggressively; use network-first without failing online updates
  if (url.pathname === '/manifest.webmanifest') {
    event.respondWith(
      fetch(request).catch(async () => {
        const cached = await caches.match(request);
        return cached || Response.error();
      })
    );
    return;
  }

  // Only allow caching of safe static shell bundles, icons, and offline fallback
  if (!isCacheableStaticPathname(url.pathname)) {
    return;
  }

  event.respondWith(
    caches.match(request).then((cached) => {
      if (cached) {
        return cached;
      }
      return fetch(request).then((response) => {
        if (response && response.status === 200 && response.type === 'basic') {
          const clone = response.clone();
          void caches
            .open(RUNTIME_STATIC_CACHE)
            .then((cache) => cache.put(request, clone));
        }
        return response;
      });
    })
  );
});
