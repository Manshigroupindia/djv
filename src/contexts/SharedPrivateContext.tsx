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
import { useAuth } from './AuthContext';
import {
  fetchSharedPrivateStatus,
  SharedPrivateApiError,
} from '@/services/sharedPrivate';
import type { SharedPrivateStatus } from '@/types';

interface SharedPrivateFolderSession {
  token: string;
  expiresAt: number;
}

interface SharedPrivateContextValue {
  status: SharedPrivateStatus | null;
  statusLoading: boolean;
  sessionToken: string | null;
  expiresAt: number | null;
  unlocked: boolean;
  folderTokens: Record<string, string>;
  refreshStatus: () => Promise<void>;
  grantMasterSession: (token: string, expiresAt: number) => void;
  grantFolderToken: (folderId: string, token: string, expiresAt: number) => void;
  clearFolderToken: (folderId: string) => void;
  lockSharedPrivate: () => void;
  handleApiError: (err: unknown) => void;
}

const SharedPrivateContext = createContext<SharedPrivateContextValue | undefined>(undefined);

export function SharedPrivateProvider({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  const prevUserUidRef = useRef<string | null>(null);

  // Strictly in-memory session state: never stored in localStorage, sessionStorage, or IndexedDB
  const [status, setStatus] = useState<SharedPrivateStatus | null>(null);
  const [statusLoading, setStatusLoading] = useState<boolean>(false);
  const [sessionToken, setSessionToken] = useState<string | null>(null);
  const [expiresAt, setExpiresAt] = useState<number | null>(null);
  const [folderSessions, setFolderSessions] = useState<
    Record<string, SharedPrivateFolderSession>
  >({});

  const lockSharedPrivate = useCallback(() => {
    setSessionToken(null);
    setExpiresAt(null);
    setFolderSessions({});
  }, []);

  const refreshStatus = useCallback(async () => {
    setStatusLoading(true);
    try {
      const next = await fetchSharedPrivateStatus();
      setStatus(next);
    } catch {
      // Surface status gracefully if backend unavailable
    } finally {
      setStatusLoading(false);
    }
  }, []);

  const grantMasterSession = useCallback((token: string, nextExpiresAt: number) => {
    setSessionToken(token);
    setExpiresAt(nextExpiresAt);
    setFolderSessions({});
  }, []);

  const grantFolderToken = useCallback(
    (folderId: string, token: string, nextExpiresAt: number) => {
      setFolderSessions((prev) => ({
        ...prev,
        [folderId]: { token, expiresAt: nextExpiresAt },
      }));
    },
    []
  );

  const clearFolderToken = useCallback((folderId: string) => {
    setFolderSessions((prev) => {
      if (!(folderId in prev)) return prev;
      const copy = { ...prev };
      delete copy[folderId];
      return copy;
    });
  }, []);

  const handleApiError = useCallback(
    (err: unknown) => {
      if (!(err instanceof SharedPrivateApiError)) return;
      if (
        err.code === 'SHARED_PRIVATE_PIN_REQUIRED' ||
        err.code === 'SHARED_PRIVATE_SESSION_REVOKED' ||
        err.code === 'SHARED_PRIVATE_SESSION_EXPIRED'
      ) {
        lockSharedPrivate();
      }
    },
    [lockSharedPrivate]
  );

  // Clear Shared Private session on explicit Director logout (signed in -> signed out)
  useEffect(() => {
    const currentUid = user?.uid ?? null;
    if (prevUserUidRef.current && !currentUid) {
      lockSharedPrivate();
    }
    prevUserUidRef.current = currentUid;
  }, [user, lockSharedPrivate]);

  // Clear Shared Private session immediately if browser loses network connectivity
  useEffect(() => {
    const handleOffline = () => {
      lockSharedPrivate();
    };
    window.addEventListener('offline', handleOffline);
    return () => window.removeEventListener('offline', handleOffline);
  }, [lockSharedPrivate]);

  // Auto-lock master session exactly at server token expiry
  useEffect(() => {
    if (!sessionToken || !expiresAt) return;
    const remainingMs = expiresAt - Date.now();
    if (remainingMs <= 0) {
      lockSharedPrivate();
      toast.info('Shared Private session expired. Enter PIN again.');
      return;
    }
    const timer = window.setTimeout(() => {
      lockSharedPrivate();
      toast.info('Shared Private session expired. Enter PIN again.');
    }, remainingMs);
    return () => window.clearTimeout(timer);
  }, [sessionToken, expiresAt, lockSharedPrivate]);

  // Independent expiry cleanup for individual folder PIN tokens
  useEffect(() => {
    const entries = Object.entries(folderSessions);
    if (entries.length === 0) return;

    const now = Date.now();
    let earliestRemaining = Infinity;
    const expiredIds: string[] = [];

    for (const [fId, entry] of entries) {
      const rem = entry.expiresAt - now;
      if (rem <= 0) {
        expiredIds.push(fId);
      } else if (rem < earliestRemaining) {
        earliestRemaining = rem;
      }
    }

    if (expiredIds.length > 0) {
      setFolderSessions((prev) => {
        const copy = { ...prev };
        for (const id of expiredIds) delete copy[id];
        return copy;
      });
      return;
    }

    const timer = window.setTimeout(() => {
      const checkNow = Date.now();
      setFolderSessions((prev) => {
        const next: Record<string, SharedPrivateFolderSession> = {};
        for (const [id, entry] of Object.entries(prev)) {
          if (entry.expiresAt > checkNow) next[id] = entry;
        }
        return next;
      });
    }, earliestRemaining);

    return () => window.clearTimeout(timer);
  }, [folderSessions]);

  const folderTokens: Record<string, string> = {};
  for (const [id, entry] of Object.entries(folderSessions)) {
    folderTokens[id] = entry.token;
  }

  return (
    <SharedPrivateContext.Provider
      value={{
        status,
        statusLoading,
        sessionToken,
        expiresAt,
        unlocked: Boolean(sessionToken && (!expiresAt || expiresAt > Date.now())),
        folderTokens,
        refreshStatus,
        grantMasterSession,
        grantFolderToken,
        clearFolderToken,
        lockSharedPrivate,
        handleApiError,
      }}
    >
      {children}
    </SharedPrivateContext.Provider>
  );
}

export function useSharedPrivate(): SharedPrivateContextValue {
  const ctx = useContext(SharedPrivateContext);
  if (!ctx) throw new Error('useSharedPrivate must be used inside SharedPrivateProvider');
  return ctx;
}
