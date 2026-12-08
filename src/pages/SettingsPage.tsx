import { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Camera,
  CheckCircle2,
  CloudOff,
  KeyRound,
  Monitor,
  Moon,
  RotateCcw,
  ScanFace,
  Shield,
  Sun,
  Trash2,
} from 'lucide-react';
import { toast } from 'sonner';
import { useAuth } from '@/contexts/AuthContext';
import { useRegisterBusyOperation } from '@/contexts/PwaContext';
import { useSharedPrivate } from '@/contexts/SharedPrivateContext';
import { useTheme } from '@/contexts/ThemeContext';
import { useVaultSecurity } from '@/contexts/VaultSecurityContext';
import { DIRECTOR_UID } from '@/lib/firebase';
import {
  formatFirestoreDate,
  getApplicationSettings,
  getDirectorProfile,
  updateApplicationSettings,
  updateSecurityPreferences,
} from '@/lib/firestore';
import {
  enrollDirectorFaceDescriptors,
  requestFrontCameraStream,
  resetDirectorFaceTemplate,
  stopMediaStream,
} from '@/services/biometrics';
import { fetchCloudinaryHealth, type CloudinaryHealthResponse } from '@/services/cloudinary';
import {
  directorChangeSharedPrivatePin,
  directorRecoverSharedPrivatePin,
  directorRevokeSharedPrivateSessions,
  directorSetupSharedPrivatePin,
} from '@/services/sharedPrivate';
import { runMultiPoseEnrollmentCapture } from '@/services/faceRecognition';
import {
  changeVaultPin,
  isValidFourDigitPin,
  reauthenticateDirectorWithPassword,
  recoverVaultPin,
  setupVaultPin,
  verifyVaultPin,
} from '@/services/pinSecurity';
import type { DirectorProfile, ThemeMode } from '@/types';

