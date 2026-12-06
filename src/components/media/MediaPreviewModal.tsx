import { useEffect, useState } from 'react';
import {
  Clock,
  Copy,
  Download,
  Film,
  Image as ImageIcon,
  Lock,
  ShieldAlert,
  Trash2,
  X,
} from 'lucide-react';
import { toast } from 'sonner';
import type { MediaItem } from '@/types';
import { formatFirestoreDate } from '@/lib/firestore';
import { formatBytes, requestPrivateAccessUrls } from '@/services/cloudinary';

interface MediaPreviewModalProps {
  media: MediaItem | null;
  onClose: () => void;
  onDelete?: (media: MediaItem) => Promise<void>;
  vaultSessionToken?: string | null;
  folderToken?: string | null;
  privatePreviewAuthorized?: boolean;
  privateDownloadAuthorized?: boolean;
  readOnlyPublic?: boolean;
}

export function MediaPreviewModal({
  media,
  onClose,
  onDelete,
  vaultSessionToken = null,
  folderToken = null,
  privatePreviewAuthorized = true,
  privateDownloadAuthorized = false,
  readOnlyPublic = false,
}: MediaPreviewModalProps) {
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [downloadUrl, setDownloadUrl] = useState<string | null>(null);
  const [expiresAt, setExpiresAt] = useState<number | null>(null);
  const [loadingUrl, setLoadingUrl] = useState(false);
  const [urlError, setUrlError] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);

  useEffect(() => {
    if (!media) {
      setPreviewUrl(null);
      setDownloadUrl(null);
      setExpiresAt(null);
      setUrlError(null);
      return;
    }

    if (media.visibility === 'public') {
      setPreviewUrl(media.publicUrl ?? null);
      setDownloadUrl(media.publicUrl ?? null);
      setExpiresAt(null);
      setUrlError(media.publicUrl ? null : 'Public delivery URL unavailable for this asset.');
      return;
    }

    if (!privatePreviewAuthorized) {
      setPreviewUrl(null);
      setDownloadUrl(null);
      setExpiresAt(null);
      setUrlError('Private media delivery requires Director vault authorization.');
      return;
    }

    let cancelled = false;
    setLoadingUrl(true);
    setUrlError(null);
    requestPrivateAccessUrls(media, vaultSessionToken, folderToken)
      .then((access) => {
        if (!cancelled) {
          setPreviewUrl(access.previewUrl);
          setDownloadUrl(access.downloadUrl);
          setExpiresAt(access.expiresAt);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setUrlError(
            err instanceof Error
              ? err.message
              : 'Cloudinary integration pending – credentials required'
          );
        }
      })
      .finally(() => {
        if (!cancelled) setLoadingUrl(false);
      });

    return () => {
      cancelled = true;
    };
  }, [media, privatePreviewAuthorized, vaultSessionToken, folderToken]);

  useEffect(() => {
    if (!media) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [media, onClose]);

  if (!media) return null;

  const handleCopyShareLink = async () => {
    if (media.visibility !== 'public') return;
    const url = `${window.location.origin}/share/media/${media.id}`;
    await navigator.clipboard.writeText(url);
    toast.success('Public share link copied to clipboard.');
  };

  const handleDownload = () => {
    if (media.visibility === 'private' && !privateDownloadAuthorized) {
      toast.error('Private Vault downloads require active PIN and face verification.');
      return;
    }
    const targetUrl = downloadUrl || previewUrl;
    if (!targetUrl) {
      toast.error('Media URL unavailable until Cloudinary credentials are configured.');
      return;
    }
    const anchor = document.createElement('a');
    anchor.href = targetUrl;
    anchor.download = media.originalName;
    anchor.target = '_blank';
    anchor.rel = 'noopener noreferrer';
    anchor.click();
  };

  const handleDelete = async () => {
    if (!onDelete) return;
    setDeleting(true);
    try {
      await onDelete(media);
      onClose();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to delete media asset.');
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex flex-col bg-zinc-950/95 text-zinc-100 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
    >
      <header className="flex items-center justify-between border-b border-zinc-800 px-4 py-3 sm:px-6">
        <div className="flex min-w-0 items-center gap-3">
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-zinc-800 text-zinc-300">
            {media.type === 'video' ? (
              <Film className="h-4 w-4" />
            ) : (
              <ImageIcon className="h-4 w-4" />
            )}
          </div>
          <div className="min-w-0">
            <p className="truncate text-sm font-medium text-zinc-100">{media.originalName}</p>
            <p className="text-xs text-zinc-400">
              {media.format ? media.format.toUpperCase() : media.type.toUpperCase()} ·{' '}
              {formatBytes(media.fileSize)} · {formatFirestoreDate(media.createdAt)}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          {media.visibility === 'private' && expiresAt && (
            <span className="hidden items-center gap-1 rounded-lg border border-zinc-800 bg-zinc-900 px-2.5 py-1 text-[11px] text-zinc-400 md:inline-flex">
              <Clock className="h-3 w-3" />
              Signed URL (2m TTL)
            </span>
          )}

          {media.visibility === 'public' && (
            <button
              type="button"
              onClick={handleCopyShareLink}
              className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-1.5 text-xs font-medium text-zinc-200 transition-colors hover:bg-zinc-800"
            >
              <Copy className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Copy Link</span>
            </button>
          )}

          <button
            type="button"
            onClick={handleDownload}
            disabled={
              !(downloadUrl || previewUrl) ||
              (media.visibility === 'private' && !privateDownloadAuthorized)
            }
            title={
              media.visibility === 'private' && !privateDownloadAuthorized
                ? 'Private download requires PIN and face verification'
                : 'Download media'
            }
            className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-1.5 text-xs font-medium text-zinc-200 transition-colors hover:bg-zinc-800 disabled:cursor-not-allowed disabled:opacity-40"
          >
            {media.visibility === 'private' && !privateDownloadAuthorized ? (
              <Lock className="h-3.5 w-3.5" />
            ) : (
              <Download className="h-3.5 w-3.5" />
            )}
            <span className="hidden sm:inline">Download</span>
          </button>

          {!readOnlyPublic && onDelete && (
            <button
              type="button"
              onClick={handleDelete}
              disabled={deleting}
              className="inline-flex items-center gap-1.5 rounded-lg border border-red-900/60 bg-red-950/50 px-3 py-1.5 text-xs font-medium text-red-300 transition-colors hover:bg-red-900/50 disabled:opacity-50"
            >
              <Trash2 className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">{deleting ? 'Deleting...' : 'Delete'}</span>
            </button>
          )}

          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-2 text-zinc-400 transition-colors hover:bg-zinc-800 hover:text-zinc-100"
            aria-label="Close preview"
          >
            <X className="h-5 w-5" />
          </button>
        </div>
      </header>

      <div className="flex flex-1 items-center justify-center overflow-auto p-4 sm:p-8">
        {loadingUrl ? (
          <div className="text-xs text-zinc-400">
            Requesting short-lived authenticated media stream...
          </div>
        ) : previewUrl ? (
          media.type === 'video' ? (
            <video
              src={previewUrl}
              controls
              playsInline
              className="max-h-[82vh] max-w-full rounded-xl border border-zinc-800 bg-black shadow-2xl"
            />
          ) : (
            <img
              src={previewUrl}
              alt={media.originalName}
              className="max-h-[82vh] max-w-full rounded-xl object-contain shadow-2xl"
            />
          )
        ) : (
          <div className="flex max-w-md flex-col items-center rounded-2xl border border-zinc-800 bg-zinc-900/90 p-8 text-center">
            <ShieldAlert className="h-8 w-8 text-zinc-400" />
            <h3 className="mt-3 text-sm font-semibold text-zinc-100">Media Stream Unavailable</h3>
            <p className="mt-2 text-xs leading-relaxed text-zinc-400">
              {urlError || 'Cloudinary integration pending – credentials required.'}
            </p>
          </div>
        )}
      </div>
    </div>
  );
}
