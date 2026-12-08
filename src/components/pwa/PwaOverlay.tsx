import { useState } from 'react';
import { Download, RefreshCw, Share, Smartphone, WifiOff, X } from 'lucide-react';
import { BrandLogo } from '@/components/BrandLogo';
import { usePwa } from '@/contexts/PwaContext';

export function OfflineScreen() {
  const [checking, setChecking] = useState(false);

  const handleRetry = () => {
    setChecking(true);
    window.setTimeout(() => {
      if (navigator.onLine) {
        window.location.reload();
      } else {
        setChecking(false);
      }
    }, 250);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-zinc-50 px-6 py-8 dark:bg-zinc-950"
      role="alertdialog"
      aria-modal="true"
      aria-labelledby="offline-title"
    >
      <div className="w-full max-w-md rounded-2xl border border-zinc-200 bg-white p-8 text-center shadow-sm dark:border-zinc-800 dark:bg-zinc-900">
        <div className="flex justify-center">
          <BrandLogo compact />
        </div>
        <div className="mx-auto mt-5 flex h-11 w-11 items-center justify-center rounded-full border border-zinc-200 bg-zinc-50 text-zinc-600 dark:border-zinc-800 dark:bg-zinc-950 dark:text-zinc-300">
          <WifiOff className="h-5 w-5" />
        </div>
        <h1
          id="offline-title"
          className="mt-4 text-base font-semibold tracking-tight text-zinc-900 dark:text-zinc-100"
        >
          Connection Required
        </h1>
        <p className="mt-2 text-xs leading-relaxed text-zinc-600 dark:text-zinc-400">
          You are offline. Please reconnect to access Deven Jha Vault.
        </p>
        <button
          type="button"
          onClick={handleRetry}
          disabled={checking}
          className="mt-6 inline-flex items-center justify-center gap-2 rounded-xl bg-zinc-900 px-5 py-2.5 text-xs font-medium text-white transition-colors hover:bg-zinc-800 disabled:opacity-50 dark:bg-zinc-100 dark:text-zinc-950 dark:hover:bg-zinc-200"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${checking ? 'animate-spin' : ''}`} />
          {checking ? 'Checking Connection...' : 'Reconnect'}
        </button>
      </div>
    </div>
  );
}

export function PwaOverlay() {
  const {
    isOnline,
    canPromptInstall,
    installBannerVisible,
    installPlatform,
    installInstructions,
    updateAvailable,
    isBusy,
    triggerInstallPrompt,
    dismissInstallBanner,
    applyServiceWorkerUpdate,
    dismissUpdateBanner,
  } = usePwa();

  if (!isOnline) {
    return <OfflineScreen />;
  }

  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-0 z-40 flex flex-col items-end gap-2.5 p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:p-5">
      {updateAvailable && (
        <div
          role="status"
          className="pointer-events-auto flex w-full max-w-md items-center justify-between gap-3 rounded-2xl border border-zinc-200 bg-white/95 px-4 py-3 shadow-lg backdrop-blur-md dark:border-zinc-800 dark:bg-zinc-900/95"
        >
          <div className="flex min-w-0 items-center gap-2.5">
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-zinc-900 text-zinc-50 dark:bg-zinc-100 dark:text-zinc-950">
              <RefreshCw className="h-4 w-4" />
            </div>
            <div className="min-w-0">
              <p className="text-xs font-semibold text-zinc-900 dark:text-zinc-100">
                Update available
              </p>
              <p className="truncate text-[11px] text-zinc-500 dark:text-zinc-400">
                {isBusy
                  ? 'Finish upload or security check, then refresh.'
                  : 'Refresh to activate the latest DJV release.'}
              </p>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            <button
              type="button"
              onClick={applyServiceWorkerUpdate}
              disabled={isBusy}
              className="rounded-xl bg-zinc-900 px-3 py-1.5 text-xs font-medium text-white transition-colors hover:bg-zinc-800 disabled:cursor-not-allowed disabled:opacity-50 dark:bg-zinc-100 dark:text-zinc-950 dark:hover:bg-zinc-200"
            >
              Refresh
            </button>
            <button
              type="button"
              onClick={dismissUpdateBanner}
              aria-label="Dismiss update notification"
              className="rounded-lg p-1 text-zinc-400 hover:bg-zinc-100 hover:text-zinc-600 dark:hover:bg-zinc-800 dark:hover:text-zinc-200"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      )}

      {installBannerVisible && (
        <aside
          aria-label="Install Deven Jha Vault"
          className="pointer-events-auto w-full max-w-md rounded-2xl border border-zinc-200 bg-white/95 p-4 shadow-lg backdrop-blur-md dark:border-zinc-800 dark:bg-zinc-900/95"
        >
          <div className="flex items-start gap-3">
            <div className="shrink-0 pt-0.5">
              <BrandLogo compact />
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex items-start justify-between gap-2">
                <h2 className="text-sm font-semibold tracking-tight text-zinc-900 dark:text-zinc-100">
                  Install Deven Jha Vault
                </h2>
                <button
                  type="button"
                  onClick={dismissInstallBanner}
                  aria-label="Close install banner"
                  className="-mt-1 -mr-1 rounded-lg p-1 text-zinc-400 transition-colors hover:bg-zinc-100 hover:text-zinc-600 dark:hover:bg-zinc-800 dark:hover:text-zinc-200"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
              <p className="mt-1 text-xs leading-relaxed text-zinc-600 dark:text-zinc-400">
                Install DJV on your device for quick access to your Private and Public Gallery.
              </p>

              {!canPromptInstall && (
                <div className="mt-2.5 flex items-start gap-2 rounded-xl border border-zinc-200 bg-zinc-50 px-3 py-2 text-[11px] leading-relaxed text-zinc-700 dark:border-zinc-800 dark:bg-zinc-950 dark:text-zinc-300">
                  {installPlatform === 'ios_safari' || installPlatform === 'ios_other' ? (
                    <Share className="mt-0.5 h-3.5 w-3.5 shrink-0 text-zinc-500" />
                  ) : (
                    <Smartphone className="mt-0.5 h-3.5 w-3.5 shrink-0 text-zinc-500" />
                  )}
                  <span>{installInstructions}</span>
                </div>
              )}

              <div className="mt-3 flex flex-wrap items-center gap-2">
                {canPromptInstall && (
                  <button
                    type="button"
                    onClick={() => void triggerInstallPrompt()}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-zinc-900 px-3.5 py-2 text-xs font-medium text-white transition-colors hover:bg-zinc-800 dark:bg-zinc-100 dark:text-zinc-950 dark:hover:bg-zinc-200"
                  >
                    <Download className="h-3.5 w-3.5" />
                    Install App
                  </button>
                )}
                <button
                  type="button"
                  onClick={dismissInstallBanner}
                  className="rounded-xl border border-zinc-200 bg-white px-3.5 py-2 text-xs font-medium text-zinc-700 transition-colors hover:bg-zinc-100 dark:border-zinc-800 dark:bg-zinc-950 dark:text-zinc-300 dark:hover:bg-zinc-800"
                >
                  Maybe Later
                </button>
              </div>
            </div>
          </div>
        </aside>
      )}
    </div>
  );
}
