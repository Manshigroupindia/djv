import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  filterSafePrecacheManifest,
  isCacheableStaticPathname,
  isSensitiveOrApiPath,
  OFFLINE_FALLBACK_URL,
} from '../sw-src/cachePolicy';
import {
  detectInstallPlatform,
  getPlatformInstallInstructions,
  INSTALL_DISMISS_COOLDOWN_MS,
  INSTALL_DISMISS_STORAGE_KEY,
  registerSingleServiceWorker,
  resetServiceWorkerRegistrationCacheForTests,
} from '../src/services/pwa';

function readPngDimensions(filePath: string): { width: number; height: number } {
  const buf = fs.readFileSync(filePath);
  expect(buf.subarray(0, 8)).toEqual(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
  return {
    width: buf.readUInt32BE(16),
    height: buf.readUInt32BE(20),
  };
}

describe('PWA Manifest, Icons, Offline Shell & HTML Metadata', () => {
  it('defines valid web app manifest with required DJV fields and PNG icons', () => {
    const manifestPath = path.resolve(process.cwd(), 'public/manifest.webmanifest');
    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8')) as {
      name: string;
      short_name: string;
      description: string;
      start_url: string;
      scope: string;
      display: string;
      orientation: string;
      background_color: string;
      theme_color: string;
      icons: Array<{ src: string; sizes: string; type: string; purpose: string }>;
    };

    expect(manifest.name).toBe('Deven Jha Vault');
    expect(manifest.short_name).toBe('DJV');
    expect(manifest.description).toBe('Private and Public Media Gallery');
    expect(manifest.start_url).toBe('/');
    expect(manifest.scope).toBe('/');
    expect(manifest.display).toBe('standalone');
    expect(manifest.orientation).toBe('portrait-primary');
    expect(manifest.background_color).toBe('#fafafa');
    expect(manifest.theme_color).toBe('#18181b');

    expect(manifest.icons.some((i) => i.src === '/icon-192.png' && i.type === 'image/png' && i.purpose === 'any')).toBe(true);
    expect(manifest.icons.some((i) => i.src === '/icon-512.png' && i.type === 'image/png' && i.purpose === 'any')).toBe(true);
    expect(manifest.icons.some((i) => i.src === '/icon-maskable-512.png' && i.type === 'image/png' && i.purpose === 'maskable')).toBe(true);
    expect(manifest.icons.some((i) => i.purpose === 'any maskable')).toBe(false);
  });

  it('has valid generated PNG icons at exact required dimensions and offline fallback page', () => {
    expect(readPngDimensions(path.resolve(process.cwd(), 'public/icon-192.png'))).toEqual({
      width: 192,
      height: 192,
    });
    expect(readPngDimensions(path.resolve(process.cwd(), 'public/icon-512.png'))).toEqual({
      width: 512,
      height: 512,
    });
    expect(readPngDimensions(path.resolve(process.cwd(), 'public/icon-maskable-512.png'))).toEqual({
      width: 512,
      height: 512,
    });
    expect(readPngDimensions(path.resolve(process.cwd(), 'public/apple-touch-icon.png'))).toEqual({
      width: 180,
      height: 180,
    });

    const offlineHtml = fs.readFileSync(path.resolve(process.cwd(), 'public/offline.html'), 'utf8');
    expect(offlineHtml).toContain('You are offline. Please reconnect to access Deven Jha Vault.');
  });

  it('includes iOS PWA meta tags, apple-touch-icon, and manifest link in index.html', () => {
    const html = fs.readFileSync(path.resolve(process.cwd(), 'index.html'), 'utf8');
    expect(html).toContain('viewport-fit=cover');
    expect(html).toContain('apple-mobile-web-app-capable');
    expect(html).toContain('apple-mobile-web-app-status-bar-style');
    expect(html).toContain('href="/apple-touch-icon.png"');
    expect(html).toContain('href="/manifest.webmanifest"');
  });
});

