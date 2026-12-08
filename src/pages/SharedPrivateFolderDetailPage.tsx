import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import {
  Archive,
  ArrowLeft,
  CheckSquare,
  Clock,
  Download,
  Film,
  FolderLock,
  Image as ImageIcon,
  KeyRound,
  Lock,
  Search,
  Square,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { toast } from 'sonner';
import { SharedPrivatePinGate } from '@/components/shared-private/SharedPrivatePinGate';
import { EmptyState } from '@/components/ui/EmptyState';
import { Modal } from '@/components/ui/Modal';
import { MediaGridSkeleton } from '@/components/ui/Skeleton';
import { useRegisterBusyOperation } from '@/contexts/PwaContext';
import { useSharedPrivate } from '@/contexts/SharedPrivateContext';
import { formatFirestoreDate } from '@/lib/firestore';
import { formatBytes, validateFileForUpload } from '@/services/cloudinary';
import {
  accessSharedPrivateMedia,
  deleteSharedPrivateMedia,
  downloadSharedPrivateZip,
  listSharedPrivateMedia,
  removeSharedPrivateFolderPin,
  setSharedPrivateFolderPin,
  SharedPrivateApiError,
  uploadSharedPrivateMedia,
  verifySharedPrivateFolderPin,
} from '@/services/sharedPrivate';
import type { SharedPrivateFolder, SharedPrivateMediaItem } from '@/types';

export function SharedPrivateFolderDetailPage() {
  const { folderId } = useParams<{ folderId: string }>();
  const {
    unlocked,
    sessionToken,
    folderTokens,
    grantFolderToken,
    clearFolderToken,
    lockSharedPrivate,
    handleApiError,
  } = useSharedPrivate();

  const activeFolderToken = folderId ? folderTokens[folderId] ?? null : null;

  const [folder, setFolder] = useState<SharedPrivateFolder | null>(null);
  const [media, setMedia] = useState<SharedPrivateMediaItem[]>([]);
  const [cloudinaryConfigured, setCloudinaryConfigured] = useState(true);
  const [loading, setLoading] = useState(true);
  const [folderPinNeeded, setFolderPinNeeded] = useState(false);
  const [folderLockedUntilMs, setFolderLockedUntilMs] = useState<number | null>(null);
  const [accessError, setAccessError] = useState<string | null>(null);

  // Search & multi-select ZIP state
  const [searchQuery, setSearchQuery] = useState('');
  const [selectMode, setSelectMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [zipping, setZipping] = useState(false);
  const [zipProgress, setZipProgress] = useState<string | null>(null);

  // Folder PIN challenge state
  const [folderPinInput, setFolderPinInput] = useState('');
  const [folderPinError, setFolderPinError] = useState<string | null>(null);
  const [verifyingFolderPin, setVerifyingFolderPin] = useState(false);
  const [lockCountdown, setLockCountdown] = useState(0);

  // Manage Folder PIN modal state
  const [pinSettingsOpen, setPinSettingsOpen] = useState(false);
  const [pinCurrent, setPinCurrent] = useState('');
  const [pinNew, setPinNew] = useState('');
  const [pinConfirm, setPinConfirm] = useState('');
  const [savingPinSettings, setSavingPinSettings] = useState(false);

  // Upload modal state
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const uploadAbortRef = useRef<AbortController | null>(null);
  const [uploadOpen, setUploadOpen] = useState(false);
  const [uploadQueue, setUploadQueue] = useState<
    Array<{
      id: string;
      file: File;
      error: string | null;
      status: 'pending' | 'uploading' | 'done' | 'error';
      progress: number;
    }>
  >([]);
  const [uploading, setUploading] = useState(false);

  // Preview modal state
  const [previewItem, setPreviewItem] = useState<SharedPrivateMediaItem | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [downloadUrl, setDownloadUrl] = useState<string | null>(null);
  const [expiresAt, setExpiresAt] = useState<number | null>(null);
  const [loadingPreview, setLoadingPreview] = useState(false);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [deletingMedia, setDeletingMedia] = useState(false);

  useRegisterBusyOperation(uploading || zipping || verifyingFolderPin || savingPinSettings);

  const loadFolderMedia = useCallback(async () => {
    if (!folderId || !sessionToken) return;
    setLoading(true);
    setAccessError(null);
    setFolderPinNeeded(false);
    try {
      const res = await listSharedPrivateMedia({
        folderId,
        sessionToken,
        folderToken: activeFolderToken,
      });
      setFolder(res.folder);
      setMedia(res.items);
      setCloudinaryConfigured(res.cloudinaryConfigured);
      setFolderLockedUntilMs(res.folder.lockUntilMs);
      setSelectedIds((prev) => prev.filter((id) => res.items.some((m) => m.id === id)));
    } catch (err) {
      handleApiError(err);
      if (err instanceof SharedPrivateApiError) {
        if (
          err.code === 'FOLDER_PIN_REQUIRED' ||
          err.code === 'FOLDER_TOKEN_MISMATCH' ||
          err.code === 'FOLDER_TOKEN_REVOKED'
        ) {
          clearFolderToken(folderId);
          setFolderPinNeeded(true);
          setAccessError(err.message);
        } else if (err.code === 'FOLDER_LOCKED') {
          setFolderPinNeeded(true);
          setAccessError(err.message);
        } else {
          setAccessError(err.message);
        }
      } else {
        setAccessError(err instanceof Error ? err.message : 'Unable to load Shared Private media.');
      }
    } finally {
      setLoading(false);
    }
  }, [folderId, sessionToken, activeFolderToken, clearFolderToken, handleApiError]);

  useEffect(() => {
    if (unlocked && sessionToken) {
      void loadFolderMedia();
    }
  }, [unlocked, sessionToken, loadFolderMedia]);

  useEffect(() => {
    if (!folderLockedUntilMs || folderLockedUntilMs <= Date.now()) {
      setLockCountdown(0);
      return;
    }
    const tick = () => {
      const rem = Math.max(0, Math.ceil((folderLockedUntilMs - Date.now()) / 1000));
      setLockCountdown(rem);
      if (rem === 0) {
        setFolderLockedUntilMs(null);
      }
    };
    tick();
    const id = window.setInterval(tick, 1000);
    return () => window.clearInterval(id);
  }, [folderLockedUntilMs]);

  useEffect(() => {
    if (!previewItem || !sessionToken) {
      setPreviewUrl(null);
      setDownloadUrl(null);
      setExpiresAt(null);
      setPreviewError(null);
      return;
    }
    let cancelled = false;
    setLoadingPreview(true);
    setPreviewError(null);
    accessSharedPrivateMedia({
      mediaId: previewItem.id,
      sessionToken,
      folderToken: activeFolderToken,
    })
      .then((urls) => {
        if (!cancelled) {
          setPreviewUrl(urls.previewUrl);
          setDownloadUrl(urls.downloadUrl);
          setExpiresAt(urls.expiresAt);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          handleApiError(err);
          setPreviewError(
            err instanceof Error
              ? err.message
              : 'Shared Private Cloudinary credentials are not configured.'
          );
        }
      })
      .finally(() => {
        if (!cancelled) setLoadingPreview(false);
      });
    return () => {
      cancelled = true;
    };
  }, [previewItem, sessionToken, activeFolderToken, handleApiError]);

  if (!unlocked || !sessionToken) {
    return <SharedPrivatePinGate />;
  }

  const formatCountdown = (sec: number) => {
    const m = Math.floor(sec / 60);
    const s = sec % 60;
    return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  };

  const handleUnlockFolder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!folderId) return;
    setFolderPinError(null);
    setVerifyingFolderPin(true);
    const res = await verifySharedPrivateFolderPin({
      folderId,
      pin: folderPinInput,
      sessionToken,
    });
    setVerifyingFolderPin(false);

    if (res.ok && res.folderToken && res.expiresAt) {
      setFolderPinInput('');
      grantFolderToken(folderId, res.folderToken, res.expiresAt);
      setFolderPinNeeded(false);
      toast.success('Folder unlocked.');
      return;
    }

    setFolderPinError(res.message);
    if (res.status === 'locked' && res.lockedUntilMs) {
      setFolderLockedUntilMs(res.lockedUntilMs);
    }
  };

  const handleSaveFolderPin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!folderId || !folder) return;
    if (!/^\d{4}$/.test(pinNew) || pinNew !== pinConfirm) {
      toast.error('New folder PIN and confirmation must be matching 4-digit numbers.');
      return;
    }
    if (folder.hasPin && !/^\d{4}$/.test(pinCurrent)) {
      toast.error('Enter the current 4-digit folder PIN.');
      return;
    }
    setSavingPinSettings(true);
    try {
      const res = await setSharedPrivateFolderPin({
        folderId,
        pin: pinNew,
        ...(folder.hasPin ? { currentPin: pinCurrent } : {}),
        sessionToken,
        folderToken: activeFolderToken,
      });
      grantFolderToken(folderId, res.folderToken, res.expiresAt);
      toast.success(res.message);
      setPinCurrent('');
      setPinNew('');
      setPinConfirm('');
      setPinSettingsOpen(false);
      await loadFolderMedia();
    } catch (err) {
      handleApiError(err);
      toast.error(err instanceof Error ? err.message : 'Unable to update folder PIN.');
    } finally {
      setSavingPinSettings(false);
    }
  };

  const handleRemoveFolderPin = async () => {
    if (!folderId || !folder?.hasPin) return;
    if (!/^\d{4}$/.test(pinCurrent)) {
      toast.error('Enter the current 4-digit folder PIN to remove PIN protection.');
      return;
    }
    setSavingPinSettings(true);
    try {
      const res = await removeSharedPrivateFolderPin({
        folderId,
        currentPin: pinCurrent,
        sessionToken,
        folderToken: activeFolderToken,
      });
      clearFolderToken(folderId);
      toast.success(res.message);
      setPinCurrent('');
      setPinNew('');
      setPinConfirm('');
      setPinSettingsOpen(false);
      await loadFolderMedia();
    } catch (err) {
      handleApiError(err);
      toast.error(err instanceof Error ? err.message : 'Unable to remove folder PIN.');
    } finally {
      setSavingPinSettings(false);
    }
  };

  const handleFilesSelected = (files: FileList | null) => {
    if (!files || files.length === 0) return;
    const next = Array.from(files).map((file, idx) => {
      const validation = validateFileForUpload(file);
      return {
        id: `${Date.now()}-${idx}-${file.name}`,
        file,
        error: validation.valid ? null : validation.reason,
        status: 'pending' as const,
        progress: 0,
      };
    });
    setUploadQueue((prev) => [...prev, ...next]);
  };

  const handleStartUpload = async () => {
    if (!folderId || uploadQueue.length === 0) return;
    const controller = new AbortController();
    uploadAbortRef.current = controller;
    setUploading(true);
    let uploadedAny = false;

    for (const item of uploadQueue) {
      if (controller.signal.aborted) break;
      if (item.error || item.status === 'done') continue;

      setUploadQueue((prev) =>
        prev.map((q) => (q.id === item.id ? { ...q, status: 'uploading', progress: 0 } : q))
      );

      try {
        await uploadSharedPrivateMedia({
          file: item.file,
          folderId,
          sessionToken,
          folderToken: activeFolderToken,
          signal: controller.signal,
          onProgress: (percent) => {
            setUploadQueue((prev) =>
              prev.map((q) => (q.id === item.id ? { ...q, progress: percent } : q))
            );
          },
        });
        uploadedAny = true;
        setUploadQueue((prev) =>
          prev.map((q) => (q.id === item.id ? { ...q, status: 'done', progress: 100 } : q))
        );
      } catch (err) {
        handleApiError(err);
        const msg = err instanceof Error ? err.message : 'Upload failed.';
        setUploadQueue((prev) =>
          prev.map((q) => (q.id === item.id ? { ...q, status: 'error', error: msg } : q))
        );
      }
    }

    setUploading(false);
    if (uploadedAny) {
      toast.success('Shared Private upload complete.');
      await loadFolderMedia();
    }
  };

  const handleDownloadSingle = () => {
    if (!previewItem) return;
    const url = downloadUrl || previewUrl;
    if (!url) {
      toast.error('Signed media URL unavailable.');
      return;
    }
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = previewItem.originalName;
    anchor.target = '_blank';
    anchor.rel = 'noopener noreferrer';
    anchor.click();
  };

  const handleDeleteMediaItem = async () => {
    if (!previewItem) return;
    if (!window.confirm(`Delete "${previewItem.originalName}" permanently?`)) return;
    setDeletingMedia(true);
    try {
      await deleteSharedPrivateMedia({
        mediaId: previewItem.id,
        sessionToken,
        folderToken: activeFolderToken,
      });
      toast.success('Media deleted from Shared Private storage.');
      setPreviewItem(null);
      await loadFolderMedia();
    } catch (err) {
      handleApiError(err);
      toast.error(err instanceof Error ? err.message : 'Failed to delete media.');
    } finally {
      setDeletingMedia(false);
    }
  };

  const handleDownloadZip = async (itemsToZip: SharedPrivateMediaItem[], label: string) => {
    if (itemsToZip.length === 0) return;
    setZipping(true);
    setZipProgress(`0 / ${itemsToZip.length}`);
    try {
      await downloadSharedPrivateZip({
        items: itemsToZip,
        zipFileName: label,
        sessionToken,
        folderToken: activeFolderToken,
        onProgress: (done, total) => setZipProgress(`${done} / ${total}`),
      });
      toast.success(`Downloaded ZIP (${itemsToZip.length} file${itemsToZip.length === 1 ? '' : 's'}).`);
    } catch (err) {
      handleApiError(err);
      toast.error(err instanceof Error ? err.message : 'ZIP download failed.');
    } finally {
      setZipping(false);
      setZipProgress(null);
    }
  };

  const filteredMedia = media.filter((item) =>
    item.originalName.toLowerCase().includes(searchQuery.trim().toLowerCase())
  );

  const toggleSelectItem = (id: string) => {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };

  if (folderPinNeeded) {
    return (
      <div className="mx-auto max-w-md space-y-5 py-4 animate-fade-slide-up">
        <Link
          to="/shared-private"
          className="inline-flex items-center gap-1.5 text-xs font-medium text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          Back to Shared Private Folders
        </Link>

        <div className="rounded-2xl border border-zinc-200 bg-white p-6 shadow-sm sm:p-8 dark:border-zinc-800 dark:bg-zinc-900">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-950">
              <FolderLock className="h-5 w-5" />
            </div>
            <div>
              <h2 className="text-base font-semibold text-zinc-900 dark:text-zinc-100">
                Folder PIN Required
              </h2>
              <p className="text-xs text-zinc-500 dark:text-zinc-400">
                Enter this folder&apos;s individual 4-digit PIN to open it.
              </p>
            </div>
          </div>

          <form onSubmit={handleUnlockFolder} className="mt-5 space-y-4">
            <input
              type="password"
              inputMode="numeric"
              maxLength={4}
              pattern="\d{4}"
              disabled={verifyingFolderPin || lockCountdown > 0}
              value={folderPinInput}
              onChange={(e) => setFolderPinInput(e.target.value.replace(/\D/g, '').slice(0, 4))}
              placeholder="••••"
              autoFocus
              className="w-full rounded-xl border border-zinc-300 bg-white px-4 py-2.5 text-center font-mono text-lg tracking-[0.6em] text-zinc-900 focus:border-zinc-900 focus:outline-none disabled:opacity-50 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
            />

            {lockCountdown > 0 && (
              <div className="flex items-center gap-2 rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-700 dark:border-red-900/60 dark:bg-red-950/30 dark:text-red-300">
                <Clock className="h-4 w-4 shrink-0" />
                <span>Folder locked for {formatCountdown(lockCountdown)}.</span>
              </div>
            )}

            {(folderPinError || accessError) && lockCountdown === 0 && (
              <p className="text-xs text-red-600 dark:text-red-400">
                {folderPinError || accessError}
              </p>
            )}

            <button
              type="submit"
              disabled={verifyingFolderPin || lockCountdown > 0 || folderPinInput.length !== 4}
              className="w-full rounded-xl bg-zinc-900 px-4 py-2.5 text-xs font-medium text-white disabled:opacity-50 dark:bg-zinc-100 dark:text-zinc-950"
            >
              {verifyingFolderPin ? 'Verifying...' : 'Unlock Folder'}
            </button>
          </form>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6 animate-fade-slide-up">
      {/* Header */}
      <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
        <div>
          <Link
            to="/shared-private"
            className="inline-flex items-center gap-1.5 text-xs font-medium text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Back to Shared Private Folders
          </Link>
          <h2 className="mt-2 flex items-center gap-2 text-lg font-semibold text-zinc-900 dark:text-zinc-100">
            {folder?.hasPin ? (
              <FolderLock className="h-4 w-4 text-zinc-500" />
            ) : (
              <KeyRound className="h-4 w-4 text-zinc-500" />
            )}
            {folder?.name || 'Shared Private Folder'}
          </h2>
          {folder && (
            <p className="mt-0.5 text-xs text-zinc-500">
              {folder.hasPin ? 'Individual Folder PIN Protected' : 'Shared Private Master Access'} ·{' '}
              {media.length} file{media.length === 1 ? '' : 's'}
            </p>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-zinc-400" />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search files..."
              className="w-40 rounded-xl border border-zinc-200 bg-white py-2 pr-3 pl-8 text-xs text-zinc-900 focus:border-zinc-900 focus:outline-none sm:w-48 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-100"
            />
          </div>

          <button
            type="button"
            onClick={() => setPinSettingsOpen(true)}
            disabled={!folder}
            className="inline-flex items-center gap-1.5 rounded-xl border border-zinc-200 bg-white px-3 py-2 text-xs font-medium text-zinc-700 hover:bg-zinc-100 disabled:opacity-50 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-200 dark:hover:bg-zinc-800"
          >
            <KeyRound className="h-3.5 w-3.5" />
            Folder PIN
          </button>

          {media.length > 0 && (
            <>
              <button
                type="button"
                onClick={() => {
                  setSelectMode((prev) => !prev);
                  setSelectedIds([]);
                }}
                className="inline-flex items-center gap-1.5 rounded-xl border border-zinc-200 bg-white px-3 py-2 text-xs font-medium text-zinc-700 hover:bg-zinc-100 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-200 dark:hover:bg-zinc-800"
              >
                {selectMode ? (
                  <CheckSquare className="h-3.5 w-3.5" />
                ) : (
                  <Square className="h-3.5 w-3.5" />
                )}
                {selectMode ? 'Cancel Select' : 'Select'}
              </button>

              {selectMode && selectedIds.length > 0 ? (
                <button
                  type="button"
                  disabled={zipping}
                  onClick={() =>
                    void handleDownloadZip(
                      media.filter((m) => selectedIds.includes(m.id)),
                      `${folder?.name || 'shared-private'}-selected`
                    )
                  }
                  className="inline-flex items-center gap-1.5 rounded-xl border border-zinc-200 bg-white px-3 py-2 text-xs font-medium text-zinc-700 hover:bg-zinc-100 disabled:opacity-50 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-200"
                >
                  <Archive className="h-3.5 w-3.5" />
                  {zipping ? `Zipping ${zipProgress}` : `Download Selected (${selectedIds.length})`}
                </button>
              ) : (
                <button
                  type="button"
                  disabled={zipping}
                  onClick={() =>
                    void handleDownloadZip(media, folder?.name || 'shared-private-folder')
                  }
                  className="inline-flex items-center gap-1.5 rounded-xl border border-zinc-200 bg-white px-3 py-2 text-xs font-medium text-zinc-700 hover:bg-zinc-100 disabled:opacity-50 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-200"
                >
                  <Archive className="h-3.5 w-3.5" />
                  {zipping ? `Zipping ${zipProgress}` : 'Download ZIP'}
                </button>
              )}
            </>
          )}

          <button
            type="button"
            onClick={() => setUploadOpen(true)}
            disabled={!folder}
            className="inline-flex items-center gap-2 rounded-xl bg-zinc-900 px-3.5 py-2 text-xs font-medium text-white hover:bg-zinc-800 disabled:opacity-50 dark:bg-zinc-100 dark:text-zinc-950"
          >
            <Upload className="h-3.5 w-3.5" />
            Upload Media
          </button>

          <button
            type="button"
            onClick={lockSharedPrivate}
            className="inline-flex items-center gap-1.5 rounded-xl border border-zinc-200 bg-white px-3 py-2 text-xs font-medium text-zinc-700 hover:bg-zinc-100 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-200 dark:hover:bg-zinc-800"
          >
            <Lock className="h-3.5 w-3.5" />
            Lock
          </button>
        </div>
      </div>

      {!cloudinaryConfigured && (
        <div className="rounded-xl border border-amber-300/70 bg-amber-50 p-4 text-xs text-amber-950 dark:border-amber-800/70 dark:bg-amber-950/30 dark:text-amber-200">
          Dedicated Shared Private Cloudinary credentials are not yet configured on the server (
          <code>SHARED_PRIVATE_CLOUD_NAME</code> / <code>SHARED_PRIVATE_API_KEY</code> /{' '}
          <code>SHARED_PRIVATE_API_SECRET</code>, or <code>SHARED_PRIVATE_PHOTOS_*</code> &amp;{' '}
          <code>SHARED_PRIVATE_VIDEOS_*</code>). Uploads and signed delivery remain blocked until
          configured.
        </div>
      )}

      {/* Media Grid */}
      {loading ? (
        <MediaGridSkeleton count={6} />
      ) : accessError ? (
        <EmptyState
          icon={<Lock className="h-6 w-6" />}
          title="Unable to Open Folder"
          description={accessError}
        />
      ) : filteredMedia.length === 0 ? (
        <EmptyState
          icon={<ImageIcon className="h-6 w-6" />}
          title={searchQuery ? 'No Matching Files' : 'No Shared Private Media Yet'}
          description={
            searchQuery
              ? 'Try clearing or changing your search filter.'
              : 'Upload photos or videos using authenticated Shared Private Cloudinary storage.'
          }
          action={
            !searchQuery ? (
              <button
                type="button"
                onClick={() => setUploadOpen(true)}
                className="rounded-xl bg-zinc-900 px-4 py-2 text-xs font-medium text-white dark:bg-zinc-100 dark:text-zinc-950"
              >
                Upload Photos or Videos
              </button>
            ) : undefined
          }
        />
      ) : (
        <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4">
          {filteredMedia.map((item) => {
            const isSelected = selectedIds.includes(item.id);
            return (
              <div
                key={item.id}
                className={`group relative overflow-hidden rounded-xl border bg-white text-left transition-all dark:bg-zinc-900 ${
                  isSelected
                    ? 'border-zinc-900 ring-2 ring-zinc-900/20 dark:border-zinc-100 dark:ring-zinc-100/20'
                    : 'border-zinc-200 hover:border-zinc-400 dark:border-zinc-800 dark:hover:border-zinc-600'
                }`}
              >
                {selectMode && (
                  <button
                    type="button"
                    onClick={() => toggleSelectItem(item.id)}
                    aria-label={`Select ${item.originalName}`}
                    className="absolute top-2.5 right-2.5 z-10 rounded-lg bg-black/70 p-1.5 text-white backdrop-blur-xs"
                  >
                    {isSelected ? (
                      <CheckSquare className="h-4 w-4" />
                    ) : (
                      <Square className="h-4 w-4" />
                    )}
                  </button>
                )}

                <button
                  type="button"
                  onClick={() =>
                    selectMode ? toggleSelectItem(item.id) : setPreviewItem(item)
                  }
                  className="block w-full text-left"
                >
                  <div className="flex aspect-square items-center justify-center overflow-hidden bg-zinc-100 text-zinc-400 dark:bg-zinc-950">
                    {item.type === 'image' && item.thumbnailUrl ? (
                      <img
                        src={item.thumbnailUrl}
                        alt={item.originalName}
                        loading="lazy"
                        className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.03]"
                      />
                    ) : item.type === 'video' ? (
                      <div className="flex flex-col items-center gap-1.5">
                        <Film className="h-8 w-8" />
                        <span className="text-[10px] font-medium uppercase">Video</span>
                      </div>
                    ) : (
                      <ImageIcon className="h-8 w-8" />
                    )}
                  </div>
                  <div className="p-3">
                    <p className="truncate text-xs font-medium text-zinc-900 dark:text-zinc-100">
                      {item.originalName}
                    </p>
                    <p className="mt-0.5 truncate text-[11px] text-zinc-500">
                      {item.format ? `${item.format.toUpperCase()} · ` : ''}
                      {formatBytes(item.fileSize)}
                    </p>
                  </div>
                </button>
              </div>
            );
          })}
        </div>
      )}

      {/* Manage Folder PIN Modal */}
      <Modal
        open={pinSettingsOpen}
        onClose={() => setPinSettingsOpen(false)}
        title={folder?.hasPin ? 'Manage Folder PIN' : 'Enable Folder PIN'}
      >
        <form onSubmit={handleSaveFolderPin} className="space-y-4">
          <p className="text-xs leading-relaxed text-zinc-500 dark:text-zinc-400">
            Folder PINs are independent from the Shared Private master PIN and apply only to this
            folder.
          </p>

          {folder?.hasPin && (
            <div>
              <label className="block text-xs font-medium text-zinc-700 dark:text-zinc-300">
                Current 4-Digit Folder PIN
              </label>
              <input
                type="password"
                inputMode="numeric"
                maxLength={4}
                value={pinCurrent}
                onChange={(e) => setPinCurrent(e.target.value.replace(/\D/g, '').slice(0, 4))}
                placeholder="••••"
                className="mt-1.5 w-full rounded-xl border border-zinc-300 bg-white px-3.5 py-2 text-center font-mono text-base tracking-[0.5em] text-zinc-900 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
              />
            </div>
          )}

          <div>
            <label className="block text-xs font-medium text-zinc-700 dark:text-zinc-300">
              {folder?.hasPin ? 'New 4-Digit Folder PIN' : '4-Digit Folder PIN'}
            </label>
            <input
              type="password"
              inputMode="numeric"
              maxLength={4}
              value={pinNew}
              onChange={(e) => setPinNew(e.target.value.replace(/\D/g, '').slice(0, 4))}
              placeholder="••••"
              className="mt-1.5 w-full rounded-xl border border-zinc-300 bg-white px-3.5 py-2 text-center font-mono text-base tracking-[0.5em] text-zinc-900 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-zinc-700 dark:text-zinc-300">
              Confirm 4-Digit Folder PIN
            </label>
            <input
              type="password"
              inputMode="numeric"
              maxLength={4}
              value={pinConfirm}
              onChange={(e) => setPinConfirm(e.target.value.replace(/\D/g, '').slice(0, 4))}
              placeholder="••••"
              className="mt-1.5 w-full rounded-xl border border-zinc-300 bg-white px-3.5 py-2 text-center font-mono text-base tracking-[0.5em] text-zinc-900 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
            />
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
            {folder?.hasPin ? (
              <button
                type="button"
                disabled={savingPinSettings}
                onClick={() => void handleRemoveFolderPin()}
                className="rounded-xl border border-red-300 bg-red-50 px-3.5 py-2 text-xs font-medium text-red-700 hover:bg-red-100 disabled:opacity-50 dark:border-red-900/60 dark:bg-red-950/30 dark:text-red-300"
              >
                Remove PIN
              </button>
            ) : (
              <span />
            )}

            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setPinSettingsOpen(false)}
                className="rounded-xl border border-zinc-200 px-4 py-2 text-xs font-medium text-zinc-700 dark:border-zinc-800 dark:text-zinc-300"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={savingPinSettings}
                className="rounded-xl bg-zinc-900 px-4 py-2 text-xs font-medium text-white disabled:opacity-50 dark:bg-zinc-100 dark:text-zinc-950"
              >
                {savingPinSettings ? 'Saving...' : folder?.hasPin ? 'Update PIN' : 'Enable PIN'}
              </button>
            </div>
          </div>
        </form>
      </Modal>

      {/* Shared Private Upload Modal */}
      <Modal
        open={uploadOpen}
        onClose={() => {
          if (uploading) {
            uploadAbortRef.current?.abort();
          }
          setUploadOpen(false);
          setUploadQueue([]);
        }}
        title={`Upload to "${folder?.name || 'Shared Private'}"`}
      >
        <div className="space-y-4">
          <input
            ref={fileInputRef}
            type="file"
            multiple
            accept="image/jpeg,image/png,image/webp,image/gif,image/avif,video/mp4,video/quicktime,video/webm,video/x-m4v"
            className="hidden"
            onChange={(e) => handleFilesSelected(e.target.files)}
          />

          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            disabled={uploading}
            className="flex w-full flex-col items-center justify-center rounded-2xl border-2 border-dashed border-zinc-300 bg-zinc-50 px-6 py-8 text-center transition-colors hover:border-zinc-500 disabled:opacity-50 dark:border-zinc-700 dark:bg-zinc-950"
          >
            <Upload className="h-6 w-6 text-zinc-500" />
            <p className="mt-2 text-xs font-medium text-zinc-900 dark:text-zinc-100">
              Select Photos or Videos
            </p>
            <p className="mt-1 text-[11px] text-zinc-500 dark:text-zinc-400">
              Authenticated Shared Private upload (JPG/PNG/WebP/GIF/AVIF ≤25 MB, MP4/MOV/WebM/M4V ≤100 MB)
            </p>
          </button>

          {uploadQueue.length > 0 && (
            <div className="max-h-60 space-y-2 overflow-y-auto">
              {uploadQueue.map((q) => (
                <div
                  key={q.id}
                  className="rounded-xl border border-zinc-200 bg-white px-3 py-2 text-xs dark:border-zinc-800 dark:bg-zinc-950"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate font-medium text-zinc-900 dark:text-zinc-100">
                      {q.file.name}
                    </span>
                    <span className="shrink-0 text-[11px] text-zinc-500">
                      {q.status === 'done'
                        ? 'Uploaded'
                        : q.status === 'uploading'
                          ? `${q.progress}%`
                          : q.error
                            ? 'Error'
                            : formatBytes(q.file.size)}
                    </span>
                  </div>
                  {q.error && <p className="mt-1 text-[11px] text-red-500">{q.error}</p>}
                  {q.status === 'uploading' && (
                    <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-zinc-200 dark:bg-zinc-800">
                      <div
                        className="h-full bg-zinc-900 transition-all dark:bg-zinc-100"
                        style={{ width: `${q.progress}%` }}
                      />
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => {
                uploadAbortRef.current?.abort();
                setUploadOpen(false);
                setUploadQueue([]);
              }}
              className="rounded-xl border border-zinc-200 px-4 py-2 text-xs font-medium text-zinc-700 dark:border-zinc-800 dark:text-zinc-300"
            >
              Close
            </button>
            <button
              type="button"
              disabled={
                uploading ||
                !cloudinaryConfigured ||
                uploadQueue.every((q) => q.error || q.status === 'done')
              }
              onClick={() => void handleStartUpload()}
              className="rounded-xl bg-zinc-900 px-4 py-2 text-xs font-medium text-white disabled:opacity-50 dark:bg-zinc-100 dark:text-zinc-950"
            >
              {uploading ? 'Uploading...' : 'Start Upload'}
            </button>
          </div>
        </div>
      </Modal>

      {/* Media Preview Modal */}
      {previewItem && (
        <div
          className="fixed inset-0 z-50 flex flex-col bg-zinc-950/95 text-zinc-100 backdrop-blur-sm"
          role="dialog"
          aria-modal="true"
        >
          <header className="flex items-center justify-between border-b border-zinc-800 px-4 py-3 pt-[max(0.75rem,env(safe-area-inset-top))] sm:px-6">
            <div className="flex min-w-0 items-center gap-3">
              <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-zinc-800 text-zinc-300">
                {previewItem.type === 'video' ? (
                  <Film className="h-4 w-4" />
                ) : (
                  <ImageIcon className="h-4 w-4" />
                )}
              </div>
              <div className="min-w-0">
                <p className="truncate text-sm font-medium text-zinc-100">
                  {previewItem.originalName}
                </p>
                <p className="text-xs text-zinc-400">
                  {previewItem.format ? previewItem.format.toUpperCase() : previewItem.type.toUpperCase()}{' '}
                  · {formatBytes(previewItem.fileSize)} ·{' '}
                  {formatFirestoreDate(previewItem.createdAt)}
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2">
              {expiresAt && (
                <span className="hidden items-center gap-1 rounded-lg border border-zinc-800 bg-zinc-900 px-2.5 py-1 text-[11px] text-zinc-400 md:inline-flex">
                  <Clock className="h-3 w-3" />
                  Signed URL (2m TTL)
                </span>
              )}

              <button
                type="button"
                onClick={handleDownloadSingle}
                disabled={!(downloadUrl || previewUrl)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-1.5 text-xs font-medium text-zinc-200 transition-colors hover:bg-zinc-800 disabled:opacity-40"
              >
                <Download className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">Download</span>
              </button>

              <button
                type="button"
                onClick={() => void handleDeleteMediaItem()}
                disabled={deletingMedia}
                className="inline-flex items-center gap-1.5 rounded-lg border border-red-900/60 bg-red-950/50 px-3 py-1.5 text-xs font-medium text-red-300 transition-colors hover:bg-red-900/50 disabled:opacity-50"
              >
                <Trash2 className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">{deletingMedia ? 'Deleting...' : 'Delete'}</span>
              </button>

              <button
                type="button"
                onClick={() => setPreviewItem(null)}
                className="rounded-lg p-2 text-zinc-400 transition-colors hover:bg-zinc-800 hover:text-zinc-100"
                aria-label="Close preview"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
          </header>

          <div className="flex flex-1 items-center justify-center overflow-auto p-4 sm:p-8">
            {loadingPreview ? (
              <div className="text-xs text-zinc-400">
                Requesting short-lived authenticated media stream...
              </div>
            ) : previewUrl ? (
              previewItem.type === 'video' ? (
                <video
                  src={previewUrl}
                  controls
                  playsInline
                  className="max-h-[82vh] max-w-full rounded-xl border border-zinc-800 bg-black shadow-2xl"
                />
              ) : (
                <img
                  src={previewUrl}
                  alt={previewItem.originalName}
                  className="max-h-[82vh] max-w-full rounded-xl object-contain shadow-2xl"
                />
              )
            ) : (
              <div className="max-w-md rounded-2xl border border-zinc-800 bg-zinc-900/90 p-8 text-center">
                <p className="text-sm font-semibold text-zinc-100">Media Stream Unavailable</p>
                <p className="mt-2 text-xs leading-relaxed text-zinc-400">
                  {previewError || 'Shared Private Cloudinary credentials are required.'}
                </p>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
