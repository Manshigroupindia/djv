import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Copy,
  Film,
  FolderOpen,
  FolderPlus,
  Globe,
  Image as ImageIcon,
  LayoutGrid,
  Columns3,
  Pencil,
  Search,
  Trash2,
  Upload,
} from 'lucide-react';
import { toast } from 'sonner';
import { EmptyState } from '@/components/ui/EmptyState';
import { Modal } from '@/components/ui/Modal';
import { CardSkeleton, MediaGridSkeleton } from '@/components/ui/Skeleton';
import { MediaPreviewModal } from '@/components/media/MediaPreviewModal';
import { UploadModal } from '@/components/media/UploadModal';
import {
  createPublicFolder,
  deletePublicFolder,
  deletePublicMedia,
  formatFirestoreDate,
  listPublicFolders,
  listPublicMedia,
  renamePublicFolder,
} from '@/lib/firestore';
import { formatBytes } from '@/services/cloudinary';
import type { MediaItem, PublicFolder } from '@/types';

export function PublicGalleryPage() {
  const [folders, setFolders] = useState<PublicFolder[]>([]);
  const [media, setMedia] = useState<MediaItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState('');
  const [layoutMode, setLayoutMode] = useState<'grid' | 'masonry'>('grid');

  const [createOpen, setCreateOpen] = useState(false);
  const [newFolderName, setNewFolderName] = useState('');
  const [newFolderDesc, setNewFolderDesc] = useState('');
  const [creating, setCreating] = useState(false);

  const [renameTarget, setRenameTarget] = useState<PublicFolder | null>(null);
  const [renameName, setRenameName] = useState('');
  const [renameDesc, setRenameDesc] = useState('');
  const [renaming, setRenaming] = useState(false);

  const [uploadOpen, setUploadOpen] = useState(false);
  const [previewMedia, setPreviewMedia] = useState<MediaItem | null>(null);

  const loadAll = async () => {
    setLoading(true);
    try {
      const [folderList, mediaList] = await Promise.all([
        listPublicFolders(),
        listPublicMedia(),
      ]);
      setFolders(folderList);
      setMedia(mediaList);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Unable to load public gallery.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadAll();
  }, []);

  const q = searchQuery.trim().toLowerCase();
  const filteredFolders = folders.filter((f) => f.name.toLowerCase().includes(q));
  const filteredMedia = media.filter((m) => m.originalName.toLowerCase().includes(q));

  const handleCreateFolder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newFolderName.trim()) return;
    setCreating(true);
    try {
      await createPublicFolder(newFolderName, newFolderDesc);
      toast.success('Public folder created.');
      setNewFolderName('');
      setNewFolderDesc('');
      setCreateOpen(false);
      await loadAll();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to create public folder.');
    } finally {
      setCreating(false);
    }
  };

  const handleRenameFolder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!renameTarget || !renameName.trim()) return;
    setRenaming(true);
    try {
      await renamePublicFolder(renameTarget.id, renameName, renameDesc);
      toast.success('Public folder updated.');
      setRenameTarget(null);
      await loadAll();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to rename public folder.');
    } finally {
      setRenaming(false);
    }
  };

  const handleDeleteFolder = async (folder: PublicFolder) => {
    if (!window.confirm(`Delete public folder "${folder.name}" and its media entries?`)) return;
    try {
      await deletePublicFolder(folder.id);
      toast.success('Public folder deleted.');
      await loadAll();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to delete folder.');
    }
  };

  const handleCopyFolderShare = async (folderId: string) => {
    const url = `${window.location.origin}/share/folder/${folderId}`;
    await navigator.clipboard.writeText(url);
    toast.success('Public folder share link copied.');
  };

  const handleCopyMediaShare = async (mediaId: string) => {
    const url = `${window.location.origin}/share/media/${mediaId}`;
    await navigator.clipboard.writeText(url);
    toast.success('Public media share link copied.');
  };

  const handleDeleteMedia = async (item: MediaItem) => {
    try {
      await deletePublicMedia(item.id);
      toast.success('Public media deleted from Cloudinary and Firestore.');
      await loadAll();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to delete public media.');
      throw err;
    }
  };

  return (
    <div className="space-y-8 animate-fade-slide-up">
      {/* Top Action Bar */}
      <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
        <div className="relative max-w-sm flex-1">
          <Search className="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-zinc-400" />
          <input
            type="search"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search public folders and media..."
            className="w-full rounded-xl border border-zinc-200 bg-white py-2.5 pr-4 pl-10 text-xs text-zinc-900 placeholder-zinc-400 focus:border-zinc-900 focus:outline-none dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-100"
          />
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <div className="inline-flex rounded-xl border border-zinc-200 bg-white p-1 dark:border-zinc-800 dark:bg-zinc-900">
            <button
              type="button"
              onClick={() => setLayoutMode('grid')}
              className={`rounded-lg px-2.5 py-1.5 text-xs font-medium transition-colors ${
                layoutMode === 'grid'
                  ? 'bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-950'
                  : 'text-zinc-500 hover:text-zinc-900 dark:text-zinc-400'
              }`}
              title="Grid layout"
            >
              <LayoutGrid className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={() => setLayoutMode('masonry')}
              className={`rounded-lg px-2.5 py-1.5 text-xs font-medium transition-colors ${
                layoutMode === 'masonry'
                  ? 'bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-950'
                  : 'text-zinc-500 hover:text-zinc-900 dark:text-zinc-400'
              }`}
              title="Masonry layout"
            >
              <Columns3 className="h-3.5 w-3.5" />
            </button>
          </div>

          <button
            type="button"
            onClick={() => setCreateOpen(true)}
            className="inline-flex items-center gap-2 rounded-xl border border-zinc-200 bg-white px-3.5 py-2.5 text-xs font-medium text-zinc-700 hover:bg-zinc-100 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-200 dark:hover:bg-zinc-800"
          >
            <FolderPlus className="h-3.5 w-3.5" />
            New Public Folder
          </button>

          <button
            type="button"
            onClick={() => setUploadOpen(true)}
            className="inline-flex items-center gap-2 rounded-xl bg-zinc-900 px-4 py-2.5 text-xs font-medium text-white hover:bg-zinc-800 dark:bg-zinc-100 dark:text-zinc-950 dark:hover:bg-zinc-200"
          >
            <Upload className="h-3.5 w-3.5" />
            Direct Upload
          </button>
        </div>
      </div>

      {/* Optional Public Folders */}
      <section className="space-y-4">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
            Public Folders (Optional)
          </h2>
          <span className="text-xs text-zinc-500">{filteredFolders.length} folder(s)</span>
        </div>

        {loading ? (
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
            <CardSkeleton />
            <CardSkeleton />
          </div>
        ) : filteredFolders.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-zinc-300 bg-white px-6 py-8 text-center text-xs text-zinc-500 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-400">
            No public folders yet. You can create folders for curated albums or upload directly to
            the Public Gallery below.
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {filteredFolders.map((folder) => (
              <div
                key={folder.id}
                className="flex flex-col justify-between rounded-2xl border border-zinc-200 bg-white p-5 transition-all hover:border-zinc-400 dark:border-zinc-800 dark:bg-zinc-900 dark:hover:border-zinc-600"
              >
                <Link to={`/public/folder/${folder.id}`} className="block">
                  <div className="flex items-start justify-between">
                    <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-zinc-100 text-zinc-700 dark:bg-zinc-800 dark:text-zinc-200">
                      <FolderOpen className="h-5 w-5" />
                    </div>
                    <span className="inline-flex items-center gap-1 rounded-full border border-zinc-200 bg-zinc-50 px-2.5 py-0.5 text-[11px] font-medium text-zinc-600 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-300">
                      <Globe className="h-3 w-3" />
                      Public
                    </span>
                  </div>
                  <h3 className="mt-4 truncate text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                    {folder.name}
                  </h3>
                  {folder.description && (
                    <p className="mt-1 line-clamp-1 text-xs text-zinc-500 dark:text-zinc-400">
                      {folder.description}
                    </p>
                  )}
                  <p className="mt-1.5 text-[11px] text-zinc-400">
                    Created {formatFirestoreDate(folder.createdAt)}
                  </p>
                </Link>

                <div className="mt-4 flex items-center justify-between border-t border-zinc-100 pt-3 dark:border-zinc-800">
                  <button
                    type="button"
                    onClick={() => handleCopyFolderShare(folder.id)}
                    className="inline-flex items-center gap-1.5 text-xs font-medium text-zinc-700 hover:text-zinc-950 dark:text-zinc-300 dark:hover:text-white"
                  >
                    <Copy className="h-3.5 w-3.5" />
                    Copy Share Link
                  </button>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => {
                        setRenameTarget(folder);
                        setRenameName(folder.name);
                        setRenameDesc(folder.description || '');
                      }}
                      className="rounded-lg p-1.5 text-zinc-400 hover:bg-zinc-100 hover:text-zinc-700 dark:hover:bg-zinc-800 dark:hover:text-zinc-200"
                      aria-label={`Rename ${folder.name}`}
                    >
                      <Pencil className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDeleteFolder(folder)}
                      className="rounded-lg p-1.5 text-zinc-400 hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-950/40 dark:hover:text-red-400"
                      aria-label={`Delete ${folder.name}`}
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Public Media Gallery */}
      <section className="space-y-4">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
            All Public Media
          </h2>
          <span className="text-xs text-zinc-500">{filteredMedia.length} item(s)</span>
        </div>

        {loading ? (
          <MediaGridSkeleton count={6} />
        ) : filteredMedia.length === 0 ? (
          <EmptyState
            icon={<Globe className="h-6 w-6" />}
            title="Public Gallery Empty"
            description="Upload public photos or videos directly, or organize them into public folders. Share links work without authentication."
            action={
              <button
                type="button"
                onClick={() => setUploadOpen(true)}
                className="rounded-xl bg-zinc-900 px-4 py-2 text-xs font-medium text-white dark:bg-zinc-100 dark:text-zinc-950"
              >
                Upload Public Media
              </button>
            }
          />
        ) : (
          <div
            className={
              layoutMode === 'masonry'
                ? 'columns-2 gap-4 space-y-4 sm:columns-3 lg:columns-4'
                : 'grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4'
            }
          >
            {filteredMedia.map((item) => (
              <div
                key={item.id}
                className="break-inside-avoid overflow-hidden rounded-xl border border-zinc-200 bg-white dark:border-zinc-800 dark:bg-zinc-900"
              >
                <button
                  type="button"
                  onClick={() => setPreviewMedia(item)}
                  className="block w-full text-left"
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
                </button>
                <div className="flex items-center justify-between gap-2 p-3">
                  <div className="min-w-0">
                    <p className="truncate text-xs font-medium text-zinc-900 dark:text-zinc-100">
                      {item.originalName}
                    </p>
                    <p className="text-[11px] text-zinc-500">{formatBytes(item.fileSize)}</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleCopyMediaShare(item.id)}
                    className="shrink-0 rounded-lg p-1.5 text-zinc-500 hover:bg-zinc-100 hover:text-zinc-900 dark:hover:bg-zinc-800 dark:hover:text-zinc-100"
                    title="Copy public share link"
                  >
                    <Copy className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Create Public Folder Modal */}
      <Modal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title="Create Public Folder"
        subtitle="Public folders never use PIN locks and can be shared via link"
      >
        <form onSubmit={handleCreateFolder} className="space-y-4">
          <div>
            <label className="block text-xs font-medium text-zinc-700 dark:text-zinc-300">
              Folder Name
            </label>
            <input
              type="text"
              required
              value={newFolderName}
              onChange={(e) => setNewFolderName(e.target.value)}
              placeholder="e.g., Film Stills, Press Kit"
              className="mt-1.5 w-full rounded-xl border border-zinc-300 bg-white px-3.5 py-2.5 text-sm text-zinc-900 focus:border-zinc-900 focus:outline-none dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-zinc-700 dark:text-zinc-300">
              Description (Optional)
            </label>
            <input
              type="text"
              value={newFolderDesc}
              onChange={(e) => setNewFolderDesc(e.target.value)}
              placeholder="Brief archive note for visitors"
              className="mt-1.5 w-full rounded-xl border border-zinc-300 bg-white px-3.5 py-2.5 text-sm text-zinc-900 focus:border-zinc-900 focus:outline-none dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
            />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setCreateOpen(false)}
              className="rounded-xl border border-zinc-200 px-4 py-2 text-xs font-medium text-zinc-700 dark:border-zinc-700 dark:text-zinc-300"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={creating}
              className="rounded-xl bg-zinc-900 px-4 py-2 text-xs font-medium text-white dark:bg-zinc-100 dark:text-zinc-950"
            >
              {creating ? 'Creating...' : 'Create Folder'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Rename Public Folder Modal */}
      <Modal
        open={Boolean(renameTarget)}
        onClose={() => setRenameTarget(null)}
        title="Rename Public Folder"
      >
        <form onSubmit={handleRenameFolder} className="space-y-4">
          <input
            type="text"
            required
            value={renameName}
            onChange={(e) => setRenameName(e.target.value)}
            className="w-full rounded-xl border border-zinc-300 bg-white px-3.5 py-2.5 text-sm text-zinc-900 focus:border-zinc-900 focus:outline-none dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
          />
          <input
            type="text"
            value={renameDesc}
            onChange={(e) => setRenameDesc(e.target.value)}
            placeholder="Optional description"
            className="w-full rounded-xl border border-zinc-300 bg-white px-3.5 py-2.5 text-sm text-zinc-900 focus:border-zinc-900 focus:outline-none dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
          />
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setRenameTarget(null)}
              className="rounded-xl border border-zinc-200 px-4 py-2 text-xs font-medium text-zinc-700 dark:border-zinc-700 dark:text-zinc-300"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={renaming}
              className="rounded-xl bg-zinc-900 px-4 py-2 text-xs font-medium text-white dark:bg-zinc-100 dark:text-zinc-950"
            >
              {renaming ? 'Saving...' : 'Save Changes'}
            </button>
          </div>
        </form>
      </Modal>

      <UploadModal
        open={uploadOpen}
        onClose={() => setUploadOpen(false)}
        visibility="public"
        folderId={null}
        existingFileNames={media.filter((m) => m.folderId === null).map((m) => m.originalName)}
        onUploaded={loadAll}
      />

      <MediaPreviewModal
        media={previewMedia}
        onClose={() => setPreviewMedia(null)}
        onDelete={handleDeleteMedia}
      />
    </div>
  );
}
