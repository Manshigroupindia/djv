import { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Camera,
  CameraOff,
  CheckCircle2,
  KeyRound,
  Lock,
  ScanFace,
  ShieldCheck,
} from 'lucide-react';
import { toast } from 'sonner';
import { useRegisterBusyOperation } from '@/contexts/PwaContext';
import { useVaultSecurity } from '@/contexts/VaultSecurityContext';
import {
  enrollDirectorFaceDescriptors,
  fetchBiometricChallenge,
  requestFrontCameraStream,
  stopMediaStream,
  verifyDirectorFaceDescriptors,
} from '@/services/biometrics';
import {
  runLiveChallengeVerification,
  runMultiPoseEnrollmentCapture,
} from '@/services/faceRecognition';
import {
  isValidFourDigitPin,
  setupVaultPin,
  verifyVaultPin,
} from '@/services/pinSecurity';

export function VaultSecurityGate() {
  const {
    securitySettings,
    settingsLoading,
    pinVerified,
    faceVerified,
    pinToken,
    cameraPermission,
    setPinVerified,
    setFaceVerified,
    setPinToken,
    setVaultSessionToken,
    setCameraPermission,
    setPhase1WorkspaceMode,
    refreshSecuritySettings,
  } = useVaultSecurity();

  const isFirstTimeSetup =
    !securitySettings?.biometricEnrolled || !securitySettings?.pinConfigured;

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const [stream, setStream] = useState<MediaStream | null>(null);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [biometricStatusMsg, setBiometricStatusMsg] = useState<string | null>(null);
  const [livePrompt, setLivePrompt] = useState<string | null>(null);
  const [biometricProcessing, setBiometricProcessing] = useState(false);

  // PIN states
  const [pin, setPin] = useState('');
  const [confirmPin, setConfirmPin] = useState('');
  const [pinStatusMsg, setPinStatusMsg] = useState<string | null>(null);
  const [pinProcessing, setPinProcessing] = useState(false);

  useRegisterBusyOperation(pinProcessing || biometricProcessing);

  useEffect(() => {
    if (videoRef.current && stream) {
      videoRef.current.srcObject = stream;
    }
  }, [stream]);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
      stopMediaStream(stream);
    };
  }, [stream]);

  const handleRequestCamera = async () => {
    setCameraError(null);
    setCameraPermission('requesting');
    const result = await requestFrontCameraStream();
    setCameraPermission(result.state);
    if (result.stream) {
      setStream(result.stream);
      toast.success('Front camera permission granted.');
    } else if (result.errorMessage) {
      setCameraError(result.errorMessage);
      toast.error(result.errorMessage);
    }
  };

  const handleFaceEnrollment = async () => {
    if (!videoRef.current) return;
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setBiometricProcessing(true);
    setBiometricStatusMsg(null);
    setLivePrompt('Starting multi-pose capture (look straight, slight left, slight right)...');
    try {
      const capture = await runMultiPoseEnrollmentCapture({
        videoEl: videoRef.current,
        signal: controller.signal,
        onPromptChange: setLivePrompt,
      });

      setLivePrompt('Encrypting descriptors & saving template on server...');
      const res = await enrollDirectorFaceDescriptors({
        descriptors: capture.descriptors,
        poses: capture.poses,
        avgQuality: capture.avgQuality,
        pinToken,
      });

      setBiometricStatusMsg(res.message);
      setLivePrompt(null);
      if (res.status === 'enrolled') {
        if (res.sessionInvalidated) {
          setPinVerified(false);
          setPinToken(null);
          setVaultSessionToken(null);
          setPin('');
          setConfirmPin('');
        }
        await refreshSecuritySettings();
        toast.success('Encrypted browser face descriptor template saved. Verify PIN and face to unlock.');
      } else {
        toast.error(res.message);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to complete face enrollment.';
      setLivePrompt(null);
      setBiometricStatusMsg(msg);
      toast.error(msg);
    } finally {
      setBiometricProcessing(false);
    }
  };

  const handleFaceVerification = async () => {
    if (!videoRef.current) return;
    if (!pinToken) {
      const msg = 'Verify your 4-digit Vault PIN first before starting face verification.';
      setBiometricStatusMsg(msg);
      toast.error(msg);
      return;
    }

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setBiometricProcessing(true);
    setBiometricStatusMsg(null);
    setLivePrompt('Fetching randomized MediaPipe challenges & calibrated threshold...');

    try {
      const challenge = await fetchBiometricChallenge(pinToken);
      const outcome = await runLiveChallengeVerification({
        videoEl: videoRef.current,
        challenges: challenge.challenges,
        enrolledDescriptors: challenge.enrolledDescriptors,
        distanceThreshold: challenge.distanceThreshold,
        signal: controller.signal,
        onPromptChange: setLivePrompt,
      });

      if (!outcome.ok) {
        setLivePrompt(null);
        setBiometricStatusMsg(outcome.message);
        toast.error(outcome.message);
        if (outcome.issue === 'mismatch') {
          // Record security mismatch telemetry server-side without trusting client result
          await verifyDirectorFaceDescriptors({
            pinToken,
            challengeToken: challenge.challengeToken,
            descriptors: outcome.descriptors,
            telemetry: outcome.telemetry,
          });
        }
        return;
      }

      setLivePrompt('Validating face descriptors & challenge telemetry on server...');
      const serverRes = await verifyDirectorFaceDescriptors({
        pinToken,
        challengeToken: challenge.challengeToken,
        descriptors: outcome.descriptors,
        telemetry: outcome.telemetry,
      });

      setLivePrompt(null);
      setBiometricStatusMsg(serverRes.message);
      if (serverRes.verified && serverRes.vaultSessionToken) {
        setVaultSessionToken(serverRes.vaultSessionToken);
        setFaceVerified(true);
        stopMediaStream(stream);
        setStream(null);
        toast.success('Private Vault unlocked (PIN + browser face convenience verification).');
      } else {
        toast.error(serverRes.message);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Face verification could not complete.';
      setLivePrompt(null);
      setBiometricStatusMsg(msg);
      toast.error(msg);
    } finally {
      setBiometricProcessing(false);
    }
  };

  const handleSetupPin = async (e: React.FormEvent) => {
    e.preventDefault();
    setPinStatusMsg(null);
    if (!isValidFourDigitPin(pin)) {
      setPinStatusMsg('PIN must be exactly 4 numeric digits.');
      return;
    }
    if (pin !== confirmPin) {
      setPinStatusMsg('PIN and confirmation PIN do not match.');
      return;
    }
    setPinProcessing(true);
    const res = await setupVaultPin(pin, confirmPin);
    setPinProcessing(false);
    setPinStatusMsg(res.message);
    if (res.ok) {
      if (res.pinToken) setPinToken(res.pinToken);
      setPinVerified(true);
      await refreshSecuritySettings();
      toast.success('Vault PIN configured securely.');
    } else {
      toast.error(res.message);
    }
  };

  const handleVerifyPin = async (e: React.FormEvent) => {
    e.preventDefault();
    setPinStatusMsg(null);
    if (!isValidFourDigitPin(pin)) {
      setPinStatusMsg('Enter a valid 4-digit numeric PIN.');
      return;
    }
    setPinProcessing(true);
    const res = await verifyVaultPin(pin);
    setPinProcessing(false);
    setPinStatusMsg(res.message);
    if (res.ok) {
      if (res.pinToken) setPinToken(res.pinToken);
      setPinVerified(true);
      toast.success('PIN verified. Complete live face verification next.');
    } else {
      toast.error(res.message);
    }
  };

  if (settingsLoading) {
    return (
      <div className="rounded-2xl border border-zinc-200 bg-white p-10 text-center text-xs text-zinc-500 dark:border-zinc-800 dark:bg-zinc-900">
        Loading Private Vault security policy...
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-4xl space-y-6 animate-fade-slide-up">
      {/* Header */}
      <div className="rounded-2xl border border-zinc-200 bg-white p-6 dark:border-zinc-800 dark:bg-zinc-900">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-950">
              <Lock className="h-5 w-5" />
            </div>
            <div>
              <h2 className="text-lg font-semibold tracking-tight text-zinc-900 dark:text-zinc-100">
                Private Vault Verification Gate
              </h2>
              <p className="text-xs text-zinc-500 dark:text-zinc-400">
                {isFirstTimeSetup
                  ? 'First-Time Setup: Create 4-Digit Vault PIN & Enroll Multi-Pose Face Descriptors'
                  : 'Returning Session: 1. Verify 4-Digit Vault PIN -> 2. Browser Face Match & Blink/Head-Turn Check'}
              </p>
            </div>
          </div>

          <span className="inline-flex items-center gap-1.5 rounded-full border border-zinc-200 bg-zinc-50 px-3 py-1 text-xs font-medium text-zinc-700 dark:border-zinc-800 dark:bg-zinc-950 dark:text-zinc-300">
            <ShieldCheck className="h-3.5 w-3.5" />
            Director Only
          </span>
        </div>

        {/* Honest Convenience Verification Limitation Disclosure */}
        <div className="mt-5 rounded-xl border border-amber-300/80 bg-amber-50 p-4 text-xs text-amber-950 dark:border-amber-800/70 dark:bg-amber-950/30 dark:text-amber-200">
          <div className="flex items-start gap-3">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
            <div className="space-y-1.5">
              <p className="font-semibold">
                Browser-Side Convenience Face Verification (Personal Vault Notice)
              </p>
              <p className="leading-relaxed opacity-90">
                Face descriptors (<code>face-api.js</code>) and blink/head-turn checks (
                <code>MediaPipe Face Landmarker</code>) run in your browser for personal convenience.
                These checks are <strong>not</strong> bank-grade biometrics and do{' '}
                <strong>not</strong> provide reliable anti-spoofing against photos, videos, or
                deepfakes. Real data protection relies on Firebase Director Auth, server-hashed PINs,
                HMAC vault tokens, and authenticated Cloudinary delivery.
              </p>
              {isFirstTimeSetup && (
                <div className="pt-1">
                  <button
                    type="button"
                    onClick={() => {
                      stopMediaStream(stream);
                      setPhase1WorkspaceMode(true);
                    }}
                    className="rounded-lg bg-zinc-900 px-3.5 py-2 text-xs font-medium text-white transition-colors hover:bg-zinc-800 dark:bg-zinc-100 dark:text-zinc-950 dark:hover:bg-zinc-200"
                  >
                    Manage Private Folder Names Only
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Verification Cards */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        {/* 4-Digit PIN Card (Mandatory First on Returning Sessions) */}
        <div className="rounded-2xl border border-zinc-200 bg-white p-6 dark:border-zinc-800 dark:bg-zinc-900">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2.5">
              <KeyRound className="h-4 w-4 text-zinc-600 dark:text-zinc-400" />
              <h3 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                {!securitySettings?.pinConfigured
                  ? '1. Create 4-Digit Vault PIN'
                  : '1. Verify 4-Digit Vault PIN'}
              </h3>
            </div>
            {pinVerified && (
              <span className="inline-flex items-center gap-1 text-xs font-medium text-emerald-600 dark:text-emerald-400">
                <CheckCircle2 className="h-3.5 w-3.5" /> Verified
              </span>
            )}
          </div>

          <p className="mt-2 text-xs leading-relaxed text-zinc-500 dark:text-zinc-400">
            {!securitySettings?.pinConfigured
              ? 'Choose a numeric 4-digit PIN. PINs are hashed and verified exclusively on the server using salted scrypt.'
              : 'Enter your 4-digit Private Vault PIN first before starting browser face verification.'}
          </p>

          <form
            onSubmit={!securitySettings?.pinConfigured ? handleSetupPin : handleVerifyPin}
            className="mt-5 space-y-4"
          >
            <div>
              <label
                htmlFor="vault-pin"
                className="block text-xs font-medium text-zinc-700 dark:text-zinc-300"
              >
                4-Digit PIN
              </label>
              <input
                id="vault-pin"
                type="password"
                inputMode="numeric"
                maxLength={4}
                pattern="\d{4}"
                value={pin}
                onChange={(e) => setPin(e.target.value.replace(/\D/g, '').slice(0, 4))}
                placeholder="••••"
                className="mt-1.5 w-full rounded-xl border border-zinc-300 bg-white px-4 py-2.5 text-center font-mono text-lg tracking-[0.6em] text-zinc-900 focus:border-zinc-900 focus:outline-none dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
              />
            </div>

            {!securitySettings?.pinConfigured && (
              <div>
                <label
                  htmlFor="vault-pin-confirm"
                  className="block text-xs font-medium text-zinc-700 dark:text-zinc-300"
                >
                  Confirm 4-Digit PIN
                </label>
                <input
                  id="vault-pin-confirm"
                  type="password"
                  inputMode="numeric"
                  maxLength={4}
                  pattern="\d{4}"
                  value={confirmPin}
                  onChange={(e) => setConfirmPin(e.target.value.replace(/\D/g, '').slice(0, 4))}
                  placeholder="••••"
                  className="mt-1.5 w-full rounded-xl border border-zinc-300 bg-white px-4 py-2.5 text-center font-mono text-lg tracking-[0.6em] text-zinc-900 focus:border-zinc-900 focus:outline-none dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
                />
              </div>
            )}

            <button
              type="submit"
              disabled={pinProcessing}
              className="w-full rounded-xl bg-zinc-900 px-4 py-2.5 text-xs font-medium text-white transition-colors hover:bg-zinc-800 disabled:opacity-50 dark:bg-zinc-100 dark:text-zinc-950 dark:hover:bg-zinc-200"
            >
              {pinProcessing
                ? 'Submitting...'
                : !securitySettings?.pinConfigured
                  ? 'Save Vault PIN'
                  : 'Verify Vault PIN'}
            </button>
          </form>

          {pinStatusMsg && (
            <div className="mt-4 rounded-xl border border-zinc-200 bg-zinc-50 p-3 text-xs text-zinc-700 dark:border-zinc-800 dark:bg-zinc-950 dark:text-zinc-300">
              {pinStatusMsg}
            </div>
          )}
        </div>

        {/* Camera & Browser Face Recognition Card */}
        <div className="rounded-2xl border border-zinc-200 bg-white p-6 dark:border-zinc-800 dark:bg-zinc-900">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2.5">
              <Camera className="h-4 w-4 text-zinc-600 dark:text-zinc-400" />
              <h3 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                {!securitySettings?.biometricEnrolled
                  ? '2. Front Camera & Face Enrollment'
                  : '2. Live Face Verification & Challenges'}
              </h3>
            </div>
            {(faceVerified || securitySettings?.biometricEnrolled) && (
              <span className="inline-flex items-center gap-1 text-xs font-medium text-emerald-600 dark:text-emerald-400">
                <CheckCircle2 className="h-3.5 w-3.5" />
                {faceVerified ? 'Verified' : 'Enrolled'}
              </span>
            )}
          </div>

          <p className="mt-2 text-xs leading-relaxed text-zinc-500 dark:text-zinc-400">
            {!securitySettings?.biometricEnrolled
              ? 'Captures 128-D numeric descriptors across straight, left, and right head poses. Raw camera photographs are never stored.'
              : 'Requires PIN verification first, then checks live face match plus randomized blink & head-turn prompts over one continuous stream.'}
          </p>

          <div className="mt-4 overflow-hidden rounded-xl border border-zinc-200 bg-zinc-950 dark:border-zinc-800">
            {stream ? (
              <div className="relative aspect-video">
                <video
                  ref={videoRef}
                  autoPlay
                  playsInline
                  muted
                  className="h-full w-full -scale-x-100 object-cover"
                />
                <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
                  <div className="h-44 w-36 rounded-full border-2 border-dashed border-white/60" />
                </div>
                {livePrompt && (
                  <div className="absolute inset-x-2 bottom-2 rounded-lg bg-black/75 px-3 py-2 text-center text-xs font-medium text-white backdrop-blur-sm">
                    {livePrompt}
                  </div>
                )}
              </div>
            ) : (
              <div className="flex aspect-video flex-col items-center justify-center px-6 text-center text-zinc-400">
                {cameraPermission === 'denied' || cameraPermission === 'unavailable' ? (
                  <CameraOff className="h-8 w-8 text-red-400" />
                ) : (
                  <ScanFace className="h-8 w-8 text-zinc-500" />
                )}
                <p className="mt-2 text-xs font-medium text-zinc-300">
                  {cameraPermission === 'denied'
                    ? 'Camera Permission Denied'
                    : cameraPermission === 'unavailable'
                      ? 'Camera Unavailable'
                      : 'Front Camera Inactive'}
                </p>
                {cameraError && (
                  <p className="mt-1 max-w-xs text-[11px] text-red-400">{cameraError}</p>
                )}
              </div>
            )}
          </div>

          <div className="mt-4 flex flex-wrap gap-2.5">
            {!stream ? (
              <button
                type="button"
                onClick={handleRequestCamera}
                disabled={cameraPermission === 'requesting'}
                className="inline-flex items-center gap-2 rounded-xl bg-zinc-900 px-4 py-2 text-xs font-medium text-white hover:bg-zinc-800 disabled:opacity-50 dark:bg-zinc-100 dark:text-zinc-950 dark:hover:bg-zinc-200"
              >
                <Camera className="h-3.5 w-3.5" />
                {cameraPermission === 'requesting'
                  ? 'Requesting Permission...'
                  : 'Grant Front Camera Access'}
              </button>
            ) : (
              <button
                type="button"
                onClick={
                  !securitySettings?.biometricEnrolled
                    ? handleFaceEnrollment
                    : handleFaceVerification
                }
                disabled={
                  biometricProcessing ||
                  (Boolean(securitySettings?.biometricEnrolled) && !pinVerified)
                }
                className="inline-flex items-center gap-2 rounded-xl bg-zinc-900 px-4 py-2 text-xs font-medium text-white hover:bg-zinc-800 disabled:opacity-50 dark:bg-zinc-100 dark:text-zinc-950 dark:hover:bg-zinc-200"
              >
                <ScanFace className="h-3.5 w-3.5" />
                {biometricProcessing
                  ? 'Running Face Recognition...'
                  : !securitySettings?.biometricEnrolled
                    ? 'Capture Multi-Pose Face Descriptors'
                    : !pinVerified
                      ? 'Verify PIN First'
                      : 'Start Face Verification'}
              </button>
            )}
          </div>

          {biometricStatusMsg && (
            <div className="mt-3 rounded-xl border border-zinc-200 bg-zinc-50 p-3 text-xs text-zinc-700 dark:border-zinc-800 dark:bg-zinc-950 dark:text-zinc-300">
              {biometricStatusMsg}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
