import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { ArrowLeft, Copy, Film, Globe, Image as ImageIcon, Upload } from 'lucide-react';
import { toast } from 'sonner';
import { EmptyState } from '@/components/ui/EmptyState';
import { MediaGridSkeleton } from '@/components/ui/Skeleton';
import { MediaPreviewModal } from '@/components/media/MediaPreviewModal';
import { UploadModal } from '@/components/media/UploadModal';
import {
  deletePublicMedia,
  formatFirestoreDate,
  getPublicFolder,
  listPublicMedia,
} from '@/lib/firestore';
import { formatBytes } from '@/services/cloudinary';
import type { MediaItem, PublicFolder } from '@/types';

export function PublicFolderDetailPage() {
  const { folderId } = useParams<{ folderId: string }>();
  const [folder, setFolder] = useState<PublicFolder | null>(null);
  const [media, setMedia] = useState<MediaItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [uploadOpen, setUploadOpen] = useState(false);
  const [previewMedia, setPreviewMedia] = useState<MediaItem | null>(null);

  const loadData = async () => {
    if (!folderId) return;
    setLoading(true);
    try {
      const [folderDoc, items] = await Promise.all([
        getPublicFolder(folderId),
        listPublicMedia(folderId),
      ]);
      setFolder(folderDoc);
      setMedia(items);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Unable to load public folder.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
  }, [folderId]);

  const handleCopyFolderLink = async () => {
    if (!folderId) return;
    await navigator.clipboard.writeText(`${window.location.origin}/share/folder/${folderId}`);
    toast.success('Public folder share link copied.');
  };

  const handleDeleteMedia = async (item: MediaItem) => {
    try {
      await deletePublicMedia(item.id);
      toast.success('Public media deleted from Cloudinary and Firestore.');
      await loadData();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to delete public media.');
      throw err;
    }
  };

  return (
    <div className="space-y-6 animate-fade-slide-up">
      <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
        <div>
          <Link
            to="/public"
            className="inline-flex items-center gap-1.5 text-xs font-medium text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Back to Public Gallery
          </Link>
          <h2 className="mt-2 flex items-center gap-2 text-lg font-semibold text-zinc-900 dark:text-zinc-100">
            <Globe className="h-4 w-4 text-zinc-500" />
            {folder?.name || 'Public Folder'}
          </h2>
          {folder && (
            <p className="mt-0.5 text-xs text-zinc-500">
              {folder.description || 'Publicly shareable archive folder'} · Created{' '}
              {formatFirestoreDate(folder.createdAt)}
            </p>
          )}
        </div>

        <div className="flex items-center gap-2.5">
          <button
            type="button"
            onClick={handleCopyFolderLink}
            disabled={!folder}
            className="inline-flex items-center gap-2 rounded-xl border border-zinc-200 bg-white px-3.5 py-2.5 text-xs font-medium text-zinc-700 hover:bg-zinc-100 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-200 dark:hover:bg-zinc-800"
          >
            <Copy className="h-3.5 w-3.5" />
            Copy Share Link
          </button>
          <button
            type="button"
            onClick={() => setUploadOpen(true)}
            disabled={!folder}
            className="inline-flex items-center gap-2 rounded-xl bg-zinc-900 px-4 py-2.5 text-xs font-medium text-white hover:bg-zinc-800 dark:bg-zinc-100 dark:text-zinc-950"
          >
            <Upload className="h-3.5 w-3.5" />
            Upload to Folder
          </button>
        </div>
      </div>

      {loading ? (
        <MediaGridSkeleton count={6} />
      ) : !folder ? (
        <EmptyState
          icon={<Globe className="h-6 w-6" />}
          title="Public Folder Not Found"
          description="This public folder does not exist in Firestore."
        />
      ) : media.length === 0 ? (
        <EmptyState
          icon={<ImageIcon className="h-6 w-6" />}
          title="No Public Media in Folder"
          description="Upload photos or videos here once Public Photos and Public Videos Cloudinary credentials are configured."
          action={
            <button
              type="button"
              onClick={() => setUploadOpen(true)}
              className="rounded-xl bg-zinc-900 px-4 py-2 text-xs font-medium text-white dark:bg-zinc-100 dark:text-zinc-950"
            >
              Upload Media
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
              <div className="flex aspect-square items-center justify-center bg-zinc-100 dark:bg-zinc-950">
                {item.publicUrl ? (
                  item.type === 'video' ? (
                    <Film className="h-8 w-8 text-zinc-400" />
                  ) : (
                    <img
                      src={item.publicUrl}
                      alt={item.originalName}
                      className="h-full w-full object-cover"
                    />
                  )
                ) : item.type === 'video' ? (
                  <Film className="h-8 w-8 text-zinc-400" />
                ) : (
                  <ImageIcon className="h-8 w-8 text-zinc-400" />
                )}
              </div>
              <div className="p-3">
                <p className="truncate text-xs font-medium text-zinc-900 dark:text-zinc-100">
                  {item.originalName}
                </p>
                <p className="mt-0.5 text-[11px] text-zinc-500">{formatBytes(item.fileSize)}</p>
              </div>
            </button>
          ))}
        </div>
      )}

      <UploadModal
        open={uploadOpen}
        onClose={() => setUploadOpen(false)}
        visibility="public"
        folderId={folderId ?? null}
        folderName={folder?.name}
        existingFileNames={media.map((m) => m.originalName)}
        onUploaded={loadData}
      />

      <MediaPreviewModal
        media={previewMedia}
        onClose={() => setPreviewMedia(null)}
        onDelete={handleDeleteMedia}
      />
    </div>
  );
}
