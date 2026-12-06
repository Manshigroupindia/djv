// Service Worker for Deven Jha Vault
// Security policy:
// - NEVER cache private media, authentication tokens, API responses, PINs, or threat images.
// - Only cache static shell assets (JS/CSS/SVG/fonts) from same-origin /assets/ or icons.

const SHELL_CACHE = 'djv-shell-v1';
const STATIC_ASSETS = [
  '/favicon.svg',
  '/icon-192.svg',
  '/icon-512.svg',
  '/manifest.webmanifest',
];

const NEVER_CACHE_PATH_PREFIXES = [
  '/private',
  '/security',
  '/storage',
  '/settings',
  '/overview',
  '/api/',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(SHELL_CACHE).then((cache) => cache.addAll(STATIC_ASSETS)).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(keys.filter((key) => key !== SHELL_CACHE).map((key) => caches.delete(key)))
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);

  // Never intercept cross-origin requests (Firebase, Firestore, Cloudinary, etc.)
  if (url.origin !== self.location.origin) {
    return;
  }

  // Never cache sensitive routes or API paths
  if (NEVER_CACHE_PATH_PREFIXES.some((prefix) => url.pathname.startsWith(prefix))) {
    return;
  }

  // Only cache immutable build assets and public branding icons
  const isStaticAsset =
    url.pathname.startsWith('/assets/') ||
    STATIC_ASSETS.includes(url.pathname);

  if (!isStaticAsset) {
    return;
  }

  event.respondWith(
    caches.match(request).then((cached) => {
      if (cached) return cached;
      return fetch(request).then((response) => {
        if (response && response.status === 200 && response.type === 'basic') {
          const clone = response.clone();
          caches.open(SHELL_CACHE).then((cache) => cache.put(request, clone));
        }
        return response;
      });
    })
  );
});