describe('Service Worker Private Vault Security & Cache Policy', () => {
  it('never caches sensitive routes, APIs, HTML shell, or source maps', () => {
    const forbiddenPaths = [
      '/api/security/pin',
      '/api/security/biometric',
      '/api/private/media',
      '/api/cloudinary/usage',
      '/private',
      '/private/folder-123',
      '/shared-private',
      '/shared-private/folder-456',
      '/security',
      '/storage',
      '/settings',
      '/overview',
      '/index.html',
      '/',
      '/sw.js',
      '/assets/index-abc.js.map',
    ];

    for (const p of forbiddenPaths) {
      expect(isCacheableStaticPathname(p)).toBe(false);
    }

    expect(isSensitiveOrApiPath('/api/security/pin')).toBe(true);
    expect(isSensitiveOrApiPath('/private/secret')).toBe(true);
    expect(isSensitiveOrApiPath('/public')).toBe(false);
  });

  it('allows only static build assets, public icons, and offline fallback in precache', () => {
    const filtered = filterSafePrecacheManifest([
      { url: 'index.html', revision: '1' },
      { url: 'assets/index-abc123.js', revision: null },
      { url: 'assets/index-abc123.css', revision: null },
      { url: 'private/data.json', revision: '2' },
      { url: 'api/security/pin', revision: '3' },
      { url: 'icon-192.png', revision: '4' },
      { url: 'sw.js', revision: '5' },
    ]);

    expect(filtered).toEqual([
      OFFLINE_FALLBACK_URL,
      '/assets/index-abc123.js',
      '/assets/index-abc123.css',
      '/icon-192.png',
    ]);
  });

  it('activates updates only on explicit SKIP_WAITING message and never precaches private data in sw.ts', () => {
    const swSource = fs.readFileSync(path.resolve(process.cwd(), 'sw-src/sw.ts'), 'utf8');
    expect(swSource).toContain("data.type === 'SKIP_WAITING'");
    expect(swSource).toContain('self.skipWaiting()');
    // skipWaiting must only be called in message listener, not unconditionally in install
    const installBlock = swSource.match(/addEventListener\('install'[\s\S]*?\}\);/);
    expect(installBlock?.[0]).not.toContain('skipWaiting');
    expect(swSource).toContain('url.origin !== self.location.origin');
    expect(swSource).toContain('OFFLINE_FALLBACK_URL');
  });
});

describe('PWA Platform Detection, Dismissal & Single Registration', () => {
  afterEach(() => {
    resetServiceWorkerRegistrationCacheForTests();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('returns accurate platform detection and install instructions', () => {
    const iosSafari = detectInstallPlatform(
      'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1'
    );
    expect(iosSafari).toBe('ios_safari');
    expect(getPlatformInstallInstructions(iosSafari)).toContain('Share → Add to Home Screen');

    const androidChrome = detectInstallPlatform(
      'Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36'
    );
    expect(androidChrome).toBe('android');
    expect(getPlatformInstallInstructions(androidChrome)).toContain('Install app or Add to Home screen');

    const desktop = detectInstallPlatform(
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
    );
    expect(desktop).toBe('desktop');
    expect(getPlatformInstallInstructions(desktop)).toContain('Install icon in the browser address bar');
  });

  it('prevents duplicate service worker registrations and keeps cooldown constants valid', async () => {
    const registerMock = vi.fn().mockResolvedValue({ scope: '/' });
    const getRegistrationMock = vi.fn().mockResolvedValue(undefined);

    vi.stubGlobal('window', {});
    vi.stubGlobal('navigator', {
      serviceWorker: {
        register: registerMock,
        getRegistration: getRegistrationMock,
      },
    });

    await Promise.all([registerSingleServiceWorker(), registerSingleServiceWorker()]);
    expect(registerMock).toHaveBeenCalledTimes(1);
    expect(registerMock).toHaveBeenCalledWith('/sw.js', { scope: '/' });
    expect(INSTALL_DISMISS_STORAGE_KEY).toBe('djv_pwa_install_dismissed_at');
    expect(INSTALL_DISMISS_COOLDOWN_MS).toBe(7 * 24 * 60 * 60 * 1000);
  });
});
