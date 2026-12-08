import { useEffect, useState } from 'react';
import {
  Camera,
  CameraOff,
  KeyRound,
  Lock,
  ScanFace,
  ShieldAlert,
  Trash2,
} from 'lucide-react';
import { toast } from 'sonner';
import { EmptyState } from '@/components/ui/EmptyState';
import { CardSkeleton } from '@/components/ui/Skeleton';
import {
  deleteSecurityEvent,
  formatFirestoreDate,
  listSecurityEvents,
  updateSecurityEventStatus,
} from '@/lib/firestore';
import { fetchSharedPrivateSecurityEvents } from '@/services/sharedPrivate';
import type {
  SecurityEvent,
  SecurityEventStatus,
  SecurityEventType,
  SharedPrivateSecurityEvent,
} from '@/types';

const TYPE_LABELS: Record<SecurityEventType, string> = {
  incorrect_pin: 'Incorrect Vault PIN',
  incorrect_folder_pin: 'Incorrect Folder PIN',
  folder_locked: 'Folder Locked (5 min)',
  face_verification_failed: 'Face Verification Failure',
  camera_permission_denied: 'Camera Permission Denied',
  camera_unavailable: 'Camera Unavailable',
  unauthorized_access_attempt: 'Unauthorized Access Attempt',
};

