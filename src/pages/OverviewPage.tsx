import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowRight,
  CheckCircle2,
  CloudOff,
  Film,
  FolderClosed,
  Globe,
  HardDrive,
  Image as ImageIcon,
  KeyRound,
  Lock,
  ShieldAlert,
  UploadCloud,
} from 'lucide-react';
import { CardSkeleton } from '@/components/ui/Skeleton';
import { EmptyState } from '@/components/ui/EmptyState';
import { useAuth } from '@/contexts/AuthContext';
import { formatFirestoreDate, getOverviewData } from '@/lib/firestore';
import {
  fetchCloudinaryHealth,
  formatBytes,
  type CloudinaryHealthResponse,
} from '@/services/cloudinary';
import type {
  MediaItem,
  OverviewMetrics,
  PrivateFolder,
  PublicFolder,
  SecurityEvent,
} from '@/types';

export function OverviewPage() {
  const { user, loading: authLoading, authorized } = useAuth();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [metrics, setMetrics] = useState<OverviewMetrics | null>(null);
  const [recentPrivateFolders, setRecentPrivateFolders] = useState<PrivateFolder[]>([]);
  const [recentPublicFolders, setRecentPublicFolders] = useState<PublicFolder[]>([]);
  const [recentUploads, setRecentUploads] = useState<MediaItem[]>([]);
  const [recentSecurityEvents, setRecentSecurityEvents] = useState<SecurityEvent[]>([]);
  const [cloudinaryHealth, setCloudinaryHealth] = useState<CloudinaryHealthResponse | null>(null);

  useEffect(() => {
    if (authLoading || !user || !authorized) return;

    let cancelled = false;
    setLoading(true);
    Promise.all([getOverviewData(), fetchCloudinaryHealth().catch(() => null)])
      .then(([data, healthData]) => {
        if (cancelled) return;
        setMetrics(data.metrics);
        setRecentPrivateFolders(data.recentPrivateFolders);
        setRecentPublicFolders(data.recentPublicFolders);
        setRecentUploads(data.recentUploads);
        setRecentSecurityEvents(data.recentSecurityEvents);
        setCloudinaryHealth(healthData);
        setError(null);
      })
      .catch((err) => {
        if (cancelled) return;
        setError(
          err instanceof Error
            ? `Firestore error: ${err.message}`
            : 'Unable to load Firestore overview data. Check Firestore rules and Director UID.'
        );
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [authLoading, user, authorized]);

  if (loading) {
    return (
      <div className="space-y-6">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <CardSkeleton />
          <CardSkeleton />
          <CardSkeleton />
          <CardSkeleton />
        </div>
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          <CardSkeleton />
          <CardSkeleton />
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-8 animate-fade-slide-up">
      {/* Welcome Banner */}
      <section className="flex flex-col justify-between gap-4 rounded-2xl border border-zinc-200 bg-white p-6 sm:flex-row sm:items-center dark:border-zinc-800 dark:bg-zinc-900">
        <div>
          <p className="text-xs font-medium tracking-wider text-zinc-500 uppercase dark:text-zinc-400">
            Director Archive Overview
          </p>
          <h2 className="mt-1 text-xl font-semibold tracking-tight text-zinc-900 sm:text-2xl dark:text-zinc-100">
            Welcome, Director Deven Jha
          </h2>
          <p className="mt-1 text-xs leading-relaxed text-zinc-500 dark:text-zinc-400">
            Live telemetry from Cloud Firestore across Private Vault, Public Gallery, and Security
            Logs.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          <Link
            to="/private"
            className="inline-flex items-center gap-2 rounded-xl bg-zinc-900 px-4 py-2 text-xs font-medium text-white transition-colors hover:bg-zinc-800 dark:bg-zinc-100 dark:text-zinc-950 dark:hover:bg-zinc-200"
          >
            <Lock className="h-3.5 w-3.5" />
            Open Private Vault
          </Link>
          <Link
            to="/shared-private"
            className="inline-flex items-center gap-2 rounded-xl border border-zinc-200 bg-white px-4 py-2 text-xs font-medium text-zinc-700 transition-colors hover:bg-zinc-100 dark:border-zinc-800 dark:bg-zinc-950 dark:text-zinc-200 dark:hover:bg-zinc-800"
          >
            <KeyRound className="h-3.5 w-3.5" />
            Shared Private
          </Link>
          <Link
            to="/public"
            className="inline-flex items-center gap-2 rounded-xl border border-zinc-200 bg-white px-4 py-2 text-xs font-medium text-zinc-700 transition-colors hover:bg-zinc-100 dark:border-zinc-800 dark:bg-zinc-950 dark:text-zinc-200 dark:hover:bg-zinc-800"
          >
            <Globe className="h-3.5 w-3.5" />
            Public Gallery
          </Link>
        </div>
      </section>

      {error && (
        <div className="rounded-2xl border border-amber-300/70 bg-amber-50 p-4 text-xs text-amber-900 dark:border-amber-800/70 dark:bg-amber-950/30 dark:text-amber-200">
          {error}
        </div>
      )}

      {/* Primary Totals */}
      <section className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-2xl border border-zinc-200 bg-white p-5 dark:border-zinc-800 dark:bg-zinc-900">
          <div className="flex items-center justify-between text-zinc-500 dark:text-zinc-400">
            <span className="text-xs font-medium">Total Folders</span>
            <FolderClosed className="h-4 w-4" />
          </div>
          <p className="mt-3 text-3xl font-semibold tracking-tight text-zinc-900 dark:text-zinc-100">
            {metrics?.totalFolders ?? 0}
          </p>
          <p className="mt-2 text-xs text-zinc-500 dark:text-zinc-400">
            {metrics?.privateFoldersCount ?? 0} Private · {metrics?.publicFoldersCount ?? 0} Public
          </p>
        </div>

        <div className="rounded-2xl border border-zinc-200 bg-white p-5 dark:border-zinc-800 dark:bg-zinc-900">
          <div className="flex items-center justify-between text-zinc-500 dark:text-zinc-400">
            <span className="text-xs font-medium">Total Photos</span>
            <ImageIcon className="h-4 w-4" />
          </div>
          <p className="mt-3 text-3xl font-semibold tracking-tight text-zinc-900 dark:text-zinc-100">
            {metrics?.totalPhotos ?? 0}
          </p>
          <p className="mt-2 text-xs text-zinc-500 dark:text-zinc-400">
            {metrics?.privatePhotosCount ?? 0} Private · {metrics?.publicPhotosCount ?? 0} Public
          </p>
        </div>

        <div className="rounded-2xl border border-zinc-200 bg-white p-5 dark:border-zinc-800 dark:bg-zinc-900">
          <div className="flex items-center justify-between text-zinc-500 dark:text-zinc-400">
            <span className="text-xs font-medium">Total Videos</span>
            <Film className="h-4 w-4" />
          </div>
          <p className="mt-3 text-3xl font-semibold tracking-tight text-zinc-900 dark:text-zinc-100">
            {metrics?.totalVideos ?? 0}
          </p>
          <p className="mt-2 text-xs text-zinc-500 dark:text-zinc-400">
            {metrics?.privateVideosCount ?? 0} Private · {metrics?.publicVideosCount ?? 0} Public
          </p>
        </div>

        <div className="rounded-2xl border border-zinc-200 bg-white p-5 dark:border-zinc-800 dark:bg-zinc-900">
          <div className="flex items-center justify-between text-zinc-500 dark:text-zinc-400">
            <span className="text-xs font-medium">Security Activity</span>
            <ShieldAlert className="h-4 w-4" />
          </div>
          <p className="mt-3 text-3xl font-semibold tracking-tight text-zinc-900 dark:text-zinc-100">
            {metrics?.recentSecurityEventsCount ?? 0}
          </p>
          <p className="mt-2 text-xs text-zinc-500 dark:text-zinc-400">
            {metrics?.openThreatsCount ?? 0} open threat event(s)
          </p>
        </div>
      </section>

      {/* Private vs Public Summary & Storage Status */}
      <section className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        <div className="rounded-2xl border border-zinc-200 bg-white p-6 dark:border-zinc-800 dark:bg-zinc-900">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2.5">
              <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-zinc-100 text-zinc-800 dark:bg-zinc-800 dark:text-zinc-200">
                <Lock className="h-4 w-4" />
              </div>
              <h3 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                Private Media Summary
              </h3>
            </div>
            <Link
              to="/private"
              className="inline-flex items-center gap-1 text-xs font-medium text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100"
            >
              Manage <ArrowRight className="h-3 w-3" />
            </Link>
          </div>
          <dl className="mt-5 grid grid-cols-3 gap-3 text-center">
            <div className="rounded-xl border border-zinc-200 bg-zinc-50 p-3 dark:border-zinc-800 dark:bg-zinc-950">
              <dt className="text-[11px] text-zinc-500">Folders</dt>
              <dd className="mt-1 text-lg font-semibold">{metrics?.privateFoldersCount ?? 0}</dd>
            </div>
            <div className="rounded-xl border border-zinc-200 bg-zinc-50 p-3 dark:border-zinc-800 dark:bg-zinc-950">
              <dt className="text-[11px] text-zinc-500">Photos</dt>
              <dd className="mt-1 text-lg font-semibold">{metrics?.privatePhotosCount ?? 0}</dd>
            </div>
            <div className="rounded-xl border border-zinc-200 bg-zinc-50 p-3 dark:border-zinc-800 dark:bg-zinc-950">
              <dt className="text-[11px] text-zinc-500">Videos</dt>
              <dd className="mt-1 text-lg font-semibold">{metrics?.privateVideosCount ?? 0}</dd>
            </div>
          </dl>
        </div>

        <div className="rounded-2xl border border-zinc-200 bg-white p-6 dark:border-zinc-800 dark:bg-zinc-900">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2.5">
              <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-zinc-100 text-zinc-800 dark:bg-zinc-800 dark:text-zinc-200">
                <Globe className="h-4 w-4" />
              </div>
              <h3 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                Public Media Summary
              </h3>
            </div>
            <Link
              to="/public"
              className="inline-flex items-center gap-1 text-xs font-medium text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100"
            >
              Manage <ArrowRight className="h-3 w-3" />
            </Link>
          </div>
          <dl className="mt-5 grid grid-cols-3 gap-3 text-center">
            <div className="rounded-xl border border-zinc-200 bg-zinc-50 p-3 dark:border-zinc-800 dark:bg-zinc-950">
              <dt className="text-[11px] text-zinc-500">Folders</dt>
              <dd className="mt-1 text-lg font-semibold">{metrics?.publicFoldersCount ?? 0}</dd>
            </div>
            <div className="rounded-xl border border-zinc-200 bg-zinc-50 p-3 dark:border-zinc-800 dark:bg-zinc-950">
              <dt className="text-[11px] text-zinc-500">Photos</dt>
              <dd className="mt-1 text-lg font-semibold">{metrics?.publicPhotosCount ?? 0}</dd>
            </div>
            <div className="rounded-xl border border-zinc-200 bg-zinc-50 p-3 dark:border-zinc-800 dark:bg-zinc-950">
              <dt className="text-[11px] text-zinc-500">Videos</dt>
              <dd className="mt-1 text-lg font-semibold">{metrics?.publicVideosCount ?? 0}</dd>
            </div>
          </dl>
        </div>

        <div className="rounded-2xl border border-zinc-200 bg-white p-6 dark:border-zinc-800 dark:bg-zinc-900">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2.5">
              <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-zinc-100 text-zinc-800 dark:bg-zinc-800 dark:text-zinc-200">
                <HardDrive className="h-4 w-4" />
              </div>
              <h3 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                Storage Status
              </h3>
            </div>
            <Link
              to="/storage"
              className="inline-flex items-center gap-1 text-xs font-medium text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100"
            >
              Details <ArrowRight className="h-3 w-3" />
            </Link>
          </div>
          <div className="mt-5 flex items-start gap-3 rounded-xl border border-dashed border-zinc-300 bg-zinc-50 p-4 dark:border-zinc-700 dark:bg-zinc-950">
            {cloudinaryHealth?.allAccountsConfigured ? (
              <>
                <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-500" />
                <div>
                  <p className="text-xs font-semibold text-zinc-900 dark:text-zinc-100">
                    4 Cloudinary Accounts Active
                  </p>
                  <p className="mt-1 text-[11px] leading-relaxed text-zinc-500 dark:text-zinc-400">
                    Private Photos, Private Videos, Public Photos, and Public Videos are ready.
                    View live quotas on Storage Details.
                  </p>
                </div>
              </>
            ) : (
              <>
                <CloudOff className="mt-0.5 h-4 w-4 shrink-0 text-zinc-500" />
                <div>
                  <p className="text-xs font-semibold text-zinc-900 dark:text-zinc-100">
                    Cloudinary API Secrets pending
                  </p>
                  <p className="mt-1 text-[11px] leading-relaxed text-zinc-500 dark:text-zinc-400">
                    {cloudinaryHealth
                      ? `${Object.values(cloudinaryHealth.accounts).filter((a) => a.configured).length}/4 accounts configured on server.`
                      : 'Four dedicated Cloudinary accounts require server API Secrets and Firebase Admin credentials.'}
                  </p>
                </div>
              </>
            )}
          </div>
        </div>
      </section>

      {/* Recent Folders & Recent Uploads */}
      <section className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <div className="rounded-2xl border border-zinc-200 bg-white p-6 dark:border-zinc-800 dark:bg-zinc-900">
          <div className="mb-4 flex items-center justify-between">
            <h3 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
              Recent Folders
            </h3>
            <span className="text-[11px] text-zinc-500">Private & Public</span>
          </div>
          {recentPrivateFolders.length === 0 && recentPublicFolders.length === 0 ? (
            <EmptyState
              icon={<FolderClosed className="h-5 w-5" />}
              title="No Folders Created"
              description="Create folders inside the Private Vault or Public Gallery to organize your media archive."
            />
          ) : (
            <div className="space-y-2.5">
              {recentPrivateFolders.map((folder) => (
                <Link
                  key={`priv-${folder.id}`}
                  to={`/private/${folder.id}`}
                  className="flex items-center justify-between rounded-xl border border-zinc-200 px-3.5 py-2.5 transition-colors hover:bg-zinc-50 dark:border-zinc-800 dark:hover:bg-zinc-800/50"
                >
                  <div className="flex items-center gap-3">
                    <Lock className="h-4 w-4 text-zinc-500" />
                    <div>
                      <p className="text-xs font-medium text-zinc-900 dark:text-zinc-100">
                        {folder.name}
                      </p>
                      <p className="text-[11px] text-zinc-500">
                        Private · {formatFirestoreDate(folder.createdAt)}
                      </p>
                    </div>
                  </div>
                  <ArrowRight className="h-3.5 w-3.5 text-zinc-400" />
                </Link>
              ))}
              {recentPublicFolders.map((folder) => (
                <Link
                  key={`pub-${folder.id}`}
                  to={`/public/folder/${folder.id}`}
                  className="flex items-center justify-between rounded-xl border border-zinc-200 px-3.5 py-2.5 transition-colors hover:bg-zinc-50 dark:border-zinc-800 dark:hover:bg-zinc-800/50"
                >
                  <div className="flex items-center gap-3">
                    <Globe className="h-4 w-4 text-zinc-500" />
                    <div>
                      <p className="text-xs font-medium text-zinc-900 dark:text-zinc-100">
                        {folder.name}
                      </p>
                      <p className="text-[11px] text-zinc-500">
                        Public · {formatFirestoreDate(folder.createdAt)}
                      </p>
                    </div>
                  </div>
                  <ArrowRight className="h-3.5 w-3.5 text-zinc-400" />
                </Link>
              ))}
            </div>
          )}
        </div>

        <div className="rounded-2xl border border-zinc-200 bg-white p-6 dark:border-zinc-800 dark:bg-zinc-900">
          <div className="mb-4 flex items-center justify-between">
            <h3 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
              Recent Uploads
            </h3>
            <span className="text-[11px] text-zinc-500">Latest Metadata</span>
          </div>
          {recentUploads.length === 0 ? (
            <EmptyState
              icon={<UploadCloud className="h-5 w-5" />}
              title="No Media Uploaded Yet"
              description="Media metadata will appear here once Cloudinary accounts are connected and files are uploaded."
            />
          ) : (
            <div className="space-y-2.5">
              {recentUploads.map((item) => (
                <div
                  key={item.id}
                  className="flex items-center justify-between rounded-xl border border-zinc-200 px-3.5 py-2.5 dark:border-zinc-800"
                >
                  <div className="flex min-w-0 items-center gap-3">
                    {item.type === 'video' ? (
                      <Film className="h-4 w-4 shrink-0 text-zinc-500" />
                    ) : (
                      <ImageIcon className="h-4 w-4 shrink-0 text-zinc-500" />
                    )}
                    <div className="min-w-0">
                      <p className="truncate text-xs font-medium text-zinc-900 dark:text-zinc-100">
                        {item.originalName}
                      </p>
                      <p className="text-[11px] text-zinc-500">
                        {item.visibility.toUpperCase()} · {formatBytes(item.fileSize)}
                      </p>
                    </div>
                  </div>
                  <span className="shrink-0 text-[11px] text-zinc-400">
                    {formatFirestoreDate(item.createdAt)}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      </section>

      {/* Recent Security Events */}
      <section className="rounded-2xl border border-zinc-200 bg-white p-6 dark:border-zinc-800 dark:bg-zinc-900">
        <div className="mb-4 flex items-center justify-between">
          <h3 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
            Recent Security Activity
          </h3>
          <Link
            to="/security"
            className="inline-flex items-center gap-1 text-xs font-medium text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100"
          >
            View All <ArrowRight className="h-3 w-3" />
          </Link>
        </div>
        {recentSecurityEvents.length === 0 ? (
          <p className="text-xs text-zinc-500 dark:text-zinc-400">
            No security events or threat triggers recorded in Firestore.
          </p>
        ) : (
          <div className="divide-y divide-zinc-200 dark:divide-zinc-800">
            {recentSecurityEvents.map((ev) => (
              <div key={ev.id} className="flex items-center justify-between gap-4 py-3 text-xs">
                <div className="min-w-0">
                  <p className="font-medium text-zinc-900 dark:text-zinc-100">
                    {ev.type.replace(/_/g, ' ')}
                  </p>
                  <p className="truncate text-zinc-500 dark:text-zinc-400">{ev.details}</p>
                </div>
                <span className="shrink-0 font-mono text-[11px] text-zinc-400">
                  {formatFirestoreDate(ev.timestamp)}
                </span>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
