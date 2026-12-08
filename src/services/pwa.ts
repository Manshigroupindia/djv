export interface BeforeInstallPromptEvent extends Event {
  readonly platforms: string[];
  readonly userChoice: Promise<{
    outcome: 'accepted' | 'dismissed';
    platform: string;
  }>;
  prompt(): Promise<void>;
}

export type InstallPlatform = 'ios_safari' | 'ios_other' | 'android' | 'desktop';

export const INSTALL_DISMISS_STORAGE_KEY = 'djv_pwa_install_dismissed_at';
export const INSTALL_DISMISS_COOLDOWN_MS = 7 * 24 * 60 * 60 * 1000;

export function detectInstallPlatform(userAgent?: string): InstallPlatform {
  const ua =
    typeof userAgent === 'string'
      ? userAgent
      : typeof navigator !== 'undefined'
        ? navigator.userAgent || ''
        : '';

  const isIos =
    /iPhone|iPad|iPod/i.test(ua) ||
    (typeof navigator !== 'undefined' &&
      /Macintosh/i.test(ua) &&
      typeof navigator.maxTouchPoints === 'number' &&
      navigator.maxTouchPoints > 1);

  if (isIos) {
    const isNonSafariIosBrowser = /CriOS|FxiOS|EdgiOS|OPiOS/i.test(ua);
    return isNonSafariIosBrowser ? 'ios_other' : 'ios_safari';
  }

  if (/Android/i.test(ua)) {
    return 'android';
  }

  return 'desktop';
}

export function getPlatformInstallInstructions(platform: InstallPlatform): string {
  switch (platform) {
    case 'ios_safari':
      return 'iPhone/iPad Safari: Tap Share → Add to Home Screen.';
    case 'ios_other':
      return 'Open in Safari, then tap Share → Add to Home Screen.';
    case 'android':
      return 'Android Chrome/Edge: Open browser menu → Install app or Add to Home screen.';
    case 'desktop':
      return 'Desktop browsers: Use the Install icon in the browser address bar when available.';
  }
}

export function isStandaloneDisplayMode(): boolean {
  if (typeof window === 'undefined') return false;
  const mediaStandalone =
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(display-mode: standalone)').matches;
  const iosStandalone =
    typeof navigator !== 'undefined' &&
    Boolean((navigator as Navigator & { standalone?: boolean }).standalone);
  return mediaStandalone || iosStandalone;
}

export function isInstallDismissedRecently(nowMs = Date.now()): boolean {
  if (typeof window === 'undefined') return false;
  try {
    const raw = window.localStorage.getItem(INSTALL_DISMISS_STORAGE_KEY);
    if (!raw) return false;
    const timestamp = Number(raw);
    if (!Number.isFinite(timestamp) || timestamp <= 0) return false;
    return nowMs - timestamp < INSTALL_DISMISS_COOLDOWN_MS;
  } catch {
    return false;
  }
}

export function recordInstallDismissal(nowMs = Date.now()): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(INSTALL_DISMISS_STORAGE_KEY, String(nowMs));
  } catch {
    // Ignore storage errors in restricted browsing contexts
  }
}

let singleRegistrationPromise: Promise<ServiceWorkerRegistration | null> | null = null;

export function registerSingleServiceWorker(): Promise<ServiceWorkerRegistration | null> {
  if (typeof window === 'undefined' || !('serviceWorker' in navigator)) {
    return Promise.resolve(null);
  }
  if (!singleRegistrationPromise) {
    singleRegistrationPromise = (async () => {
      try {
        const existing = await navigator.serviceWorker.getRegistration('/');
        if (existing) {
          return existing;
        }
        return await navigator.serviceWorker.register('/sw.js', { scope: '/' });
      } catch {
        singleRegistrationPromise = null;
        return null;
      }
    })();
  }
  return singleRegistrationPromise;
}

export function resetServiceWorkerRegistrationCacheForTests(): void {
  singleRegistrationPromise = null;
}
