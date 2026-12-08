import { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  Ban,
  CheckCircle2,
  CloudOff,
  FileWarning,
  Film,
  History,
  Image as ImageIcon,
  RotateCcw,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { toast } from 'sonner';
import { Modal } from '@/components/ui/Modal';
import { useRegisterBusyOperation } from '@/contexts/PwaContext';
import {
  CLOUDINARY_ACCOUNTS,
  detectMediaType,
  fetchCloudinaryHealth,
  formatBytes,
  getApiUrl,
  resolveAccountKey,
  UploadCancelledError,
  uploadPrivatePhoto,
  uploadPrivateVideo,
  uploadPublicPhoto,
  uploadPublicVideo,
  validateFileForUpload,
  type CloudinaryHealthResponse,
  type UploadProgressInfo,
} from '@/services/cloudinary';
import type { MediaVisibility } from '@/types';

interface UploadModalProps {
  open: boolean;
  onClose: () => void;
  visibility: MediaVisibility;
  folderId: string | null;
  folderName?: string;
  vaultSessionToken?: string | null;
  folderToken?: string | null;
  existingFileNames?: string[];
  onUploaded?: () => void;
}

interface QueuedUploadItem {
  id: string;
  file: File;
  fingerprint: string;
  validationError: string | null;
  progress: UploadProgressInfo;
  controller?: AbortController;
}

interface UploadHistoryEntry {
  id: string;
  fileName: string;
  fileSize: number;
  accountLabel: string;
  status: 'completed' | 'error' | 'cancelled';
  message: string;
  timestamp: string;
}

function getFileFingerprint(file: File): string {
  return `${file.name}::${file.size}::${file.lastModified}`;
}

export function UploadModal({
  open,
  onClose,
  visibility,
  folderId,
  folderName,
  vaultSessionToken = null,
  folderToken = null,
  existingFileNames = [],
  onUploaded,
}: UploadModalProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [queue, setQueue] = useState<QueuedUploadItem[]>([]);
  const [history, setHistory] = useState<UploadHistoryEntry[]>([]);
  const [showHistory, setShowHistory] = useState(false);
  const [isDragging, setIsDragging] = useState(false);
  const [isProcessing, setIsProcessing] = useState(false);
  const [health, setHealth] = useState<CloudinaryHealthResponse | null>(null);

  useRegisterBusyOperation(isProcessing);

  const photoAccount = resolveAccountKey(visibility, 'image');
  const videoAccount = resolveAccountKey(visibility, 'video');

  const refreshHealth = () => {
    fetchCloudinaryHealth().then(setHealth);
  };

  useEffect(() => {
    if (!open) return;
    refreshHealth();
  }, [open]);

  const resolvedEndpointUrl =
    typeof window !== 'undefined'
      ? new URL(getApiUrl('/api/cloudinary/upload-signature'), window.location.origin).toString()
      : getApiUrl('/api/cloudinary/upload-signature');

  const photoReady = health ? health.accounts[photoAccount]?.configured : false;
  const videoReady = health ? health.accounts[videoAccount]?.configured : false;
  const secretsPresent = health
    ? Boolean(
        health.accounts[photoAccount]?.hasApiSecret &&
          health.accounts[videoAccount]?.hasApiSecret
      )
    : false;

  const existingNameSet = new Set(existingFileNames.map((n) => n.toLowerCase()));

  const addFilesToQueue = (incomingFiles: File[]) => {
    if (incomingFiles.length === 0) return;

    const currentFingerprints = new Set(queue.map((q) => q.fingerprint));
    const added: QueuedUploadItem[] = [];
    let skippedDuplicates = 0;

    for (const file of incomingFiles) {
      const fp = getFileFingerprint(file);
      if (currentFingerprints.has(fp)) {
        skippedDuplicates += 1;
        continue;
      }

      if (existingNameSet.has(file.name.toLowerCase())) {
        toast.warning(`"${file.name}" already exists in this location. Skipping duplicate.`);
        skippedDuplicates += 1;
        continue;
      }

      currentFingerprints.add(fp);
      const validation = validateFileForUpload(file);

      added.push({
        id: `${fp}-${Math.random().toString(36).slice(2, 8)}`,
        file,
        fingerprint: fp,
        validationError: validation.valid ? null : validation.reason,
        progress: {
          fileName: file.name,
          fileSize: file.size,
          fileType: file.type || 'unknown',
          loadedBytes: 0,
          totalBytes: file.size,
          percentage: 0,
          status: validation.valid ? 'queued' : 'error',
          message: validation.valid ? 'Ready to upload' : validation.reason,
        },
      });
    }

    if (skippedDuplicates > 0) {
      toast.info(`Skipped ${skippedDuplicates} duplicate file(s).`);
    }

    if (added.length > 0) {
      setQueue((prev) => [...prev, ...added]);
    }
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    addFilesToQueue(files);
    e.target.value = '';
  };

  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragging(false);
    if (isProcessing) return;
    const files = Array.from(e.dataTransfer.files || []);
    addFilesToQueue(files);
  };

  const updateQueueItem = (id: string, patch: Partial<QueuedUploadItem>) => {
    setQueue((prev) => prev.map((item) => (item.id === id ? { ...item, ...patch } : item)));
  };

  const appendHistory = (entry: Omit<UploadHistoryEntry, 'id' | 'timestamp'>) => {
    setHistory((prev) => [
      {
        ...entry,
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        timestamp: new Date().toLocaleTimeString(),
      },
      ...prev.slice(0, 29),
    ]);
  };

  const runSingleUpload = async (item: QueuedUploadItem): Promise<boolean> => {
    if (item.validationError) return false;

    const controller = new AbortController();
    updateQueueItem(item.id, { controller });

    const mediaType = detectMediaType(item.file);
    const targetAccount = CLOUDINARY_ACCOUNTS[resolveAccountKey(visibility, mediaType)];

    const onProgress = (info: UploadProgressInfo) => {
      updateQueueItem(item.id, { progress: info });
    };

    try {
      if (visibility === 'private') {
        if (mediaType === 'video') {
          await uploadPrivateVideo({
            file: item.file,
            folderId,
            visibility,
            vaultSessionToken,
            folderToken,
            signal: controller.signal,
            onProgress,
          });
        } else {
          await uploadPrivatePhoto({
            file: item.file,
            folderId,
            visibility,
            vaultSessionToken,
            folderToken,
            signal: controller.signal,
            onProgress,
          });
        }
      } else if (mediaType === 'video') {
        await uploadPublicVideo({
          file: item.file,
          folderId,
          visibility,
          signal: controller.signal,
          onProgress,
        });
      } else {
        await uploadPublicPhoto({
          file: item.file,
          folderId,
          visibility,
          signal: controller.signal,
          onProgress,
        });
      }

      appendHistory({
        fileName: item.file.name,
        fileSize: item.file.size,
        accountLabel: targetAccount.label,
        status: 'completed',
        message: 'Uploaded and registered in Firestore.',
      });
      toast.success(`Uploaded "${item.file.name}" to ${targetAccount.label}.`);
      return true;
    } catch (err) {
      if (err instanceof UploadCancelledError) {
        appendHistory({
          fileName: item.file.name,
          fileSize: item.file.size,
          accountLabel: targetAccount.label,
          status: 'cancelled',
          message: 'Upload cancelled.',
        });
        toast.info(`Cancelled "${item.file.name}".`);
        return false;
      }

      const msg = err instanceof Error ? err.message : 'Upload failed.';
      appendHistory({
        fileName: item.file.name,
        fileSize: item.file.size,
        accountLabel: targetAccount.label,
        status: 'error',
        message: msg,
      });
      toast.error(`"${item.file.name}": ${msg}`);
      return false;
    } finally {
      updateQueueItem(item.id, { controller: undefined });
    }
  };

  const handleStartUpload = async (targetIds?: string[]) => {
    if (visibility === 'private' && !folderId) {
      toast.error('Select a private folder before uploading.');
      return;
    }

    const candidates = queue.filter((item) => {
      if (item.validationError) return false;
      if (targetIds) return targetIds.includes(item.id);
      return (
        item.progress.status === 'queued' ||
        item.progress.status === 'error' ||
        item.progress.status === 'cancelled' ||
        item.progress.status === 'pending_config'
      );
    });

    if (candidates.length === 0) return;

    setIsProcessing(true);
    let anySuccess = false;

    for (const item of candidates) {
      const ok = await runSingleUpload(item);
      if (ok) anySuccess = true;
    }

    setIsProcessing(false);
    if (anySuccess) {
      onUploaded?.();
    }
  };

  const handleCancelItem = (item: QueuedUploadItem) => {
    if (item.controller) {
      item.controller.abort();
    }
  };

  const handleRemoveItem = (id: string) => {
    setQueue((prev) => prev.filter((item) => item.id !== id));
  };

  const retryableCount = queue.filter(
    (q) =>
      !q.validationError &&
      (q.progress.status === 'error' ||
        q.progress.status === 'cancelled' ||
        q.progress.status === 'pending_config')
  ).length;

  const readyCount = queue.filter(
    (q) => !q.validationError && q.progress.status === 'queued'
  ).length;

  return (
    <Modal
      open={open}
      onClose={() => {
        if (!isProcessing) onClose();
      }}
      title={visibility === 'private' ? 'Upload to Private Vault' : 'Upload to Public Gallery'}
      subtitle={
        folderName
          ? `Target folder: ${folderName}`
          : visibility === 'public'
            ? 'Direct upload to Public Gallery (optional folder)'
            : 'Folder selection required'
      }
      maxWidthClass="max-w-2xl"
    >
      <div className="space-y-4">
        {/* Live Server Configuration Status */}
        {(!photoReady || !videoReady) && (
          <div className="flex items-start gap-3 rounded-xl border border-amber-300/70 bg-amber-50 p-3.5 text-xs text-amber-950 dark:border-amber-800/70 dark:bg-amber-950/30 dark:text-amber-200">
            <CloudOff className="mt-0.5 h-4 w-4 shrink-0" />
            <div>
              <p className="font-semibold">
                {!health
                  ? 'Local backend API server unreachable'
                  : !secretsPresent
                    ? 'Cloudinary server API Secrets missing on backend'
                    : !health.firebaseAdminConfigured
                      ? 'Firebase Admin SDK credentials missing on server'
                      : !health.directorUidConfigured
                        ? 'Server DIRECTOR_UID not configured'
                        : visibility === 'private' && health.vaultSessionSecretConfigured === false
                          ? 'Private Vault VAULT_SESSION_SECRET missing on server'
                          : 'Cloudinary backend configuration incomplete'}
              </p>
              <p className="mt-1 leading-relaxed opacity-90">
                {!health
                  ? 'Start the full local app + API server with `npm run dev` (or `npx vercel dev`) so `/api/cloudinary/*` endpoints are served on localhost.'
                  : !health.firebaseAdminConfigured
                    ? visibility === 'public'
                      ? `Public Gallery upload signing and Firestore publicMedia registration require server-side Firebase Admin credentials (FIREBASE_SERVICE_ACCOUNT_JSON) on this backend (${resolvedEndpointUrl}).`
                      : `Cloudinary API Secrets are loaded for ${CLOUDINARY_ACCOUNTS[photoAccount].cloudName} and ${CLOUDINARY_ACCOUNTS[videoAccount].cloudName}, but FIREBASE_SERVICE_ACCOUNT_JSON (or FIREBASE_CLIENT_EMAIL + FIREBASE_PRIVATE_KEY) is missing on this backend (${resolvedEndpointUrl}).`
                    : visibility === 'private' && health.vaultSessionSecretConfigured === false
                      ? 'Private Vault uploads require VAULT_SESSION_SECRET (minimum 32 characters) configured on the backend server.'
                      : `${CLOUDINARY_ACCOUNTS[photoAccount].label} (${CLOUDINARY_ACCOUNTS[photoAccount].cloudName}) and ${CLOUDINARY_ACCOUNTS[videoAccount].label} (${CLOUDINARY_ACCOUNTS[videoAccount].cloudName}) require server-side API Secrets before signed uploads can complete.`}
              </p>
              <div className="mt-2 flex flex-wrap items-center gap-3 text-[11px] opacity-85">
                <span className="font-mono">Endpoint: {resolvedEndpointUrl}</span>
                <button
                  type="button"
                  onClick={refreshHealth}
                  className="font-medium underline hover:opacity-100"
                >
                  Re-check Backend
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Strict Routing Banner */}
        <div className="rounded-xl border border-zinc-200 bg-zinc-50 p-3 text-xs text-zinc-600 dark:border-zinc-800 dark:bg-zinc-950 dark:text-zinc-400">
          <div className="flex items-center justify-between gap-2">
            <span>Photo Destination</span>
            <span className="font-mono text-[11px] font-medium text-zinc-900 dark:text-zinc-200">
              {CLOUDINARY_ACCOUNTS[photoAccount].label} ·{' '}
              {CLOUDINARY_ACCOUNTS[photoAccount].cloudName} (
              {CLOUDINARY_ACCOUNTS[photoAccount].deliveryType})
            </span>
          </div>
          <div className="mt-1.5 flex items-center justify-between gap-2">
            <span>Video Destination</span>
            <span className="font-mono text-[11px] font-medium text-zinc-900 dark:text-zinc-200">
              {CLOUDINARY_ACCOUNTS[videoAccount].label} ·{' '}
              {CLOUDINARY_ACCOUNTS[videoAccount].cloudName} (
              {CLOUDINARY_ACCOUNTS[videoAccount].deliveryType})
            </span>
          </div>
        </div>

        {/* Toggle Queue / History */}
        <div className="flex items-center justify-between">
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => setShowHistory(false)}
              className={`rounded-lg px-3 py-1.5 text-xs font-medium transition-colors ${
                !showHistory
                  ? 'bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-950'
                  : 'text-zinc-500 hover:bg-zinc-100 dark:text-zinc-400 dark:hover:bg-zinc-800'
              }`}
            >
              Upload Queue ({queue.length})
            </button>
            <button
              type="button"
              onClick={() => setShowHistory(true)}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition-colors ${
                showHistory
                  ? 'bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-950'
                  : 'text-zinc-500 hover:bg-zinc-100 dark:text-zinc-400 dark:hover:bg-zinc-800'
              }`}
            >
              <History className="h-3.5 w-3.5" />
              History ({history.length})
            </button>
          </div>
          {queue.length > 0 && !isProcessing && !showHistory && (
            <button
              type="button"
              onClick={() => setQueue([])}
              className="text-xs text-zinc-500 hover:text-zinc-900 dark:hover:text-zinc-200"
            >
              Clear Queue
            </button>
          )}
        </div>

        {!showHistory ? (
          <>
            <input
              ref={inputRef}
              type="file"
              multiple
              accept="image/jpeg,image/png,image/webp,image/gif,image/avif,video/mp4,video/quicktime,video/webm,video/x-m4v"
              onChange={handleFileChange}
              className="hidden"
            />

            {/* Drag & Drop Zone */}
            <div
              onDragOver={(e) => {
                e.preventDefault();
                if (!isProcessing) setIsDragging(true);
              }}
              onDragLeave={(e) => {
                e.preventDefault();
                setIsDragging(false);
              }}
              onDrop={handleDrop}
              onClick={() => {
                if (!isProcessing) inputRef.current?.click();
              }}
              role="button"
              tabIndex={0}
              onKeyDown={(e) => {
                if ((e.key === 'Enter' || e.key === ' ') && !isProcessing) {
                  inputRef.current?.click();
                }
              }}
              className={`flex cursor-pointer flex-col items-center justify-center rounded-xl border-2 border-dashed px-4 py-7 text-center transition-colors ${
                isDragging
                  ? 'border-zinc-900 bg-zinc-100 dark:border-zinc-100 dark:bg-zinc-800/70'
                  : 'border-zinc-300 bg-white hover:border-zinc-400 hover:bg-zinc-50 dark:border-zinc-700 dark:bg-zinc-900 dark:hover:border-zinc-600 dark:hover:bg-zinc-800/50'
              }`}
            >
              <Upload className="h-6 w-6 text-zinc-500 dark:text-zinc-400" />
              <span className="mt-2.5 text-sm font-medium text-zinc-900 dark:text-zinc-100">
                Drop photos or videos here, or click to browse
              </span>
              <span className="mt-1 text-[11px] text-zinc-500 dark:text-zinc-400">
                Images: JPG, PNG, WebP, GIF, AVIF (max 25 MB) · Videos: MP4, MOV, WebM, M4V (max
                100 MB)
              </span>
            </div>

            {/* Staged & Active Queue */}
            {queue.length > 0 && (
              <div className="max-h-64 space-y-2.5 overflow-y-auto pr-1">
                {queue.map((item) => {
                  const mediaType = detectMediaType(item.file);
                  const isActive =
                    item.progress.status === 'signing' ||
                    item.progress.status === 'uploading' ||
                    item.progress.status === 'saving';
                  const canRetry =
                    !item.validationError &&
                    (item.progress.status === 'error' ||
                      item.progress.status === 'cancelled' ||
                      item.progress.status === 'pending_config');

                  return (
                    <div
                      key={item.id}
                      className="rounded-xl border border-zinc-200 p-3 dark:border-zinc-800"
                    >
                      <div className="flex items-start justify-between gap-2 text-xs">
                        <div className="flex min-w-0 items-center gap-2.5">
                          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-zinc-100 text-zinc-600 dark:bg-zinc-800 dark:text-zinc-300">
                            {item.validationError ? (
                              <FileWarning className="h-4 w-4 text-red-500" />
                            ) : mediaType === 'video' ? (
                              <Film className="h-4 w-4" />
                            ) : (
                              <ImageIcon className="h-4 w-4" />
                            )}
                          </div>
                          <div className="min-w-0">
                            <p className="truncate font-medium text-zinc-900 dark:text-zinc-100">
                              {item.file.name}
                            </p>
                            <p className="text-[11px] text-zinc-500">
                              {formatBytes(item.file.size)} ·{' '}
                              {item.file.type || mediaType.toUpperCase()}
                            </p>
                          </div>
                        </div>

                        <div className="flex shrink-0 items-center gap-1.5">
                          {item.progress.status === 'completed' ? (
                            <span className="inline-flex items-center gap-1 text-emerald-600 dark:text-emerald-400">
                              <CheckCircle2 className="h-3.5 w-3.5" /> Done
                            </span>
                          ) : item.progress.status === 'cancelled' ? (
                            <span className="inline-flex items-center gap-1 text-zinc-500">
                              <Ban className="h-3.5 w-3.5" /> Cancelled
                            </span>
                          ) : item.validationError ||
                            item.progress.status === 'error' ||
                            item.progress.status === 'pending_config' ? (
                            <span className="inline-flex items-center gap-1 text-amber-600 dark:text-amber-400">
                              <AlertCircle className="h-3.5 w-3.5" />
                              {item.progress.status === 'pending_config'
                                ? 'Pending Config'
                                : item.validationError
                                  ? 'Invalid'
                                  : 'Failed'}
                            </span>
                          ) : (
                            <span className="font-mono text-zinc-600 dark:text-zinc-300">
                              {item.progress.percentage}%
                            </span>
                          )}

                          {isActive && item.controller && (
                            <button
                              type="button"
                              onClick={() => handleCancelItem(item)}
                              className="rounded-lg p-1 text-zinc-400 hover:bg-zinc-100 hover:text-red-600 dark:hover:bg-zinc-800"
                              title="Cancel upload"
                            >
                              <X className="h-3.5 w-3.5" />
                            </button>
                          )}

                          {canRetry && !isProcessing && (
                            <button
                              type="button"
                              onClick={() => handleStartUpload([item.id])}
                              className="rounded-lg p-1 text-zinc-400 hover:bg-zinc-100 hover:text-zinc-900 dark:hover:bg-zinc-800 dark:hover:text-zinc-100"
                              title="Retry upload"
                            >
                              <RotateCcw className="h-3.5 w-3.5" />
                            </button>
                          )}

                          {!isActive && (
                            <button
                              type="button"
                              onClick={() => handleRemoveItem(item.id)}
                              className="rounded-lg p-1 text-zinc-400 hover:bg-zinc-100 hover:text-red-600 dark:hover:bg-zinc-800"
                              title="Remove from queue"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          )}
                        </div>
                      </div>

                      <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-zinc-200 dark:bg-zinc-800">
                        <div
                          className={`h-full transition-all ${
                            item.validationError || item.progress.status === 'error'
                              ? 'bg-red-500'
                              : item.progress.status === 'completed'
                                ? 'bg-emerald-500'
                                : 'bg-zinc-900 dark:bg-zinc-100'
                          }`}
                          style={{ width: `${item.progress.percentage}%` }}
                        />
                      </div>

                      {item.progress.message && (
                        <p className="mt-1.5 text-[11px] text-zinc-500 dark:text-zinc-400">
                          {item.progress.message}
                        </p>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </>
        ) : (
          <div className="max-h-72 space-y-2 overflow-y-auto">
            {history.length === 0 ? (
              <p className="rounded-xl border border-dashed border-zinc-200 p-6 text-center text-xs text-zinc-500 dark:border-zinc-800">
                No upload attempts recorded in this session yet.
              </p>
            ) : (
              history.map((entry) => (
                <div
                  key={entry.id}
                  className="flex items-center justify-between gap-3 rounded-xl border border-zinc-200 px-3.5 py-2.5 text-xs dark:border-zinc-800"
                >
                  <div className="min-w-0">
                    <p className="truncate font-medium text-zinc-900 dark:text-zinc-100">
                      {entry.fileName}
                    </p>
                    <p className="text-[11px] text-zinc-500">
                      {entry.accountLabel} · {formatBytes(entry.fileSize)} · {entry.message}
                    </p>
                  </div>
                  <div className="shrink-0 text-right">
                    <span
                      className={`inline-block rounded-full px-2 py-0.5 text-[10px] font-medium ${
                        entry.status === 'completed'
                          ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-300'
                          : entry.status === 'cancelled'
                            ? 'bg-zinc-100 text-zinc-600 dark:bg-zinc-800 dark:text-zinc-400'
                            : 'bg-red-100 text-red-700 dark:bg-red-950/50 dark:text-red-300'
                      }`}
                    >
                      {entry.status}
                    </span>
                    <p className="mt-1 font-mono text-[10px] text-zinc-400">{entry.timestamp}</p>
                  </div>
                </div>
              ))
            )}
          </div>
        )}

        <div className="flex flex-wrap items-center justify-end gap-2 pt-2">
          {retryableCount > 0 && !isProcessing && (
            <button
              type="button"
              onClick={() => {
                const retryIds = queue
                  .filter(
                    (q) =>
                      !q.validationError &&
                      (q.progress.status === 'error' ||
                        q.progress.status === 'cancelled' ||
                        q.progress.status === 'pending_config')
                  )
                  .map((q) => q.id);
                handleStartUpload(retryIds);
              }}
              className="inline-flex items-center gap-1.5 rounded-xl border border-zinc-200 px-3.5 py-2 text-xs font-medium text-zinc-700 hover:bg-zinc-100 dark:border-zinc-700 dark:text-zinc-300 dark:hover:bg-zinc-800"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              Retry Failed ({retryableCount})
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            disabled={isProcessing}
            className="rounded-xl border border-zinc-200 px-4 py-2 text-xs font-medium text-zinc-700 transition-colors hover:bg-zinc-100 disabled:opacity-40 dark:border-zinc-700 dark:text-zinc-300 dark:hover:bg-zinc-800"
          >
            Close
          </button>
          <button
            type="button"
            onClick={() => handleStartUpload()}
            disabled={isProcessing || readyCount === 0}
            className="rounded-xl bg-zinc-900 px-4 py-2 text-xs font-medium text-white transition-colors hover:bg-zinc-800 disabled:cursor-not-allowed disabled:opacity-40 dark:bg-zinc-100 dark:text-zinc-900 dark:hover:bg-zinc-200"
          >
            {isProcessing
              ? 'Uploading...'
              : `Start Upload${readyCount > 0 ? ` (${readyCount})` : ''}`}
          </button>
        </div>
      </div>
    </Modal>
  );
}
