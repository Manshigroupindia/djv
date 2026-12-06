import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { ArrowLeft, Film, Image as ImageIcon, Lock, ShieldAlert, Upload } from 'lucide-react';
import { toast } from 'sonner';
import { VaultSecurityGate } from '@/components/vault/VaultSecurityGate';
import { EmptyState } from '@/components/ui/EmptyState';
import { MediaGridSkeleton } from '@/components/ui/Skeleton';
import { MediaPreviewModal } from '@/components/media/MediaPreviewModal';
import { UploadModal } from '@/components/media/UploadModal';
import { useVaultSecurity } from '@/contexts/VaultSecurityContext';
import {
  deletePrivateMedia,
  formatFirestoreDate,
  getPrivateFolder,
  listPrivateMedia,
} from '@/lib/firestore';
import { formatBytes } from '@/services/cloudinary';
import type { MediaItem, PrivateFolder } from '@/types';

export function PrivateFolderDetailPage() {
  const { folderId } = useParams<{ folderId: string }>();
  const {
    pinVerified,
    faceVerified,
    vaultSessionToken,
    folderTokens,
    phase1WorkspaceMode,
  } = useVaultSecurity();

  const vaultAccessible = (pinVerified && faceVerified) || phase1WorkspaceMode;
  const activeFolderToken = folderId ? folderTokens[folderId] ?? null : null;

  const [folder, setFolder] = useState<PrivateFolder | null>(null);
  const [media, setMedia] = useState<MediaItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [mediaAccessError, setMediaAccessError] = useState<string | null>(null);
  const [uploadOpen, setUploadOpen] = useState(false);
  const [previewMedia, setPreviewMedia] = useState<MediaItem | null>(null);

  const loadData = async () => {
    if (!folderId) return;
    setLoading(true);
    setMediaAccessError(null);
    try {
      const folderDoc = await getPrivateFolder(folderId);
      setFolder(folderDoc);
      if (folderDoc) {
        if (!vaultSessionToken) {
          setMedia([]);
          setMediaAccessError(
            'Private media metadata and files require server-verified PIN and biometric session authorization.'
          );
        } else {
          const mediaItems = await listPrivateMedia(
            folderId,
            vaultSessionToken,
            activeFolderToken
          );
          setMedia(mediaItems);
        }
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to load private folder.';
      setMediaAccessError(msg);
      toast.error(msg);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (vaultAccessible) {
      loadData();
    }
  }, [folderId, vaultAccessible, vaultSessionToken, activeFolderToken]);

  if (!vaultAccessible) {
    return <VaultSecurityGate />;
  }

  const handleDeleteMedia = async (item: MediaItem) => {
    try {
      await deletePrivateMedia(item.id, vaultSessionToken, activeFolderToken);
      toast.success('Private media deleted from Cloudinary and Firestore.');
      await loadData();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to delete private media.');
      throw err;
    }
  };

  return (
    <div className="space-y-6 animate-fade-slide-up">
      <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
        <div>
          <Link
            to="/private"
            className="inline-flex items-center gap-1.5 text-xs font-medium text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Back to Private Folders
          </Link>
          <h2 className="mt-2 flex items-center gap-2 text-lg font-semibold text-zinc-900 dark:text-zinc-100">
            <Lock className="h-4 w-4 text-zinc-500" />
            {folder?.name || 'Private Folder'}
          </h2>
          {folder && (
            <p className="mt-0.5 text-xs text-zinc-500">
              Created {formatFirestoreDate(folder.createdAt)} ·{' '}
              {folder.hasPin ? 'PIN Protected' : 'Standard Vault Folder'}
            </p>
          )}
        </div>

        <button
          type="button"
          onClick={() => setUploadOpen(true)}
          disabled={!folder}
          className="inline-flex items-center gap-2 rounded-xl bg-zinc-900 px-4 py-2.5 text-xs font-medium text-white hover:bg-zinc-800 disabled:opacity-50 dark:bg-zinc-100 dark:text-zinc-950"
        >
          <Upload className="h-3.5 w-3.5" />
          Upload Private Media
        </button>
      </div>

      {!(pinVerified && faceVerified) && (
        <div className="flex items-start gap-2.5 rounded-xl border border-zinc-200 bg-white px-4 py-3 text-xs text-zinc-600 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-400">
          <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-amber-500" />
          <span>
            Private media downloads and signed Cloudinary delivery are enforced exclusively after
            PIN and biometric verification succeed on the backend.
          </span>
        </div>
      )}

      {loading ? (
        <MediaGridSkeleton count={6} />
      ) : !folder ? (
        <EmptyState
          icon={<Lock className="h-6 w-6" />}
          title="Private Folder Not Found"
          description="The requested private folder does not exist in Firestore."
        />
      ) : mediaAccessError ? (
        <EmptyState
          icon={<ShieldAlert className="h-6 w-6" />}
          title="Vault Authorization Required"
          description={mediaAccessError}
        />
      ) : media.length === 0 ? (
        <EmptyState
          icon={<ImageIcon className="h-6 w-6" />}
          title="No Private Media in Folder"
          description="Upload photos or videos into this folder once Cloudinary Private Photos and Private Videos credentials are configured."
          action={
            <button
              type="button"
              onClick={() => setUploadOpen(true)}
              className="rounded-xl bg-zinc-900 px-4 py-2 text-xs font-medium text-white dark:bg-zinc-100 dark:text-zinc-950"
            >
              Open Upload Dialog
            </button>
          }
        />
      ) : (
        <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4">
          {media.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setPreviewMedia(item)}
              className="overflow-hidden rounded-xl border border-zinc-200 bg-white text-left transition-all hover:border-zinc-400 dark:border-zinc-800 dark:bg-zinc-900 dark:hover:border-zinc-600"
            >
              <div className="flex aspect-square items-center justify-center bg-zinc-100 text-zinc-400 dark:bg-zinc-950">
                {item.type === 'video' ? (
                  <Film className="h-8 w-8" />
                ) : (
                  <ImageIcon className="h-8 w-8" />
                )}
              </div>
              <div className="p-3">
                <p className="truncate text-xs font-medium text-zinc-900 dark:text-zinc-100">
                  {item.originalName}
                </p>
                <p className="mt-0.5 text-[11px] text-zinc-500">
                  {formatBytes(item.fileSize)} · Authenticated
                </p>
              </div>
            </button>
          ))}
        </div>
      )}

      <UploadModal
        open={uploadOpen}
        onClose={() => setUploadOpen(false)}
        visibility="private"
        folderId={folderId ?? null}
        folderName={folder?.name}
        vaultSessionToken={vaultSessionToken}
        folderToken={activeFolderToken}
        existingFileNames={media.map((m) => m.originalName)}
        onUploaded={loadData}
      />

      <MediaPreviewModal
        media={previewMedia}
        onClose={() => setPreviewMedia(null)}
        onDelete={handleDeleteMedia}
        vaultSessionToken={vaultSessionToken}
        folderToken={activeFolderToken}
        privatePreviewAuthorized={Boolean(vaultSessionToken && pinVerified && faceVerified)}
        privateDownloadAuthorized={Boolean(vaultSessionToken && pinVerified && faceVerified)}
      />
    </div>
  );
}
