import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { toast } from 'sonner';
import { useVaultSecurity } from './VaultSecurityContext';
import {
  detectInstallPlatform,
  getPlatformInstallInstructions,
  isInstallDismissedRecently,
  isStandaloneDisplayMode,
  recordInstallDismissal,
  registerSingleServiceWorker,
  type BeforeInstallPromptEvent,
  type InstallPlatform,
} from '@/services/pwa';

interface PwaContextValue {
  isOnline: boolean;
  isStandalone: boolean;
  isInstalled: boolean;
  canPromptInstall: boolean;
  installBannerVisible: boolean;
  installPlatform: InstallPlatform;
  installInstructions: string;
  updateAvailable: boolean;
  isBusy: boolean;
  triggerInstallPrompt: () => Promise<void>;
  dismissInstallBanner: () => void;
  applyServiceWorkerUpdate: () => void;
  dismissUpdateBanner: () => void;
  beginBusyOperation: () => void;
  endBusyOperation: () => void;
}

const PwaContext = createContext<PwaContextValue | undefined>(undefined);

export function PwaProvider({ children }: { children: ReactNode }) {
  const { lockVaultSession } = useVaultSecurity();

  const [isOnline, setIsOnline] = useState<boolean>(() =>
    typeof navigator !== 'undefined' && navigator.onLine === false ? false : true
  );
  const [isStandalone, setIsStandalone] = useState<boolean>(() => isStandaloneDisplayMode());
  const [isInstalled, setIsInstalled] = useState<boolean>(() => isStandaloneDisplayMode());
  const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [installDismissed, setInstallDismissed] = useState<boolean>(() =>
    isInstallDismissedRecently()
  );
  const [waitingWorker, setWaitingWorker] = useState<ServiceWorker | null>(null);
  const [updateDismissed, setUpdateDismissed] = useState<boolean>(false);
  const [busyCount, setBusyCount] = useState<number>(0);

  const busyCountRef = useRef<number>(0);
  const userRequestedReloadRef = useRef<boolean>(false);
  const installPlatform = detectInstallPlatform();
  const installInstructions = getPlatformInstallInstructions(installPlatform);

  const beginBusyOperation = useCallback(() => {
    busyCountRef.current += 1;
    setBusyCount(busyCountRef.current);
  }, []);

  const endBusyOperation = useCallback(() => {
    busyCountRef.current = Math.max(0, busyCountRef.current - 1);
    setBusyCount(busyCountRef.current);
  }, []);

  // Track connectivity and immediately lock Private Vault session when offline
  useEffect(() => {
    const handleOnline = () => setIsOnline(true);
    const handleOffline = () => {
      setIsOnline(false);
      lockVaultSession();
    };

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, [lockVaultSession]);

  // Capture browser install prompt and standalone / appinstalled transitions
  useEffect(() => {
    const mediaQuery =
      typeof window.matchMedia === 'function'
        ? window.matchMedia('(display-mode: standalone)')
        : null;

    const syncStandalone = () => {
      const standalone = isStandaloneDisplayMode();
      setIsStandalone(standalone);
      if (standalone) {
        setIsInstalled(true);
        setDeferredPrompt(null);
      }
    };

    const handleBeforeInstallPrompt = (event: Event) => {
      event.preventDefault();
      if (isStandaloneDisplayMode()) {
        return;
      }
      setDeferredPrompt(event as BeforeInstallPromptEvent);
    };

    const handleAppInstalled = () => {
      setIsInstalled(true);
      setDeferredPrompt(null);
      setInstallDismissed(true);
      toast.success('Deven Jha Vault installed on your device.');
    };

    window.addEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
    window.addEventListener('appinstalled', handleAppInstalled);
    mediaQuery?.addEventListener?.('change', syncStandalone);

    return () => {
      window.removeEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
      window.removeEventListener('appinstalled', handleAppInstalled);
      mediaQuery?.removeEventListener?.('change', syncStandalone);
    };
  }, []);

  // Single guarded Service Worker registration + waiting update lifecycle
  useEffect(() => {
    if (!import.meta.env.PROD || !('serviceWorker' in navigator)) {
      return;
    }

    let cancelled = false;
    let currentRegistration: ServiceWorkerRegistration | null = null;
    let updateIntervalId: number | null = null;

    const handleWaitingWorker = (worker: ServiceWorker | null) => {
      if (!cancelled && worker) {
        setWaitingWorker(worker);
        setUpdateDismissed(false);
      }
    };

    const handleUpdateFound = () => {
      const installing = currentRegistration?.installing;
      if (!installing) return;
      installing.addEventListener('statechange', () => {
        if (installing.state === 'installed' && navigator.serviceWorker.controller) {
          handleWaitingWorker(currentRegistration?.waiting || installing);
        }
      });
    };

    const handleControllerChange = () => {
      if (userRequestedReloadRef.current && busyCountRef.current === 0) {
        userRequestedReloadRef.current = false;
        window.location.reload();
      }
    };

    navigator.serviceWorker.addEventListener('controllerchange', handleControllerChange);

    registerSingleServiceWorker().then((reg) => {
      if (!reg || cancelled) return;
      currentRegistration = reg;
      if (reg.waiting) {
        handleWaitingWorker(reg.waiting);
      }
      reg.addEventListener('updatefound', handleUpdateFound);
      updateIntervalId = window.setInterval(() => {
        if (navigator.onLine && busyCountRef.current === 0) {
          reg.update().catch(() => undefined);
        }
      }, 30 * 60 * 1000);
    });

    return () => {
      cancelled = true;
      navigator.serviceWorker.removeEventListener('controllerchange', handleControllerChange);
      currentRegistration?.removeEventListener('updatefound', handleUpdateFound);
      if (updateIntervalId !== null) {
        window.clearInterval(updateIntervalId);
      }
    };
  }, []);

  const triggerInstallPrompt = useCallback(async () => {
    if (!deferredPrompt) return;
    try {
      await deferredPrompt.prompt();
      const choice = await deferredPrompt.userChoice;
      if (choice.outcome === 'accepted') {
        setIsInstalled(true);
        setDeferredPrompt(null);
      } else {
        recordInstallDismissal();
        setInstallDismissed(true);
        setDeferredPrompt(null);
      }
    } catch {
      setDeferredPrompt(null);
    }
  }, [deferredPrompt]);

  const dismissInstallBanner = useCallback(() => {
    recordInstallDismissal();
    setInstallDismissed(true);
  }, []);

  const applyServiceWorkerUpdate = useCallback(() => {
    if (!waitingWorker) return;
    if (busyCountRef.current > 0) {
      toast.warning(
        'Finish active media upload or security verification before applying the update.'
      );
      return;
    }
    userRequestedReloadRef.current = true;
    waitingWorker.postMessage({ type: 'SKIP_WAITING' });
  }, [waitingWorker]);

  const dismissUpdateBanner = useCallback(() => {
    setUpdateDismissed(true);
  }, []);

  const canPromptInstall = Boolean(deferredPrompt);
  const installBannerVisible =
    isOnline && !isStandalone && !isInstalled && !installDismissed;
  const updateAvailable = Boolean(waitingWorker) && !updateDismissed;

  return (
    <PwaContext.Provider
      value={{
        isOnline,
        isStandalone,
        isInstalled,
        canPromptInstall,
        installBannerVisible,
        installPlatform,
        installInstructions,
        updateAvailable,
        isBusy: busyCount > 0,
        triggerInstallPrompt,
        dismissInstallBanner,
        applyServiceWorkerUpdate,
        dismissUpdateBanner,
        beginBusyOperation,
        endBusyOperation,
      }}
    >
      {children}
    </PwaContext.Provider>
  );
}

export function usePwa(): PwaContextValue {
  const ctx = useContext(PwaContext);
  if (!ctx) {
    throw new Error('usePwa must be used inside PwaProvider');
  }
  return ctx;
}

export function useRegisterBusyOperation(active: boolean): void {
  const ctx = useContext(PwaContext);
  const registeredRef = useRef(false);

  useEffect(() => {
    if (!ctx) return;
    if (active && !registeredRef.current) {
      registeredRef.current = true;
      ctx.beginBusyOperation();
    } else if (!active && registeredRef.current) {
      registeredRef.current = false;
      ctx.endBusyOperation();
    }
  }, [active, ctx]);

  useEffect(() => {
    return () => {
      if (ctx && registeredRef.current) {
        registeredRef.current = false;
        ctx.endBusyOperation();
      }
    };
  }, [ctx]);
}
