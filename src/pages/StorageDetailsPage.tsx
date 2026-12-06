import { useCallback, useEffect, useState } from 'react';
import { CloudOff, Globe, HardDrive, Lock, RefreshCw } from 'lucide-react';
import { toast } from 'sonner';
import { CardSkeleton } from '@/components/ui/Skeleton';
import { formatFirestoreDate, listCloudinaryAccounts } from '@/lib/firestore';
import { formatBytes, refreshCloudinaryUsageFromServer } from '@/services/cloudinary';
import type { CloudinaryAccountStatus } from '@/types';

const AUTO_REFRESH_INTERVAL_MS = 60_000;

export function StorageDetailsPage() {
  const [accounts, setAccounts] = useState<CloudinaryAccountStatus[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [autoRefresh, setAutoRefresh] = useState(true);
  const [serverError, setServerError] = useState<string | null>(null);

  const syncFromBackend = useCallback(async (silent = false) => {
    setRefreshing(true);
    setServerError(null);
    try {
      const updated = await refreshCloudinaryUsageFromServer();
      setAccounts(updated);
      if (!silent) {
        toast.success('Cloudinary Admin API usage refreshed.');
      }
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : 'Unable to fetch live Cloudinary Admin API usage.';
      setServerError(msg);
      if (!silent) {
        toast.info(msg);
      }
    } finally {
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    listCloudinaryAccounts()
      .then((cached) => {
        if (!cancelled) setAccounts(cached);
      })
      .catch(() => undefined)
      .finally(() => {
        if (!cancelled) setLoading(false);
        if (!cancelled) {
          syncFromBackend(true);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [syncFromBackend]);

  useEffect(() => {
    if (!autoRefresh) return;
    const timer = window.setInterval(() => {
      syncFromBackend(true);
    }, AUTO_REFRESH_INTERVAL_MS);
    return () => window.clearInterval(timer);
  }, [autoRefresh, syncFromBackend]);

  return (
    <div className="space-y-6 animate-fade-slide-up">
      <div className="flex flex-col justify-between gap-4 rounded-2xl border border-zinc-200 bg-white p-6 sm:flex-row sm:items-center dark:border-zinc-800 dark:bg-zinc-900">
        <div>
          <h2 className="text-lg font-semibold tracking-tight text-zinc-900 dark:text-zinc-100">
            Cloudinary Storage Architecture
          </h2>
          <p className="mt-1 text-xs leading-relaxed text-zinc-500 dark:text-zinc-400">
            Four isolated Cloudinary accounts separate Private and Public photos and videos. API
            Secrets remain strictly server-side and are queried via the Cloudinary Admin API.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <label className="inline-flex cursor-pointer items-center gap-2 rounded-xl border border-zinc-200 bg-zinc-50 px-3 py-2 text-xs text-zinc-700 dark:border-zinc-800 dark:bg-zinc-950 dark:text-zinc-300">
            <input
              type="checkbox"
              checked={autoRefresh}
              onChange={(e) => setAutoRefresh(e.target.checked)}
              className="h-3.5 w-3.5 rounded border-zinc-300"
            />
            Auto-refresh (60s)
          </label>
          <button
            type="button"
            onClick={() => syncFromBackend(false)}
            disabled={refreshing}
            className="inline-flex shrink-0 items-center gap-2 rounded-xl bg-zinc-900 px-4 py-2.5 text-xs font-medium text-white hover:bg-zinc-800 disabled:opacity-50 dark:bg-zinc-100 dark:text-zinc-950 dark:hover:bg-zinc-200"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`} />
            {refreshing ? 'Syncing...' : 'Refresh Usage'}
          </button>
        </div>
      </div>

      {serverError && (
        <div className="rounded-2xl border border-amber-300/70 bg-amber-50 p-4 text-xs text-amber-950 dark:border-amber-800/70 dark:bg-amber-950/30 dark:text-amber-200">
          {serverError}
        </div>
      )}

      {loading ? (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
          <CardSkeleton />
          <CardSkeleton />
          <CardSkeleton />
          <CardSkeleton />
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
          {accounts.map((acc) => {
            const usedPercent =
              acc.storageUsedBytes !== null &&
              acc.storageLimitBytes !== null &&
              acc.storageLimitBytes > 0
                ? Math.min(100, Math.round((acc.storageUsedBytes / acc.storageLimitBytes) * 100))
                : acc.monthlyCreditsUsed !== null &&
                    acc.monthlyCreditsLimit !== null &&
                    acc.monthlyCreditsLimit > 0
                  ? Math.min(
                      100,
                      Math.round((acc.monthlyCreditsUsed / acc.monthlyCreditsLimit) * 100)
                    )
                  : null;

            const availableBytes =
              acc.availableStorageBytes !== undefined && acc.availableStorageBytes !== null
                ? acc.availableStorageBytes
                : acc.storageUsedBytes !== null &&
                    acc.storageLimitBytes !== null &&
                    acc.storageLimitBytes > 0
                  ? Math.max(0, acc.storageLimitBytes - acc.storageUsedBytes)
                  : null;

            return (
              <div
                key={acc.key}
                className="rounded-2xl border border-zinc-200 bg-white p-6 dark:border-zinc-800 dark:bg-zinc-900"
              >
                <div className="flex items-start justify-between gap-4">
                  <div className="flex items-center gap-3">
                    <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-zinc-100 text-zinc-700 dark:bg-zinc-800 dark:text-zinc-200">
                      {acc.visibility === 'private' ? (
                        <Lock className="h-4 w-4" />
                      ) : (
                        <Globe className="h-4 w-4" />
                      )}
                    </div>
                    <div>
                      <h3 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                        {acc.label}
                      </h3>
                      <p className="text-xs text-zinc-500 dark:text-zinc-400">{acc.purpose}</p>
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5">
                    {acc.plan && (
                      <span className="rounded-full border border-zinc-200 bg-zinc-50 px-2.5 py-0.5 text-[11px] font-medium text-zinc-700 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-300">
                        {acc.plan}
                      </span>
                    )}
                    <span
                      className={`rounded-full px-2.5 py-0.5 text-[11px] font-medium ${
                        acc.configured
                          ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-300'
                          : 'bg-amber-100 text-amber-800 dark:bg-amber-950/50 dark:text-amber-300'
                      }`}
                    >
                      {acc.configured ? 'Connected' : 'Pending Secret'}
                    </span>
                  </div>
                </div>

                {(!acc.configured || acc.error) && (
                  <div className="mt-5 flex items-start gap-3 rounded-xl border border-dashed border-zinc-300 bg-zinc-50 p-4 dark:border-zinc-700 dark:bg-zinc-950">
                    <CloudOff className="mt-0.5 h-4 w-4 shrink-0 text-zinc-400" />
                    <div className="text-xs">
                      <p className="font-semibold text-zinc-800 dark:text-zinc-200">
                        {acc.error || 'Waiting for Cloudinary API Secret configuration'}
                      </p>
                      <p className="mt-1 text-zinc-500 dark:text-zinc-400">
                        No storage limits or usage values are fabricated. Add the server-side API
                        Secret for <span className="font-mono">{acc.cloudName}</span> to query live
                        Admin API telemetry.
                      </p>
                    </div>
                  </div>
                )}

                {/* Progress Bar */}
                <div className="mt-5">
                  <div className="mb-1.5 flex items-center justify-between text-xs">
                    <span className="text-zinc-500 dark:text-zinc-400">
                      {acc.storageLimitBytes !== null
                        ? 'Storage Utilization'
                        : 'Monthly Credit Utilization'}
                    </span>
                    <span className="font-mono text-zinc-800 dark:text-zinc-200">
                      {usedPercent !== null
                        ? `${usedPercent}%`
                        : acc.configured
                          ? 'Plan limit not reported'
                          : 'Pending'}
                    </span>
                  </div>
                  <div className="h-2 w-full overflow-hidden rounded-full bg-zinc-100 dark:bg-zinc-800">
                    <div
                      className="h-full bg-zinc-900 transition-all dark:bg-zinc-100"
                      style={{ width: `${usedPercent ?? 0}%` }}
                    />
                  </div>
                </div>

                <dl className="mt-5 grid grid-cols-2 gap-3 text-xs sm:grid-cols-3">
                  <div className="rounded-xl border border-zinc-100 bg-zinc-50 px-3 py-2.5 dark:border-zinc-800 dark:bg-zinc-950">
                    <dt className="text-[11px] text-zinc-500">Account Email</dt>
                    <dd className="mt-0.5 truncate font-medium text-zinc-900 dark:text-zinc-100">
                      {acc.accountEmail || '—'}
                    </dd>
                  </div>
                  <div className="rounded-xl border border-zinc-100 bg-zinc-50 px-3 py-2.5 dark:border-zinc-800 dark:bg-zinc-950">
                    <dt className="text-[11px] text-zinc-500">Cloud Name</dt>
                    <dd className="mt-0.5 truncate font-mono font-medium text-zinc-900 dark:text-zinc-100">
                      {acc.cloudName || '—'}
                    </dd>
                  </div>
                  <div className="rounded-xl border border-zinc-100 bg-zinc-50 px-3 py-2.5 dark:border-zinc-800 dark:bg-zinc-950">
                    <dt className="text-[11px] text-zinc-500">API Key</dt>
                    <dd className="mt-0.5 truncate font-mono font-medium text-zinc-900 dark:text-zinc-100">
                      {acc.apiKeyMasked || '—'}
                    </dd>
                  </div>
                  <div className="rounded-xl border border-zinc-100 bg-zinc-50 px-3 py-2.5 dark:border-zinc-800 dark:bg-zinc-950">
                    <dt className="text-[11px] text-zinc-500">Storage Used</dt>
                    <dd className="mt-0.5 font-medium text-zinc-900 dark:text-zinc-100">
                      {formatBytes(acc.storageUsedBytes)}
                    </dd>
                  </div>
                  <div className="rounded-xl border border-zinc-100 bg-zinc-50 px-3 py-2.5 dark:border-zinc-800 dark:bg-zinc-950">
                    <dt className="text-[11px] text-zinc-500">Storage Limit</dt>
                    <dd className="mt-0.5 font-medium text-zinc-900 dark:text-zinc-100">
                      {acc.storageLimitBytes !== null ? formatBytes(acc.storageLimitBytes) : '—'}
                    </dd>
                  </div>
                  <div className="rounded-xl border border-zinc-100 bg-zinc-50 px-3 py-2.5 dark:border-zinc-800 dark:bg-zinc-950">
                    <dt className="text-[11px] text-zinc-500">Available Storage</dt>
                    <dd className="mt-0.5 font-medium text-zinc-900 dark:text-zinc-100">
                      {availableBytes !== null ? formatBytes(availableBytes) : '—'}
                    </dd>
                  </div>
                  <div className="rounded-xl border border-zinc-100 bg-zinc-50 px-3 py-2.5 dark:border-zinc-800 dark:bg-zinc-950">
                    <dt className="text-[11px] text-zinc-500">Bandwidth Usage</dt>
                    <dd className="mt-0.5 font-medium text-zinc-900 dark:text-zinc-100">
                      {formatBytes(acc.bandwidthUsedBytes)}
                    </dd>
                  </div>
                  <div className="rounded-xl border border-zinc-100 bg-zinc-50 px-3 py-2.5 dark:border-zinc-800 dark:bg-zinc-950">
                    <dt className="text-[11px] text-zinc-500">Monthly Credits</dt>
                    <dd className="mt-0.5 font-medium text-zinc-900 dark:text-zinc-100">
                      {acc.monthlyCreditsUsed !== null
                        ? acc.monthlyCreditsLimit !== null
                          ? `${acc.monthlyCreditsUsed} / ${acc.monthlyCreditsLimit}`
                          : `${acc.monthlyCreditsUsed} used`
                        : '—'}
                    </dd>
                  </div>
                  <div className="rounded-xl border border-zinc-100 bg-zinc-50 px-3 py-2.5 dark:border-zinc-800 dark:bg-zinc-950">
                    <dt className="text-[11px] text-zinc-500">Last Updated</dt>
                    <dd className="mt-0.5 font-medium text-zinc-900 dark:text-zinc-100">
                      {formatFirestoreDate(acc.lastUpdated)}
                    </dd>
                  </div>
                </dl>
              </div>
            );
          })}
        </div>
      )}

      <div className="flex items-center gap-2.5 rounded-xl border border-zinc-200 bg-white px-4 py-3 text-xs text-zinc-500 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-400">
        <HardDrive className="h-4 w-4 shrink-0" />
        <span>
          Firebase Storage is unused; all media objects are segregated across the four Cloudinary
          accounts above.
        </span>
      </div>
    </div>
  );
}
