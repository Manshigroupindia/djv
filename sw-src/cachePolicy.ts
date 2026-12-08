export interface PrecacheEntry {
  url: string;
  revision?: string | null;
}

export const OFFLINE_FALLBACK_URL = '/offline.html';

export const NEVER_CACHE_PATH_PREFIXES = [
  '/api',
  '/private',
  '/shared-private',
  '/security',
  '/storage',
  '/settings',
  '/overview',
] as const;

export const STATIC_ALLOWLIST_PATHS = new Set<string>([
  OFFLINE_FALLBACK_URL,
  '/favicon.svg',
  '/icon-192.svg',
  '/icon-512.svg',
  '/icon-192.png',
  '/icon-512.png',
  '/icon-maskable-512.png',
  '/apple-touch-icon.png',
]);

export function normalizeAssetUrl(rawUrl: string): string {
  return rawUrl.startsWith('/') ? rawUrl : `/${rawUrl}`;
}

export function isSensitiveOrApiPath(pathname: string): boolean {
  const normalized = pathname.toLowerCase();
  return NEVER_CACHE_PATH_PREFIXES.some(
    (prefix) => normalized === prefix || normalized.startsWith(`${prefix}/`)
  );
}

export function isCacheableStaticPathname(pathname: string): boolean {
  if (isSensitiveOrApiPath(pathname)) {
    return false;
  }
  if (pathname === '/sw.js' || pathname === '/index.html' || pathname === '/') {
    return false;
  }
  if (pathname.startsWith('/assets/')) {
    return !pathname.endsWith('.map');
  }
  return STATIC_ALLOWLIST_PATHS.has(pathname);
}

export function filterSafePrecacheManifest(entries: ReadonlyArray<string | PrecacheEntry>): string[] {
  const urls = new Set<string>([OFFLINE_FALLBACK_URL]);
  for (const entry of entries) {
    const raw = typeof entry === 'string' ? entry : entry.url;
    if (!raw) continue;
    const normalized = normalizeAssetUrl(raw.split('?')[0]);
    if (isCacheableStaticPathname(normalized)) {
      urls.add(normalized);
    }
  }
  return Array.from(urls);
}
