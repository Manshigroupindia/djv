import { useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import { Copy, Film, FolderOpen, Globe, Image as ImageIcon, Moon, Sun } from 'lucide-react';
import { toast } from 'sonner';
import { BrandLogo } from '@/components/BrandLogo';
import { EmptyState } from '@/components/ui/EmptyState';
import { MediaGridSkeleton } from '@/components/ui/Skeleton';
import { MediaPreviewModal } from '@/components/media/MediaPreviewModal';
import { useTheme } from '@/contexts/ThemeContext';
import {
  formatFirestoreDate,
  getPublicFolder,
  getPublicMediaById,
  listPublicMedia,
} from '@/lib/firestore';
import { formatBytes } from '@/services/cloudinary';
import type { MediaItem, PublicFolder } from '@/types';

export function PublicSharePage() {
  const { mediaId, folderId } = useParams<{ mediaId?: string; folderId?: string }>();
  const { resolvedTheme, toggleTheme } = useTheme();

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [folder, setFolder] = useState<PublicFolder | null>(null);
  const [mediaList, setMediaList] = useState<MediaItem[]>([]);
  const [selectedMedia, setSelectedMedia] = useState<MediaItem | null>(null);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);

    async function load() {
      try {
        if (mediaId) {
          const item = await getPublicMediaById(mediaId);
          if (!cancelled) {
            if (!item) setError('This public media link could not be found.');
            else setMediaList([item]);
          }
        } else if (folderId) {
          const [folderDoc, items] = await Promise.all([
            getPublicFolder(folderId),
            listPublicMedia(folderId),
          ]);
          if (!cancelled) {
            if (!folderDoc) setError('This public folder link could not be found.');
            else {
              setFolder(folderDoc);
              setMediaList(items);
            }
          }
        } else {
          setError('Invalid share URL.');
        }
      } catch {
        if (!cancelled) {
          setError('Unable to load shared public media. Verify Firestore public read rules.');
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }

    load();
    return () => {
      cancelled = true;
    };
  }, [mediaId, folderId]);

  const copyCurrentUrl = async () => {
    await navigator.clipboard.writeText(window.location.href);
    toast.success('Share link copied.');
  };

  return (
    <div className="min-h-screen bg-zinc-50 text-zinc-900 dark:bg-zinc-950 dark:text-zinc-100">
      <header className="border-b border-zinc-200 bg-white/90 px-4 py-3.5 backdrop-blur-md sm:px-8 dark:border-zinc-800 dark:bg-zinc-900/90">
        <div className="mx-auto flex max-w-6xl items-center justify-between">
          <BrandLogo />
          <div className="flex items-center gap-2">
            <span className="inline-flex items-center gap-1.5 rounded-full border border-zinc-200 bg-zinc-50 px-3 py-1 text-xs font-medium text-zinc-600 dark:border-zinc-800 dark:bg-zinc-950 dark:text-zinc-300">
              <Globe className="h-3.5 w-3.5" />
              Public Share
            </span>
            <button
              type="button"
              onClick={copyCurrentUrl}
              className="inline-flex items-center gap-1.5 rounded-xl border border-zinc-200 bg-white px-3 py-1.5 text-xs font-medium text-zinc-700 hover:bg-zinc-100 dark:border-zinc-800 dark:bg-zinc-950 dark:text-zinc-200 dark:hover:bg-zinc-800"
            >
              <Copy className="h-3.5 w-3.5" />
              Copy Link
            </button>
            <button
              type="button"
              onClick={toggleTheme}
              className="rounded-xl border border-zinc-200 bg-white p-2 text-zinc-600 hover:bg-zinc-100 dark:border-zinc-800 dark:bg-zinc-950 dark:text-zinc-300 dark:hover:bg-zinc-800"
              aria-label="Toggle theme"
            >
              {resolvedTheme === 'dark' ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-6xl px-4 py-8 sm:px-8">
        {loading ? (
          <MediaGridSkeleton count={6} />
        ) : error ? (
          <EmptyState
            icon={<Globe className="h-6 w-6" />}
            title="Shared Content Unavailable"
            description={error}
          />
        ) : mediaId && mediaList[0] ? (
          <div className="mx-auto max-w-3xl rounded-2xl border border-zinc-200 bg-white p-5 shadow-xs dark:border-zinc-800 dark:bg-zinc-900">
            <div className="mb-4 flex items-center justify-between gap-4">
              <div>
                <h1 className="text-base font-semibold text-zinc-900 dark:text-zinc-100">
                  {mediaList[0].originalName}
                </h1>
                <p className="mt-0.5 text-xs text-zinc-500 dark:text-zinc-400">
                  {mediaList[0].type.toUpperCase()} · {formatBytes(mediaList[0].fileSize)} ·{' '}
                  {formatFirestoreDate(mediaList[0].createdAt)}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedMedia(mediaList[0])}
                className="rounded-xl bg-zinc-900 px-3.5 py-2 text-xs font-medium text-white hover:bg-zinc-800 dark:bg-zinc-100 dark:text-zinc-950"
              >
                Full Screen
              </button>
            </div>

            {mediaList[0].publicUrl ? (
              mediaList[0].type === 'video' ? (
                <video
                  src={mediaList[0].publicUrl}
                  controls
                  playsInline
                  className="max-h-[70vh] w-full rounded-xl bg-black"
                />
              ) : (
                <img
                  src={mediaList[0].publicUrl}
                  alt={mediaList[0].originalName}
                  className="max-h-[70vh] w-full rounded-xl object-contain bg-zinc-100 dark:bg-zinc-950"
                />
              )
            ) : (
              <div className="rounded-xl border border-dashed border-zinc-300 p-10 text-center text-xs text-zinc-500 dark:border-zinc-700 dark:text-zinc-400">
                Cloudinary integration pending – credentials required for media rendering.
              </div>
            )}
          </div>
        ) : (
          <div className="space-y-6">
            <div className="rounded-2xl border border-zinc-200 bg-white p-6 dark:border-zinc-800 dark:bg-zinc-900">
              <div className="flex items-center gap-3">
                <FolderOpen className="h-5 w-5 text-zinc-500" />
                <div>
                  <h1 className="text-lg font-semibold text-zinc-900 dark:text-zinc-100">
                    {folder?.name}
                  </h1>
                  {folder?.description && (
                    <p className="mt-0.5 text-xs text-zinc-500 dark:text-zinc-400">
                      {folder.description}
                    </p>
                  )}
                </div>
              </div>
            </div>

            {mediaList.length === 0 ? (
              <EmptyState
                icon={<ImageIcon className="h-6 w-6" />}
                title="Empty Public Folder"
                description="No public photos or videos have been published in this folder yet."
              />
            ) : (
              <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4">
                {mediaList.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setSelectedMedia(item)}
                    className="group overflow-hidden rounded-xl border border-zinc-200 bg-white text-left transition-all hover:border-zinc-400 dark:border-zinc-800 dark:bg-zinc-900 dark:hover:border-zinc-600"
                  >
                    <div className="relative aspect-square bg-zinc-100 dark:bg-zinc-950">
                      {item.publicUrl ? (
                        item.type === 'video' ? (
                          <div className="flex h-full items-center justify-center text-zinc-400">
                            <Film className="h-8 w-8" />
                          </div>
                        ) : (
                          <img
                            src={item.publicUrl}
                            alt={item.originalName}
                            className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-105"
                          />
                        )
                      ) : (
                        <div className="flex h-full items-center justify-center text-zinc-400">
                          {item.type === 'video' ? (
                            <Film className="h-7 w-7" />
                          ) : (
                            <ImageIcon className="h-7 w-7" />
                          )}
                        </div>
                      )}
                    </div>
                    <div className="p-3">
                      <p className="truncate text-xs font-medium text-zinc-900 dark:text-zinc-100">
                        {item.originalName}
                      </p>
                      <p className="mt-0.5 text-[11px] text-zinc-500">
                        {formatBytes(item.fileSize)}
                      </p>
                    </div>
                  </button>
                ))}
              </div>
            )}
          </div>
        )}
      </main>

      <MediaPreviewModal
        media={selectedMedia}
        onClose={() => setSelectedMedia(null)}
        readOnlyPublic
      />
    </div>
  );
}