export function SettingsPage() {
  const { user } = useAuth();
  const { theme, setTheme } = useTheme();
  const {
    status: sharedPrivateStatus,
    refreshStatus: refreshSharedPrivateStatus,
    lockSharedPrivate,
  } = useSharedPrivate();
  const {
    securitySettings,
    pinToken,
    vaultSessionToken,
    lockVaultSession,
    refreshSecuritySettings,
  } = useVaultSecurity();

  const [profile, setProfile] = useState<DirectorProfile | null>(null);
  const [siteTitle, setSiteTitle] = useState('Deven Jha Vault');
  const [publicGalleryTitle, setPublicGalleryTitle] = useState('Deven Jha — Public Archive');
  const [publicGalleryEnabled, setPublicGalleryEnabled] = useState(true);
  const [requireCameraPermission, setRequireCameraPermission] = useState(true);
  const [threatCaptureOnLockout, setThreatCaptureOnLockout] = useState(true);
  const [saving, setSaving] = useState(false);
  const [cloudinaryHealth, setCloudinaryHealth] = useState<CloudinaryHealthResponse | null>(null);

  // PIN change / recovery states
  const [currentPin, setCurrentPin] = useState('');
  const [newPin, setNewPin] = useState('');
  const [confirmNewPin, setConfirmNewPin] = useState('');
  const [pinBusy, setPinBusy] = useState(false);

  const [recoveryPassword, setRecoveryPassword] = useState('');
  const [recoveryPin, setRecoveryPin] = useState('');
  const [recoveryConfirmPin, setRecoveryConfirmPin] = useState('');
  const [recoveryBusy, setRecoveryBusy] = useState(false);

  // Face re-enrollment / template reset states
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const enrollAbortRef = useRef<AbortController | null>(null);
  const [faceStream, setFaceStream] = useState<MediaStream | null>(null);
  const [faceAuthPin, setFaceAuthPin] = useState('');
  const [faceAuthPassword, setFaceAuthPassword] = useState('');
  const [facePrompt, setFacePrompt] = useState<string | null>(null);
  const [faceStatusMsg, setFaceStatusMsg] = useState<string | null>(null);
  const [faceBusy, setFaceBusy] = useState(false);

  // Shared Private Master PIN & session management states (Director-only)
  const [spCurrentPin, setSpCurrentPin] = useState('');
  const [spNewPin, setSpNewPin] = useState('');
  const [spConfirmPin, setSpConfirmPin] = useState('');
  const [spPinBusy, setSpPinBusy] = useState(false);

  const [spRecoveryPassword, setSpRecoveryPassword] = useState('');
  const [spRecoveryPin, setSpRecoveryPin] = useState('');
  const [spRecoveryConfirmPin, setSpRecoveryConfirmPin] = useState('');
  const [spRecoveryBusy, setSpRecoveryBusy] = useState(false);
  const [spRevokeBusy, setSpRevokeBusy] = useState(false);

  useRegisterBusyOperation(
    pinBusy || recoveryBusy || faceBusy || spPinBusy || spRecoveryBusy || spRevokeBusy
  );

  useEffect(() => {
    fetchCloudinaryHealth().then(setCloudinaryHealth);
    void refreshSharedPrivateStatus();
  }, [refreshSharedPrivateStatus]);

  useEffect(() => {
    if (!user) return;
    Promise.all([getDirectorProfile(user.uid), getApplicationSettings()])
      .then(([prof, appSet]) => {
        setProfile(prof);
        setSiteTitle(appSet.siteTitle);
        setPublicGalleryTitle(appSet.publicGalleryTitle);
        setPublicGalleryEnabled(appSet.publicGalleryEnabled);
      })
      .catch(() => undefined);
  }, [user]);

  useEffect(() => {
    if (securitySettings) {
      setRequireCameraPermission(securitySettings.requireCameraPermission);
      setThreatCaptureOnLockout(securitySettings.threatCaptureOnLockout);
    }
  }, [securitySettings]);

  useEffect(() => {
    if (videoRef.current && faceStream) {
      videoRef.current.srcObject = faceStream;
    }
  }, [faceStream]);

  useEffect(() => {
    return () => {
      enrollAbortRef.current?.abort();
      stopMediaStream(faceStream);
    };
  }, [faceStream]);

  const handleChangeOrSetupPin = async (e: React.FormEvent) => {
    e.preventDefault();
    setPinBusy(true);
    try {
      const res = securitySettings?.pinConfigured
        ? await changeVaultPin(currentPin, newPin, confirmNewPin)
        : await setupVaultPin(newPin, confirmNewPin);
      if (res.ok) {
        setCurrentPin('');
        setNewPin('');
        setConfirmNewPin('');
        lockVaultSession();
        await refreshSecuritySettings();
        toast.success(res.message);
      } else {
        toast.error(res.message);
      }
    } finally {
      setPinBusy(false);
    }
  };

  const handleRecoverPin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!recoveryPassword) {
      toast.error('Enter your Director Firebase login password to authorize PIN recovery.');
      return;
    }
    setRecoveryBusy(true);
    try {
      const res = await recoverVaultPin(recoveryPin, recoveryConfirmPin, recoveryPassword);
      if (res.ok) {
        setRecoveryPassword('');
        setRecoveryPin('');
        setRecoveryConfirmPin('');
        lockVaultSession();
        await refreshSecuritySettings();
        toast.success(res.message);
      } else {
        toast.error(res.message);
      }
    } finally {
      setRecoveryBusy(false);
    }
  };

  const resolveFaceCredentialAuth = async (): Promise<{
    authorizedPinToken: string | null;
    authorizedVaultToken: string | null;
  }> => {
    if (vaultSessionToken || pinToken) {
      return {
        authorizedPinToken: pinToken,
        authorizedVaultToken: vaultSessionToken,
      };
    }
    if (isValidFourDigitPin(faceAuthPin)) {
      const pinCheck = await verifyVaultPin(faceAuthPin);
      if (!pinCheck.ok || !pinCheck.pinToken) {
        throw new Error(pinCheck.message || 'Invalid Vault PIN.');
      }
      return { authorizedPinToken: pinCheck.pinToken, authorizedVaultToken: null };
    }
    if (faceAuthPassword) {
      await reauthenticateDirectorWithPassword(faceAuthPassword);
      return { authorizedPinToken: null, authorizedVaultToken: null };
    }
    if (!securitySettings?.biometricEnrolled) {
      return { authorizedPinToken: null, authorizedVaultToken: null };
    }
    throw new Error(
      'Enter your 4-digit Vault PIN or Director Firebase password to authorize template changes.'
    );
  };

  const handleOpenSettingsCamera = async () => {
    setFaceStatusMsg(null);
    const cam = await requestFrontCameraStream();
    if (cam.stream) {
      setFaceStream(cam.stream);
      toast.success('Camera ready for multi-pose face capture.');
    } else if (cam.errorMessage) {
      setFaceStatusMsg(cam.errorMessage);
      toast.error(cam.errorMessage);
    }
  };

  const handleReEnrollFace = async () => {
    if (!videoRef.current) return;
    enrollAbortRef.current?.abort();
    const controller = new AbortController();
    enrollAbortRef.current = controller;

    setFaceBusy(true);
    setFaceStatusMsg(null);
    setFacePrompt('Checking credential authorization...');
    try {
      const { authorizedPinToken, authorizedVaultToken } = await resolveFaceCredentialAuth();
      const capture = await runMultiPoseEnrollmentCapture({
        videoEl: videoRef.current,
        signal: controller.signal,
        onPromptChange: setFacePrompt,
      });

      setFacePrompt('Encrypting descriptors & revoking previous template...');
      const res = await enrollDirectorFaceDescriptors({
        descriptors: capture.descriptors,
        poses: capture.poses,
        avgQuality: capture.avgQuality,
        pinToken: authorizedPinToken,
        vaultSessionToken: authorizedVaultToken,
      });

      setFacePrompt(null);
      setFaceStatusMsg(res.message);
      if (res.status === 'enrolled') {
        setFaceAuthPin('');
        setFaceAuthPassword('');
        stopMediaStream(faceStream);
        setFaceStream(null);
        lockVaultSession();
        await refreshSecuritySettings();
        toast.success(res.message);
      } else {
        toast.error(res.message);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Face re-enrollment failed.';
      setFacePrompt(null);
      setFaceStatusMsg(msg);
      toast.error(msg);
    } finally {
      setFaceBusy(false);
    }
  };

  const handleResetFaceTemplate = async () => {
    setFaceBusy(true);
    setFaceStatusMsg(null);
    try {
      const { authorizedPinToken, authorizedVaultToken } = await resolveFaceCredentialAuth();
      const res = await resetDirectorFaceTemplate({
        pinToken: authorizedPinToken,
        vaultSessionToken: authorizedVaultToken,
      });
      setFaceStatusMsg(res.message);
      if (res.status === 'reset') {
        setFaceAuthPin('');
        setFaceAuthPassword('');
        stopMediaStream(faceStream);
        setFaceStream(null);
        lockVaultSession();
        await refreshSecuritySettings();
        toast.success(res.message);
      } else {
        toast.error(res.message);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to reset face template.';
      setFaceStatusMsg(msg);
      toast.error(msg);
    } finally {
      setFaceBusy(false);
    }
  };

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await Promise.all([
        updateApplicationSettings({
          siteTitle: siteTitle.trim() || 'Deven Jha Vault',
          publicGalleryTitle: publicGalleryTitle.trim() || 'Deven Jha — Public Archive',
          publicGalleryEnabled,
        }),
        updateSecurityPreferences({
          requireCameraPermission,
          threatCaptureOnLockout,
        }),
      ]);
      await refreshSecuritySettings();
      toast.success('Vault settings saved to Firestore.');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Unable to save settings.');
    } finally {
      setSaving(false);
    }
  };

  const handleChangeOrSetupSharedPrivatePin = async (e: React.FormEvent) => {
    e.preventDefault();
    setSpPinBusy(true);
    try {
      const res = sharedPrivateStatus?.pinConfigured
        ? await directorChangeSharedPrivatePin(spCurrentPin, spNewPin, spConfirmPin)
        : await directorSetupSharedPrivatePin(spNewPin, spConfirmPin);
      if (res.ok) {
        setSpCurrentPin('');
        setSpNewPin('');
        setSpConfirmPin('');
        lockSharedPrivate();
        await refreshSharedPrivateStatus();
        toast.success(res.message);
      } else {
        toast.error(res.message);
      }
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : 'Failed to update Shared Private PIN.'
      );
    } finally {
      setSpPinBusy(false);
    }
  };

  const handleRecoverSharedPrivatePin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!spRecoveryPassword) {
      toast.error('Enter your Director Firebase login password to reset Shared Private PIN.');
      return;
    }
    setSpRecoveryBusy(true);
    try {
      const res = await directorRecoverSharedPrivatePin(
        spRecoveryPin,
        spRecoveryConfirmPin,
        spRecoveryPassword
      );
      if (res.ok) {
        setSpRecoveryPassword('');
        setSpRecoveryPin('');
        setSpRecoveryConfirmPin('');
        lockSharedPrivate();
        await refreshSharedPrivateStatus();
        toast.success(res.message);
      } else {
        toast.error(res.message);
      }
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : 'Failed to recover Shared Private PIN.'
      );
    } finally {
      setSpRecoveryBusy(false);
    }
  };

  const handleRevokeSharedPrivateSessions = async () => {
    setSpRevokeBusy(true);
    try {
      const res = await directorRevokeSharedPrivateSessions();
      lockSharedPrivate();
      await refreshSharedPrivateStatus();
      toast.success(res.message);
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : 'Failed to revoke Shared Private sessions.'
      );
    } finally {
      setSpRevokeBusy(false);
    }
  };

  const themeOptions: Array<{ value: ThemeMode; label: string; icon: React.ReactNode }> = [
    { value: 'light', label: 'Light', icon: <Sun className="h-3.5 w-3.5" /> },
    { value: 'dark', label: 'Dark', icon: <Moon className="h-3.5 w-3.5" /> },
    { value: 'system', label: 'System', icon: <Monitor className="h-3.5 w-3.5" /> },
  ];

  return (
    <div className="mx-auto max-w-4xl space-y-6 animate-fade-slide-up">
      {/* Director Session Identity */}
      <section className="rounded-2xl border border-zinc-200 bg-white p-6 dark:border-zinc-800 dark:bg-zinc-900">
        <h2 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
          Director Account
        </h2>
        <dl className="mt-4 grid grid-cols-1 gap-3 text-xs sm:grid-cols-3">
          <div className="rounded-xl border border-zinc-100 bg-zinc-50 p-3.5 dark:border-zinc-800 dark:bg-zinc-950">
            <dt className="text-[11px] text-zinc-500">Email</dt>
            <dd className="mt-1 truncate font-medium text-zinc-900 dark:text-zinc-100">
              {user?.email || '—'}
            </dd>
          </div>
          <div className="rounded-xl border border-zinc-100 bg-zinc-50 p-3.5 dark:border-zinc-800 dark:bg-zinc-950">
            <dt className="text-[11px] text-zinc-500">Firebase UID</dt>
            <dd className="mt-1 truncate font-mono text-[11px] text-zinc-900 dark:text-zinc-100">
              {user?.uid || '—'}
            </dd>
          </div>
          <div className="rounded-xl border border-zinc-100 bg-zinc-50 p-3.5 dark:border-zinc-800 dark:bg-zinc-950">
            <dt className="text-[11px] text-zinc-500">Last Login Recorded</dt>
            <dd className="mt-1 font-medium text-zinc-900 dark:text-zinc-100">
              {formatFirestoreDate(profile?.lastLoginAt)}
            </dd>
          </div>
        </dl>
      </section>

      {/* Appearance */}
      <section className="rounded-2xl border border-zinc-200 bg-white p-6 dark:border-zinc-800 dark:bg-zinc-900">
        <h2 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">Appearance</h2>
        <p className="mt-1 text-xs text-zinc-500 dark:text-zinc-400">
          Choose between Light, Dark, or OS-matched neutral archive themes.
        </p>
        <div className="mt-4 flex flex-wrap gap-2.5">
          {themeOptions.map((opt) => (
            <button
              key={opt.value}
              type="button"
              onClick={() => setTheme(opt.value)}
              className={`inline-flex items-center gap-2 rounded-xl border px-4 py-2 text-xs font-medium transition-colors ${
                theme === opt.value
                  ? 'border-zinc-900 bg-zinc-900 text-white dark:border-zinc-100 dark:bg-zinc-100 dark:text-zinc-950'
                  : 'border-zinc-200 bg-white text-zinc-700 hover:bg-zinc-100 dark:border-zinc-800 dark:bg-zinc-950 dark:text-zinc-300 dark:hover:bg-zinc-800'
              }`}
            >
              {opt.icon}
              {opt.label}
            </button>
          ))}
        </div>
      </section>

      {/* Firestore-backed Application & Security Preferences */}
      <form
        onSubmit={handleSaveSettings}
        className="space-y-5 rounded-2xl border border-zinc-200 bg-white p-6 dark:border-zinc-800 dark:bg-zinc-900"
      >
        <h2 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
          Archive & Security Preferences
        </h2>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div>
            <label className="block text-xs font-medium text-zinc-700 dark:text-zinc-300">
              Vault Display Title
            </label>
            <input
              type="text"
              value={siteTitle}
              onChange={(e) => setSiteTitle(e.target.value)}
              className="mt-1.5 w-full rounded-xl border border-zinc-300 bg-white px-3.5 py-2 text-sm text-zinc-900 focus:border-zinc-900 focus:outline-none dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-zinc-700 dark:text-zinc-300">
              Public Archive Title
            </label>
            <input
              type="text"
              value={publicGalleryTitle}
              onChange={(e) => setPublicGalleryTitle(e.target.value)}
              className="mt-1.5 w-full rounded-xl border border-zinc-300 bg-white px-3.5 py-2 text-sm text-zinc-900 focus:border-zinc-900 focus:outline-none dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
            />
          </div>
        </div>

        <div className="space-y-3 pt-1">
          <label className="flex cursor-pointer items-center gap-2.5">
            <input
              type="checkbox"
              checked={publicGalleryEnabled}
              onChange={(e) => setPublicGalleryEnabled(e.target.checked)}
              className="h-4 w-4 rounded border-zinc-300"
            />
            <span className="text-xs text-zinc-700 dark:text-zinc-300">
              Allow unauthenticated access to shared Public Gallery links
            </span>
          </label>
          <label className="flex cursor-pointer items-center gap-2.5">
            <input
              type="checkbox"
              checked={requireCameraPermission}
              onChange={(e) => setRequireCameraPermission(e.target.checked)}
              className="h-4 w-4 rounded border-zinc-300"
            />
            <span className="text-xs text-zinc-700 dark:text-zinc-300">
              Require front-camera permission for Private Vault biometric verification
            </span>
          </label>
          <label className="flex cursor-pointer items-center gap-2.5">
            <input
              type="checkbox"
              checked={threatCaptureOnLockout}
              onChange={(e) => setThreatCaptureOnLockout(e.target.checked)}
              className="h-4 w-4 rounded border-zinc-300"
            />
            <span className="text-xs text-zinc-700 dark:text-zinc-300">
              Capture security-camera photo on 3-attempt folder lockout (only when camera
              permission is granted)
            </span>
          </label>
        </div>

        <div className="flex justify-end">
          <button
            type="submit"
            disabled={saving}
            className="rounded-xl bg-zinc-900 px-4 py-2 text-xs font-medium text-white hover:bg-zinc-800 disabled:opacity-50 dark:bg-zinc-100 dark:text-zinc-950"
          >
            {saving ? 'Saving...' : 'Save Preferences'}
          </button>
        </div>
      </form>

      {/* Vault PIN & Director Recovery Controls */}
      <section className="space-y-5 rounded-2xl border border-zinc-200 bg-white p-6 dark:border-zinc-800 dark:bg-zinc-900">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="flex items-center gap-2 text-sm font-semibold text-zinc-900 dark:text-zinc-100">
              <KeyRound className="h-4 w-4" />
              Vault PIN & Director Recovery
            </h2>
            <p className="mt-1 text-xs text-zinc-500 dark:text-zinc-400">
              Changing or recovering your 4-digit Vault PIN immediately revokes all active Vault
              sessions on the server.
            </p>
          </div>
          <span className="rounded-full border border-zinc-200 bg-zinc-50 px-2.5 py-1 text-[11px] font-medium text-zinc-700 dark:border-zinc-800 dark:bg-zinc-950 dark:text-zinc-300">
            {securitySettings?.pinConfigured ? 'PIN Configured (scrypt-v1)' : 'PIN Not Configured'}
          </span>
        </div>

        <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
          <form onSubmit={handleChangeOrSetupPin} className="space-y-3 rounded-xl border border-zinc-100 bg-zinc-50 p-4 dark:border-zinc-800 dark:bg-zinc-950">
            <h3 className="text-xs font-semibold text-zinc-900 dark:text-zinc-100">
              {securitySettings?.pinConfigured ? 'Change Vault PIN' : 'Set Initial Vault PIN'}
            </h3>
            {securitySettings?.pinConfigured && (
              <input
                type="password"
                inputMode="numeric"
                maxLength={4}
                value={currentPin}
                onChange={(e) => setCurrentPin(e.target.value.replace(/\D/g, '').slice(0, 4))}
                placeholder="Current 4-digit PIN"
                className="w-full rounded-xl border border-zinc-300 bg-white px-3.5 py-2 text-xs text-zinc-900 focus:border-zinc-900 focus:outline-none dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100"
              />
            )}
            <input
              type="password"
              inputMode="numeric"
              maxLength={4}
              value={newPin}
              onChange={(e) => setNewPin(e.target.value.replace(/\D/g, '').slice(0, 4))}
              placeholder="New 4-digit PIN"
              className="w-full rounded-xl border border-zinc-300 bg-white px-3.5 py-2 text-xs text-zinc-900 focus:border-zinc-900 focus:outline-none dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100"
            />
            <input
              type="password"
              inputMode="numeric"
              maxLength={4}
              value={confirmNewPin}
              onChange={(e) => setConfirmNewPin(e.target.value.replace(/\D/g, '').slice(0, 4))}
              placeholder="Confirm new 4-digit PIN"
              className="w-full rounded-xl border border-zinc-300 bg-white px-3.5 py-2 text-xs text-zinc-900 focus:border-zinc-900 focus:outline-none dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100"
            />
            <button
              type="submit"
              disabled={pinBusy}
              className="w-full rounded-xl bg-zinc-900 px-3.5 py-2 text-xs font-medium text-white hover:bg-zinc-800 disabled:opacity-50 dark:bg-zinc-100 dark:text-zinc-950"
            >
              {pinBusy
                ? 'Updating PIN...'
                : securitySettings?.pinConfigured
                  ? 'Update PIN & Invalidate Sessions'
                  : 'Create Vault PIN'}
            </button>
          </form>

          <form onSubmit={handleRecoverPin} className="space-y-3 rounded-xl border border-zinc-100 bg-zinc-50 p-4 dark:border-zinc-800 dark:bg-zinc-950">
            <h3 className="text-xs font-semibold text-zinc-900 dark:text-zinc-100">
              Director PIN Recovery (Firebase Password)
            </h3>
            <p className="text-[11px] leading-relaxed text-zinc-500 dark:text-zinc-400">
              Forgot your 4-digit PIN? Re-authenticate with your Director Firebase login password
              to reset it and invalidate old sessions.
            </p>
            <input
              type="password"
              value={recoveryPassword}
              onChange={(e) => setRecoveryPassword(e.target.value)}
              placeholder="Director Firebase account password"
              className="w-full rounded-xl border border-zinc-300 bg-white px-3.5 py-2 text-xs text-zinc-900 focus:border-zinc-900 focus:outline-none dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100"
            />
            <input
              type="password"
              inputMode="numeric"
              maxLength={4}
              value={recoveryPin}
              onChange={(e) => setRecoveryPin(e.target.value.replace(/\D/g, '').slice(0, 4))}
              placeholder="Replacement 4-digit PIN"
              className="w-full rounded-xl border border-zinc-300 bg-white px-3.5 py-2 text-xs text-zinc-900 focus:border-zinc-900 focus:outline-none dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100"
            />
            <input
              type="password"
              inputMode="numeric"
              maxLength={4}
              value={recoveryConfirmPin}
              onChange={(e) => setRecoveryConfirmPin(e.target.value.replace(/\D/g, '').slice(0, 4))}
              placeholder="Confirm replacement 4-digit PIN"
              className="w-full rounded-xl border border-zinc-300 bg-white px-3.5 py-2 text-xs text-zinc-900 focus:border-zinc-900 focus:outline-none dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100"
            />
            <button
              type="submit"
              disabled={recoveryBusy}
              className="w-full rounded-xl border border-zinc-300 bg-white px-3.5 py-2 text-xs font-medium text-zinc-900 hover:bg-zinc-100 disabled:opacity-50 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100 dark:hover:bg-zinc-800"
            >
              {recoveryBusy ? 'Recovering PIN...' : 'Verify Password & Reset Vault PIN'}
            </button>
          </form>
        </div>
      </section>

      {/* Browser Face Recognition Management (Re-Enrollment & Reset) */}
      <section className="space-y-4 rounded-2xl border border-zinc-200 bg-white p-6 dark:border-zinc-800 dark:bg-zinc-900">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="flex items-center gap-2 text-sm font-semibold text-zinc-900 dark:text-zinc-100">
              <ScanFace className="h-4 w-4" />
              Browser Face Recognition & Template Controls
            </h2>
            <p className="mt-1 text-xs text-zinc-500 dark:text-zinc-400">
              Uses MIT-licensed <code>face-api.js</code> descriptors +{' '}
              <code>MediaPipe Face Landmarker</code> blink/head-turn prompts. Encrypted descriptors
              are stored in server-only Firestore; never in <code>localStorage</code>.
            </p>
          </div>
          <span className="rounded-full border border-zinc-200 bg-zinc-50 px-2.5 py-1 text-[11px] font-medium text-zinc-700 dark:border-zinc-800 dark:bg-zinc-950 dark:text-zinc-300">
            {securitySettings?.biometricEnrolled ? 'Template Enrolled' : 'Not Enrolled'}
          </span>
        </div>

        <div className="flex items-start gap-2.5 rounded-xl border border-amber-300/70 bg-amber-50 p-3.5 text-[11px] text-amber-950 dark:border-amber-800/70 dark:bg-amber-950/30 dark:text-amber-200">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
          <p className="leading-relaxed">
            <strong>Convenience Security Notice:</strong> Browser-side face recognition and
            blink/head-turn challenges are personal convenience gates, not reliable anti-spoofing
            or bank-grade biometrics. Re-enrolling or resetting your template immediately revokes
            old templates and invalidates all previous Vault sessions.
          </p>
        </div>

        {securitySettings?.biometricEnrolled && !vaultSessionToken && !pinToken && (
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <input
              type="password"
              inputMode="numeric"
              maxLength={4}
              value={faceAuthPin}
              onChange={(e) => setFaceAuthPin(e.target.value.replace(/\D/g, '').slice(0, 4))}
              placeholder="Current Vault PIN (or use password ->)"
              className="rounded-xl border border-zinc-300 bg-white px-3.5 py-2 text-xs text-zinc-900 focus:border-zinc-900 focus:outline-none dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
            />
            <input
              type="password"
              value={faceAuthPassword}
              onChange={(e) => setFaceAuthPassword(e.target.value)}
              placeholder="Or Director Firebase recovery password"
              className="rounded-xl border border-zinc-300 bg-white px-3.5 py-2 text-xs text-zinc-900 focus:border-zinc-900 focus:outline-none dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
            />
          </div>
        )}

        {faceStream && (
          <div className="relative mx-auto max-w-md overflow-hidden rounded-xl border border-zinc-200 bg-zinc-950 dark:border-zinc-800">
            <video
              ref={videoRef}
              autoPlay
              playsInline
              muted
              className="aspect-video w-full -scale-x-100 object-cover"
            />
            {facePrompt && (
              <div className="absolute inset-x-2 bottom-2 rounded-lg bg-black/75 px-3 py-1.5 text-center text-xs text-white">
                {facePrompt}
              </div>
            )}
          </div>
        )}

        <div className="flex flex-wrap gap-2.5">
          {!faceStream ? (
            <button
              type="button"
              onClick={handleOpenSettingsCamera}
              disabled={faceBusy}
              className="inline-flex items-center gap-2 rounded-xl bg-zinc-900 px-4 py-2 text-xs font-medium text-white hover:bg-zinc-800 disabled:opacity-50 dark:bg-zinc-100 dark:text-zinc-950"
            >
              <Camera className="h-3.5 w-3.5" />
              {securitySettings?.biometricEnrolled
                ? 'Open Camera to Re-Enroll Face'
                : 'Open Camera to Enroll Face'}
            </button>
          ) : (
            <button
              type="button"
              onClick={handleReEnrollFace}
              disabled={faceBusy}
              className="inline-flex items-center gap-2 rounded-xl bg-zinc-900 px-4 py-2 text-xs font-medium text-white hover:bg-zinc-800 disabled:opacity-50 dark:bg-zinc-100 dark:text-zinc-950"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              {faceBusy ? 'Capturing Multi-Pose Descriptors...' : 'Capture & Save New Face Template'}
            </button>
          )}

          {securitySettings?.biometricEnrolled && (
            <button
              type="button"
              onClick={handleResetFaceTemplate}
              disabled={faceBusy}
              className="inline-flex items-center gap-2 rounded-xl border border-red-300 bg-red-50 px-4 py-2 text-xs font-medium text-red-700 hover:bg-red-100 disabled:opacity-50 dark:border-red-900/60 dark:bg-red-950/30 dark:text-red-300"
            >
              <Trash2 className="h-3.5 w-3.5" />
              Reset / Revoke Face Template
            </button>
          )}
        </div>

        {faceStatusMsg && (
          <div className="rounded-xl border border-zinc-200 bg-zinc-50 p-3 text-xs text-zinc-700 dark:border-zinc-800 dark:bg-zinc-950 dark:text-zinc-300">
            {faceStatusMsg}
          </div>
        )}
      </section>

      {/* Shared Private Master PIN & Session Controls */}
      <section className="space-y-5 rounded-2xl border border-zinc-200 bg-white p-6 dark:border-zinc-800 dark:bg-zinc-900">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="flex items-center gap-2 text-sm font-semibold text-zinc-900 dark:text-zinc-100">
              <KeyRound className="h-4 w-4" />
              Shared Private Master PIN &amp; Sessions
            </h2>
            <p className="mt-1 text-xs text-zinc-500 dark:text-zinc-400">
              Isolated PIN-only gallery access for invited viewers (no face check or Director login
              required). Actual PIN values are never stored in plaintext or displayed.
            </p>
          </div>
          <span className="rounded-full border border-zinc-200 bg-zinc-50 px-2.5 py-1 text-[11px] font-medium text-zinc-700 dark:border-zinc-800 dark:bg-zinc-950 dark:text-zinc-300">
            {sharedPrivateStatus?.pinConfigured ? 'PIN Configured (scrypt-v1)' : 'PIN Not Configured'}
          </span>
        </div>

        <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
          <form
            onSubmit={handleChangeOrSetupSharedPrivatePin}
            className="space-y-3 rounded-xl border border-zinc-100 bg-zinc-50 p-4 dark:border-zinc-800 dark:bg-zinc-950"
          >
            <h3 className="text-xs font-semibold text-zinc-900 dark:text-zinc-100">
              {sharedPrivateStatus?.pinConfigured
                ? 'Change Shared Private Master PIN'
                : 'Set Shared Private Master PIN'}
            </h3>
            {sharedPrivateStatus?.pinConfigured && (
              <input
                type="password"
                inputMode="numeric"
                maxLength={4}
                value={spCurrentPin}
                onChange={(e) => setSpCurrentPin(e.target.value.replace(/\D/g, '').slice(0, 4))}
                placeholder="Current 4-digit Shared Private PIN"
                className="w-full rounded-xl border border-zinc-300 bg-white px-3.5 py-2 text-xs text-zinc-900 focus:border-zinc-900 focus:outline-none dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100"
              />
            )}
            <input
              type="password"
              inputMode="numeric"
              maxLength={4}
              value={spNewPin}
              onChange={(e) => setSpNewPin(e.target.value.replace(/\D/g, '').slice(0, 4))}
              placeholder="New 4-digit Shared Private PIN"
              className="w-full rounded-xl border border-zinc-300 bg-white px-3.5 py-2 text-xs text-zinc-900 focus:border-zinc-900 focus:outline-none dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100"
            />
            <input
              type="password"
              inputMode="numeric"
              maxLength={4}
              value={spConfirmPin}
              onChange={(e) => setSpConfirmPin(e.target.value.replace(/\D/g, '').slice(0, 4))}
              placeholder="Confirm 4-digit Shared Private PIN"
              className="w-full rounded-xl border border-zinc-300 bg-white px-3.5 py-2 text-xs text-zinc-900 focus:border-zinc-900 focus:outline-none dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100"
            />
            <button
              type="submit"
              disabled={spPinBusy}
              className="w-full rounded-xl bg-zinc-900 px-3.5 py-2 text-xs font-medium text-white hover:bg-zinc-800 disabled:opacity-50 dark:bg-zinc-100 dark:text-zinc-950"
            >
              {spPinBusy
                ? 'Saving PIN...'
                : sharedPrivateStatus?.pinConfigured
                  ? 'Update Shared Private PIN'
                  : 'Create Shared Private PIN'}
            </button>
          </form>

          <form
            onSubmit={handleRecoverSharedPrivatePin}
            className="space-y-3 rounded-xl border border-zinc-100 bg-zinc-50 p-4 dark:border-zinc-800 dark:bg-zinc-950"
          >
            <h3 className="text-xs font-semibold text-zinc-900 dark:text-zinc-100">
              Reset Shared Private PIN (Director Password)
            </h3>
            <p className="text-[11px] leading-relaxed text-zinc-500 dark:text-zinc-400">
              Re-authenticate with your Director Firebase password to replace the Shared Private
              PIN and revoke all active viewer sessions.
            </p>
            <input
              type="password"
              value={spRecoveryPassword}
              onChange={(e) => setSpRecoveryPassword(e.target.value)}
              placeholder="Director Firebase account password"
              className="w-full rounded-xl border border-zinc-300 bg-white px-3.5 py-2 text-xs text-zinc-900 focus:border-zinc-900 focus:outline-none dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100"
            />
            <input
              type="password"
              inputMode="numeric"
              maxLength={4}
              value={spRecoveryPin}
              onChange={(e) => setSpRecoveryPin(e.target.value.replace(/\D/g, '').slice(0, 4))}
              placeholder="Replacement 4-digit PIN"
              className="w-full rounded-xl border border-zinc-300 bg-white px-3.5 py-2 text-xs text-zinc-900 focus:border-zinc-900 focus:outline-none dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100"
            />
            <input
              type="password"
              inputMode="numeric"
              maxLength={4}
              value={spRecoveryConfirmPin}
              onChange={(e) =>
                setSpRecoveryConfirmPin(e.target.value.replace(/\D/g, '').slice(0, 4))
              }
              placeholder="Confirm replacement 4-digit PIN"
              className="w-full rounded-xl border border-zinc-300 bg-white px-3.5 py-2 text-xs text-zinc-900 focus:border-zinc-900 focus:outline-none dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100"
            />
            <button
              type="submit"
              disabled={spRecoveryBusy}
              className="w-full rounded-xl border border-zinc-300 bg-white px-3.5 py-2 text-xs font-medium text-zinc-900 hover:bg-zinc-100 disabled:opacity-50 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100 dark:hover:bg-zinc-800"
            >
              {spRecoveryBusy ? 'Resetting PIN...' : 'Verify Password & Reset Shared Private PIN'}
            </button>
          </form>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-zinc-100 bg-zinc-50 px-4 py-3 text-xs dark:border-zinc-800 dark:bg-zinc-950">
          <span className="text-zinc-600 dark:text-zinc-400">
            Shared Private Cloudinary:{' '}
            <strong>
              {sharedPrivateStatus?.cloudinary.allConfigured
                ? 'Configured (Authenticated Delivery)'
                : 'Awaiting Dedicated SHARED_PRIVATE_* Env Vars'}
            </strong>
          </span>
          <button
            type="button"
            onClick={() => void handleRevokeSharedPrivateSessions()}
            disabled={spRevokeBusy}
            className="rounded-xl border border-red-300 bg-red-50 px-3.5 py-1.5 text-xs font-medium text-red-700 transition-colors hover:bg-red-100 disabled:opacity-50 dark:border-red-900/60 dark:bg-red-950/30 dark:text-red-300"
          >
            {spRevokeBusy ? 'Revoking...' : 'Lock & Revoke All Shared Private Sessions'}
          </button>
        </div>
      </section>

      {/* Integration Status Summary */}
      <section className="rounded-2xl border border-zinc-200 bg-white p-6 dark:border-zinc-800 dark:bg-zinc-900">
        <h2 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
          Security & Storage Integration Status
        </h2>
        <div className="mt-4 space-y-2.5 text-xs">
          <div className="flex items-center justify-between rounded-xl border border-zinc-100 px-4 py-3 dark:border-zinc-800">
            <span className="flex items-center gap-2 font-medium">
              <CheckCircle2 className="h-4 w-4 text-emerald-500" />
              Firebase Authentication & Cloud Firestore
            </span>
            <span className="text-zinc-500">Active (deven-jha-gallery)</span>
          </div>
          <div className="flex items-center justify-between rounded-xl border border-zinc-100 px-4 py-3 dark:border-zinc-800">
            <span className="flex items-center gap-2 font-medium">
              <Shield className="h-4 w-4 text-zinc-500" />
              VITE_DIRECTOR_UID Client Guard
            </span>
            <span className="font-mono text-zinc-500">
              {DIRECTOR_UID ? 'Configured' : 'Set in .env'}
            </span>
          </div>
          <div className="flex items-center justify-between rounded-xl border border-zinc-100 px-4 py-3 dark:border-zinc-800">
            <span className="flex items-center gap-2 font-medium">
              {cloudinaryHealth?.allAccountsConfigured ? (
                <CheckCircle2 className="h-4 w-4 text-emerald-500" />
              ) : (
                <CloudOff className="h-4 w-4 text-amber-500" />
              )}
              Cloudinary 4-Account Backend (Signing, Admin Usage, Delete)
            </span>
            <span className="text-zinc-500">
              {cloudinaryHealth?.allAccountsConfigured
                ? 'Active (4/4 accounts)'
                : cloudinaryHealth
                  ? `${Object.values(cloudinaryHealth.accounts).filter((a) => a.configured).length}/4 configured`
                  : 'Awaiting Vercel / Server Secrets'}
            </span>
          </div>
          <div className="flex items-center justify-between rounded-xl border border-zinc-100 px-4 py-3 dark:border-zinc-800">
            <span className="flex items-center gap-2 font-medium">
              {cloudinaryHealth?.vaultSessionSecretConfigured ? (
                <CheckCircle2 className="h-4 w-4 text-emerald-500" />
              ) : (
                <CloudOff className="h-4 w-4 text-amber-500" />
              )}
              Vault PIN & Browser Face Security (Encrypted Descriptors)
            </span>
            <span className="text-zinc-500">
              {cloudinaryHealth?.vaultSessionSecretConfigured
                ? securitySettings?.biometricEnrolled
                  ? 'Active (face-api.js + MediaPipe)'
                  : 'Ready (Awaiting Face Enrollment)'
                : 'Requires VAULT_SESSION_SECRET'}
            </span>
          </div>
        </div>
      </section>
    </div>
  );
}