export function SecurityThreatsPage() {
  const [activeTab, setActiveTab] = useState<'private' | 'shared_private'>('private');
  const [events, setEvents] = useState<SecurityEvent[]>([]);
  const [sharedEvents, setSharedEvents] = useState<SharedPrivateSecurityEvent[]>([]);
  const [loading, setLoading] = useState(true);
  const [filterType, setFilterType] = useState<string>('all');

  const loadEvents = async () => {
    setLoading(true);
    try {
      const [privList, sharedList] = await Promise.all([
        listSecurityEvents(150),
        fetchSharedPrivateSecurityEvents().catch(() => []),
      ]);
      setEvents(privList);
      setSharedEvents(sharedList);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Unable to load security events.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadEvents();
  }, []);

  const handleStatusChange = async (eventId: string, status: SecurityEventStatus) => {
    try {
      await updateSecurityEventStatus(eventId, status);
      setEvents((prev) => prev.map((e) => (e.id === eventId ? { ...e, status } : e)));
      toast.success('Threat record status updated.');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to update event status.');
    }
  };

  const handleDelete = async (eventId: string) => {
    if (!window.confirm('Delete this threat record permanently from Firestore?')) return;
    try {
      await deleteSecurityEvent(eventId);
      setEvents((prev) => prev.filter((e) => e.id !== eventId));
      toast.success('Threat record deleted.');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to delete threat record.');
    }
  };

  const incorrectPinCount = events.filter(
    (e) => e.type === 'incorrect_pin' || e.type === 'incorrect_folder_pin'
  ).length;
  const lockedFolderCount = events.filter((e) => e.type === 'folder_locked').length;
  const faceFailureCount = events.filter((e) => e.type === 'face_verification_failed').length;
  const cameraDeniedCount = events.filter(
    (e) => e.type === 'camera_permission_denied' || e.type === 'camera_unavailable'
  ).length;

  const filtered =
    filterType === 'all' ? events : events.filter((e) => e.type === filterType);

  return (
    <div className="space-y-6 animate-fade-slide-up">
      {/* Camera & Privacy Policy Notice */}
      <div className="rounded-2xl border border-zinc-200 bg-white p-5 dark:border-zinc-800 dark:bg-zinc-900">
        <div className="flex items-start gap-3">
          <ShieldAlert className="mt-0.5 h-5 w-5 shrink-0 text-zinc-700 dark:text-zinc-300" />
          <div className="text-xs leading-relaxed text-zinc-600 dark:text-zinc-400">
            <p className="font-semibold text-zinc-900 dark:text-zinc-100">
              Director-Only Security Telemetry & Camera Ethics Policy
            </p>
            <p className="mt-1">
              Threat records and captured threat image references are readable exclusively by the
              authenticated Director and are never publicly accessible. Security-camera capture is
              triggered solely during repeated folder PIN failures when front-camera permission has
              been explicitly granted; if camera permission is denied, zero capture is attempted and
              only the permission event is logged.
            </p>
          </div>
        </div>
      </div>

      {/* Section Switcher */}
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          onClick={() => setActiveTab('private')}
          className={`rounded-xl px-4 py-2 text-xs font-medium transition-colors ${
            activeTab === 'private'
              ? 'bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-950'
              : 'border border-zinc-200 bg-white text-zinc-700 hover:bg-zinc-100 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-300'
          }`}
        >
          Private Vault Events ({events.length})
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('shared_private')}
          className={`rounded-xl px-4 py-2 text-xs font-medium transition-colors ${
            activeTab === 'shared_private'
              ? 'bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-950'
              : 'border border-zinc-200 bg-white text-zinc-700 hover:bg-zinc-100 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-300'
          }`}
        >
          Shared Private Audit ({sharedEvents.length})
        </button>
      </div>

      {activeTab === 'shared_private' ? (
        <div className="space-y-3">
          {loading ? (
            <div className="space-y-4">
              <CardSkeleton />
              <CardSkeleton />
            </div>
          ) : sharedEvents.length === 0 ? (
            <EmptyState
              icon={<KeyRound className="h-6 w-6" />}
              title="No Shared Private Audit Events Yet"
              description="Shared Private PIN checks, folder lockouts, folder actions, and media events will appear here."
            />
          ) : (
            sharedEvents.map((ev) => (
              <div
                key={ev.id}
                className="rounded-2xl border border-zinc-200 bg-white p-5 dark:border-zinc-800 dark:bg-zinc-900"
              >
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                    {ev.type.replace(/_/g, ' ')}
                  </span>
                  {ev.folderName && (
                    <span className="rounded-md bg-zinc-100 px-2 py-0.5 text-[11px] font-medium text-zinc-700 dark:bg-zinc-800 dark:text-zinc-300">
                      Folder: {ev.folderName}
                    </span>
                  )}
                </div>
                <p className="mt-1.5 text-xs text-zinc-600 dark:text-zinc-400">{ev.details}</p>
                <p className="mt-2 font-mono text-[11px] text-zinc-400">
                  {formatFirestoreDate(ev.timestamp)}
                </p>
              </div>
            ))
          )}
        </div>
      ) : (
        <>
      {/* Summary Counters */}
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <div className="rounded-2xl border border-zinc-200 bg-white p-5 dark:border-zinc-800 dark:bg-zinc-900">
          <div className="flex items-center justify-between text-zinc-500">
            <span className="text-xs font-medium">Incorrect PINs</span>
            <KeyRound className="h-4 w-4" />
          </div>
          <p className="mt-3 text-2xl font-semibold text-zinc-900 dark:text-zinc-100">
            {incorrectPinCount}
          </p>
        </div>

        <div className="rounded-2xl border border-zinc-200 bg-white p-5 dark:border-zinc-800 dark:bg-zinc-900">
          <div className="flex items-center justify-between text-zinc-500">
            <span className="text-xs font-medium">Locked Folders</span>
            <Lock className="h-4 w-4" />
          </div>
          <p className="mt-3 text-2xl font-semibold text-zinc-900 dark:text-zinc-100">
            {lockedFolderCount}
          </p>
        </div>

        <div className="rounded-2xl border border-zinc-200 bg-white p-5 dark:border-zinc-800 dark:bg-zinc-900">
          <div className="flex items-center justify-between text-zinc-500">
            <span className="text-xs font-medium">Face Failures</span>
            <ScanFace className="h-4 w-4" />
          </div>
          <p className="mt-3 text-2xl font-semibold text-zinc-900 dark:text-zinc-100">
            {faceFailureCount}
          </p>
        </div>

        <div className="rounded-2xl border border-zinc-200 bg-white p-5 dark:border-zinc-800 dark:bg-zinc-900">
          <div className="flex items-center justify-between text-zinc-500">
            <span className="text-xs font-medium">Camera Events</span>
            <CameraOff className="h-4 w-4" />
          </div>
          <p className="mt-3 text-2xl font-semibold text-zinc-900 dark:text-zinc-100">
            {cameraDeniedCount}
          </p>
        </div>
      </div>

      {/* Filter Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h3 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
          Security Event Log ({filtered.length})
        </h3>
        <select
          value={filterType}
          onChange={(e) => setFilterType(e.target.value)}
          aria-label="Filter security events by type"
          className="rounded-xl border border-zinc-200 bg-white px-3.5 py-2 text-xs text-zinc-800 focus:border-zinc-900 focus:outline-none dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-200"
        >
          <option value="all">All Event Types</option>
          {Object.entries(TYPE_LABELS).map(([key, label]) => (
            <option key={key} value={key}>
              {label}
            </option>
          ))}
        </select>
      </div>

      {/* Event List */}
      {loading ? (
        <div className="space-y-4">
          <CardSkeleton />
          <CardSkeleton />
        </div>
      ) : filtered.length === 0 ? (
        <EmptyState
          icon={<ShieldAlert className="h-6 w-6" />}
          title="No Security Events Recorded"
          description="Incorrect PIN attempts, folder lockouts, biometric mismatches, and camera permission denials will appear here."
        />
      ) : (
        <div className="space-y-3">
          {filtered.map((ev) => (
            <div
              key={ev.id}
              className="flex flex-col justify-between gap-4 rounded-2xl border border-zinc-200 bg-white p-5 sm:flex-row sm:items-center dark:border-zinc-800 dark:bg-zinc-900"
            >
              <div className="space-y-1.5">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                    {TYPE_LABELS[ev.type] || ev.type}
                  </span>
                  {ev.folderName && (
                    <span className="rounded-md bg-zinc-100 px-2 py-0.5 text-[11px] font-medium text-zinc-700 dark:bg-zinc-800 dark:text-zinc-300">
                      Folder: {ev.folderName}
                    </span>
                  )}
                  <span
                    className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${
                      ev.status === 'resolved'
                        ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-300'
                        : ev.status === 'reviewed'
                          ? 'bg-zinc-100 text-zinc-700 dark:bg-zinc-800 dark:text-zinc-300'
                          : 'bg-red-100 text-red-700 dark:bg-red-950/50 dark:text-red-300'
                    }`}
                  >
                    {ev.status}
                  </span>
                </div>
                <p className="text-xs text-zinc-600 dark:text-zinc-400">{ev.details}</p>
                <div className="flex flex-wrap items-center gap-3 text-[11px] text-zinc-400">
                  <span className="font-mono">{formatFirestoreDate(ev.timestamp)}</span>
                  <span className="inline-flex items-center gap-1">
                    <Camera className="h-3 w-3" />
                    {ev.cameraCaptured && ev.threatImageRef
                      ? `Threat photo archived (${ev.threatImageRef})`
                      : 'No threat photo captured'}
                  </span>
                </div>
              </div>

              <div className="flex shrink-0 items-center gap-2">
                <select
                  value={ev.status}
                  onChange={(e) =>
                    handleStatusChange(ev.id, e.target.value as SecurityEventStatus)
                  }
                  aria-label="Update threat event status"
                  className="rounded-xl border border-zinc-200 bg-zinc-50 px-3 py-1.5 text-xs text-zinc-800 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-200"
                >
                  <option value="open">Open</option>
                  <option value="reviewed">Reviewed</option>
                  <option value="resolved">Resolved</option>
                </select>
                <button
                  type="button"
                  onClick={() => handleDelete(ev.id)}
                  className="rounded-xl border border-zinc-200 p-2 text-zinc-500 transition-colors hover:border-red-300 hover:bg-red-50 hover:text-red-600 dark:border-zinc-800 dark:hover:bg-red-950/40 dark:hover:text-red-400"
                  aria-label="Delete threat record"
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
        </>
      )}
    </div>
  );
}
