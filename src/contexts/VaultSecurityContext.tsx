import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from 'react';
import { useAuth } from './AuthContext';
import { getSecuritySettings } from '@/lib/firestore';
import { queryCameraPermissionStatus } from '@/services/biometrics';
import type { CameraPermissionState, SecuritySettings } from '@/types';

interface VaultSecurityContextValue {
  securitySettings: SecuritySettings | null;
  settingsLoading: boolean;
  pinVerified: boolean;
  faceVerified: boolean;
  pinToken: string | null;
  vaultSessionToken: string | null;
  folderTokens: Record<string, string>;
  cameraPermission: CameraPermissionState;
  phase1WorkspaceMode: boolean;
  unlockedFolderIds: string[];
  setPinVerified: (value: boolean) => void;
  setFaceVerified: (value: boolean) => void;
  setPinToken: (token: string | null) => void;
  setVaultSessionToken: (token: string | null) => void;
  setCameraPermission: (state: CameraPermissionState) => void;
  setPhase1WorkspaceMode: (value: boolean) => void;
  markFolderUnlocked: (folderId: string, folderToken?: string) => void;
  lockVaultSession: () => void;
  refreshSecuritySettings: () => Promise<void>;
}

const VaultSecurityContext = createContext<VaultSecurityContextValue | undefined>(undefined);

export function VaultSecurityProvider({ children }: { children: ReactNode }) {
  const { user, authorized } = useAuth();
  const [securitySettings, setSecuritySettings] = useState<SecuritySettings | null>(null);
  const [settingsLoading, setSettingsLoading] = useState<boolean>(false);

  // Security verification states and signed session tokens live strictly in React memory
  const [pinVerified, setPinVerified] = useState<boolean>(false);
  const [faceVerified, setFaceVerified] = useState<boolean>(false);
  const [pinToken, setPinToken] = useState<string | null>(null);
  const [vaultSessionToken, setVaultSessionToken] = useState<string | null>(null);
  const [folderTokens, setFolderTokens] = useState<Record<string, string>>({});
  const [cameraPermission, setCameraPermission] = useState<CameraPermissionState>('idle');
  const [phase1WorkspaceMode, setPhase1WorkspaceMode] = useState<boolean>(false);
  const [unlockedFolderIds, setUnlockedFolderIds] = useState<string[]>([]);

  const lockVaultSession = useCallback(() => {
    setPinVerified(false);
    setFaceVerified(false);
    setPinToken(null);
    setVaultSessionToken(null);
    setFolderTokens({});
    setPhase1WorkspaceMode(false);
    setUnlockedFolderIds([]);
  }, []);

  const refreshSecuritySettings = useCallback(async () => {
    if (!user || !authorized) return;
    setSettingsLoading(true);
    try {
      const [settings, camState] = await Promise.all([
        getSecuritySettings(),
        queryCameraPermissionStatus(),
      ]);
      setSecuritySettings(settings);
      setCameraPermission((prev) => (prev === 'granted' ? prev : camState));
    } catch {
      // Rules or network issue handled in UI
    } finally {
      setSettingsLoading(false);
    }
  }, [user, authorized]);

  useEffect(() => {
    if (!user || !authorized) {
      lockVaultSession();
      setSecuritySettings(null);
      return;
    }
    refreshSecuritySettings();
  }, [user, authorized, lockVaultSession, refreshSecuritySettings]);

  const markFolderUnlocked = useCallback((folderId: string, folderToken?: string) => {
    setUnlockedFolderIds((prev) => (prev.includes(folderId) ? prev : [...prev, folderId]));
    if (folderToken) {
      setFolderTokens((prev) => ({ ...prev, [folderId]: folderToken }));
    }
  }, []);

  return (
    <VaultSecurityContext.Provider
      value={{
        securitySettings,
        settingsLoading,
        pinVerified,
        faceVerified,
        pinToken,
        vaultSessionToken,
        folderTokens,
        cameraPermission,
        phase1WorkspaceMode,
        unlockedFolderIds,
        setPinVerified,
        setFaceVerified,
        setPinToken,
        setVaultSessionToken,
        setCameraPermission,
        setPhase1WorkspaceMode,
        markFolderUnlocked,
        lockVaultSession,
        refreshSecuritySettings,
      }}
    >
      {children}
    </VaultSecurityContext.Provider>
  );
}

export function useVaultSecurity(): VaultSecurityContextValue {
  const ctx = useContext(VaultSecurityContext);
  if (!ctx) throw new Error('useVaultSecurity must be used inside VaultSecurityProvider');
  return ctx;
}
