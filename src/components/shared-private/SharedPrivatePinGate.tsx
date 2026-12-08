import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Clock, KeyRound, ShieldCheck, Users } from 'lucide-react';
import { toast } from 'sonner';
import { useAuth } from '@/contexts/AuthContext';
import { useRegisterBusyOperation } from '@/contexts/PwaContext';
import { useSharedPrivate } from '@/contexts/SharedPrivateContext';
import { verifySharedPrivateMasterPin } from '@/services/sharedPrivate';

export function SharedPrivatePinGate() {
  const { user, authorized } = useAuth();
  const { status, statusLoading, refreshStatus, grantMasterSession } = useSharedPrivate();

  const [pin, setPin] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [countdownSec, setCountdownSec] = useState(0);

  useRegisterBusyOperation(submitting);

  useEffect(() => {
    void refreshStatus();
  }, [refreshStatus]);

  useEffect(() => {
    const lockedUntilMs = status?.lockedUntilMs;
    if (!lockedUntilMs || lockedUntilMs <= Date.now()) {
      setCountdownSec(0);
      return;
    }
    const tick = () => {
      const rem = Math.max(0, Math.ceil((lockedUntilMs - Date.now()) / 1000));
      setCountdownSec(rem);
      if (rem === 0) {
        void refreshStatus();
      }
    };
    tick();
    const id = window.setInterval(tick, 1000);
    return () => window.clearInterval(id);
  }, [status?.lockedUntilMs, refreshStatus]);

  const formatCountdown = (seconds: number) => {
    const m = Math.floor(seconds / 60);
    const s = seconds % 60;
    return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    if (!/^\d{4}$/.test(pin)) {
      setErrorMsg('Enter the 4-digit numeric Shared Private PIN.');
      return;
    }

    setSubmitting(true);
    const res = await verifySharedPrivateMasterPin(pin);
    setSubmitting(false);

    if (res.ok && res.sessionToken && res.expiresAt) {
      setPin('');
      grantMasterSession(res.sessionToken, res.expiresAt);
      toast.success('Shared Private unlocked.');
      return;
    }

    setErrorMsg(res.message);
    if (res.status === 'locked') {
      await refreshStatus();
    }
    toast.error(res.message);
  };

  if (statusLoading && !status) {
    return (
      <div className="mx-auto max-w-md rounded-2xl border border-zinc-200 bg-white p-8 text-center text-xs text-zinc-500 dark:border-zinc-800 dark:bg-zinc-900">
        Checking Shared Private access status...
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-md py-4 animate-fade-slide-up">
      <div className="rounded-2xl border border-zinc-200 bg-white p-6 shadow-sm sm:p-8 dark:border-zinc-800 dark:bg-zinc-900">
        <div className="flex items-center justify-between">
          <span className="inline-flex items-center gap-1.5 rounded-full border border-zinc-200 bg-zinc-50 px-2.5 py-1 text-[11px] font-medium text-zinc-600 dark:border-zinc-800 dark:bg-zinc-950 dark:text-zinc-300">
            <Users className="h-3 w-3" />
            PIN-Only Access
          </span>
          <span className="inline-flex items-center gap-1 text-[11px] font-medium text-zinc-500 dark:text-zinc-400">
            <ShieldCheck className="h-3.5 w-3.5" />
            Shared Private
          </span>
        </div>

        <div className="mt-5 flex items-center gap-3">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-950">
            <KeyRound className="h-5 w-5" />
          </div>
          <div>
            <h2 className="text-lg font-semibold tracking-tight text-zinc-900 dark:text-zinc-100">
              Shared Private Access
            </h2>
            <p className="text-xs text-zinc-500 dark:text-zinc-400">
              Enter the 4-digit Shared Private access PIN provided by the Director.
            </p>
          </div>
        </div>

        {status && !status.pinConfigured ? (
          <div className="mt-6 space-y-4 rounded-xl border border-amber-300/70 bg-amber-50 p-4 text-xs text-amber-950 dark:border-amber-800/70 dark:bg-amber-950/30 dark:text-amber-200">
            <p className="font-medium">Shared Private PIN Not Configured</p>
            <p className="leading-relaxed opacity-90">
              The Director has not configured a Shared Private access PIN yet. No camera or
              biometric verification is required once configured.
            </p>
            {user && authorized && (
              <Link
                to="/settings"
                className="inline-flex items-center rounded-xl bg-zinc-900 px-3.5 py-2 text-xs font-medium text-white hover:bg-zinc-800 dark:bg-zinc-100 dark:text-zinc-950"
              >
                Configure PIN in Settings
              </Link>
            )}
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="mt-6 space-y-4">
            <div>
              <label
                htmlFor="shared-private-pin"
                className="block text-xs font-medium text-zinc-700 dark:text-zinc-300"
              >
                4-Digit Shared Private PIN
              </label>
              <input
                id="shared-private-pin"
                type="password"
                inputMode="numeric"
                autoComplete="one-time-code"
                maxLength={4}
                pattern="\d{4}"
                disabled={submitting || countdownSec > 0}
                value={pin}
                onChange={(e) => setPin(e.target.value.replace(/\D/g, '').slice(0, 4))}
                placeholder="••••"
                autoFocus
                className="mt-1.5 w-full rounded-xl border border-zinc-300 bg-white px-4 py-2.5 text-center font-mono text-lg tracking-[0.6em] text-zinc-900 focus:border-zinc-900 focus:outline-none disabled:opacity-50 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
              />
            </div>

            {countdownSec > 0 && (
              <div className="flex items-center gap-2 rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-700 dark:border-red-900/60 dark:bg-red-950/30 dark:text-red-300">
                <Clock className="h-4 w-4 shrink-0" />
                <span>
                  Temporarily locked after failed PIN attempts. Retry in{' '}
                  <strong>{formatCountdown(countdownSec)}</strong>.
                </span>
              </div>
            )}

            {errorMsg && countdownSec === 0 && (
              <div
                role="alert"
                className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-700 dark:border-red-900/60 dark:bg-red-950/30 dark:text-red-300"
              >
                {errorMsg}
              </div>
            )}

            <button
              type="submit"
              disabled={submitting || countdownSec > 0 || pin.length !== 4}
              className="w-full rounded-xl bg-zinc-900 px-4 py-2.5 text-xs font-medium text-white transition-colors hover:bg-zinc-800 disabled:opacity-50 dark:bg-zinc-100 dark:text-zinc-950 dark:hover:bg-zinc-200"
            >
              {submitting ? 'Verifying PIN...' : 'Enter Shared Private'}
            </button>
          </form>
        )}

        <p className="mt-5 text-center text-[11px] leading-relaxed text-zinc-500 dark:text-zinc-400">
          Sessions stay in memory only and expire automatically or on browser refresh.
        </p>
      </div>
    </div>
  );
}
