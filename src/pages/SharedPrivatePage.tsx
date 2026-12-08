import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Clock,
  FolderLock,
  FolderOpen,
  FolderPlus,
  KeyRound,
  Lock,
  Pencil,
  Search,
  Trash2,
} from 'lucide-react';
import { toast } from 'sonner';
import { SharedPrivatePinGate } from '@/components/shared-private/SharedPrivatePinGate';
import { EmptyState } from '@/components/ui/EmptyState';
import { Modal } from '@/components/ui/Modal';
import { CardSkeleton } from '@/components/ui/Skeleton';
import { useRegisterBusyOperation } from '@/contexts/PwaContext';
import { useSharedPrivate } from '@/contexts/SharedPrivateContext';
import {
  createSharedPrivateFolder,
  deleteSharedPrivateFolder,
  listSharedPrivateFolders,
  renameSharedPrivateFolder,
  verifySharedPrivateFolderPin,
} from '@/services/sharedPrivate';
import type { SharedPrivateFolder } from '@/types';

export function SharedPrivatePage() {
  const {
    unlocked,
    sessionToken,
    folderTokens,
    grantFolderToken,
    clearFolderToken,
    lockSharedPrivate,
    handleApiError,
  } = useSharedPrivate();

  const navigate = useNavigate();

  const [folders, setFolders] = useState<SharedPrivateFolder[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState('');

  // Create folder state
  const [createOpen, setCreateOpen] = useState(false);
  const [newFolderName, setNewFolderName] = useState('');
  const [useFolderPin, setUseFolderPin] = useState(false);
  const [newFolderPin, setNewFolderPin] = useState('');
  const [creating, setCreating] = useState(false);

  // Rename folder state
  const [renameTarget, setRenameTarget] = useState<SharedPrivateFolder | null>(null);
  const [renameValue, setRenameValue] = useState('');
  const [renaming, setRenaming] = useState(false);

  // Folder PIN challenge state
  const [pinTarget, setPinTarget] = useState<SharedPrivateFolder | null>(null);
  const [folderPinInput, setFolderPinInput] = useState('');
  const [pinError, setPinError] = useState<string | null>(null);
  const [verifyingPin, setVerifyingPin] = useState(false);
  const [lockCountdown, setLockCountdown] = useState(0);

  useRegisterBusyOperation(verifyingPin || creating || renaming);

  const loadFolders = useCallback(async () => {
    if (!sessionToken) return;
    setLoading(true);
    try {
      const list = await listSharedPrivateFolders(sessionToken);
      setFolders(list);
    } catch (err) {
      handleApiError(err);
      toast.error(err instanceof Error ? err.message : 'Unable to load Shared Private folders.');
    } finally {
      setLoading(false);
    }
  }, [sessionToken, handleApiError]);

  useEffect(() => {
    if (unlocked && sessionToken) {
      void loadFolders();
    }
  }, [unlocked, sessionToken, loadFolders]);

  useEffect(() => {
    if (!pinTarget?.lockUntilMs) {
      setLockCountdown(0);
      return;
    }
    const tick = () => {
      const rem = Math.max(0, Math.ceil(((pinTarget.lockUntilMs || 0) - Date.now()) / 1000));
      setLockCountdown(rem);
    };
    tick();
    const id = window.setInterval(tick, 1000);
    return () => window.clearInterval(id);
  }, [pinTarget]);

  if (!unlocked || !sessionToken) {
    return <SharedPrivatePinGate />;
  }

  const formatCountdown = (sec: number) => {
    const m = Math.floor(sec / 60);
    const s = sec % 60;
    return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  };

  const filteredFolders = folders.filter((f) =>
    f.name.toLowerCase().includes(searchQuery.trim().toLowerCase())
  );

  const handleCreateFolder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newFolderName.trim()) return;
    if (useFolderPin && !/^\d{4}$/.test(newFolderPin)) {
      toast.error('Folder PIN must be exactly 4 numeric digits.');
      return;
    }
    setCreating(true);
    try {
      const res = await createSharedPrivateFolder({
        name: newFolderName.trim(),
        ...(useFolderPin ? { pin: newFolderPin } : {}),
        sessionToken,
      });
      if (res.folderToken && res.folderTokenExpiresAt) {
        grantFolderToken(res.folder.id, res.folderToken, res.folderTokenExpiresAt);
      }
      toast.success(
        useFolderPin
          ? 'Shared Private folder created with folder PIN.'
          : 'Shared Private folder created.'
      );
      setNewFolderName('');
      setNewFolderPin('');
      setUseFolderPin(false);
      setCreateOpen(false);
      await loadFolders();
    } catch (err) {
      handleApiError(err);
      toast.error(err instanceof Error ? err.message : 'Failed to create folder.');
    } finally {
      setCreating(false);
    }
  };

  const handleRenameFolder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!renameTarget || !renameValue.trim()) return;
    if (renameTarget.hasPin && !folderTokens[renameTarget.id]) {
      setRenameTarget(null);
      setPinTarget(renameTarget);
      setFolderPinInput('');
      setPinError('Unlock this folder with its PIN before renaming.');
      return;
    }
    setRenaming(true);
    try {
      await renameSharedPrivateFolder({
        folderId: renameTarget.id,
        name: renameValue.trim(),
        sessionToken,
        folderToken: folderTokens[renameTarget.id],
      });
      toast.success('Folder renamed.');
      setRenameTarget(null);
      await loadFolders();
    } catch (err) {
      handleApiError(err);
      toast.error(err instanceof Error ? err.message : 'Failed to rename folder.');
    } finally {
      setRenaming(false);
    }
  };

  const handleDeleteFolder = async (folder: SharedPrivateFolder) => {
    if (folder.hasPin && !folderTokens[folder.id]) {
      setPinTarget(folder);
      setFolderPinInput('');
      setPinError('Verify this folder PIN before deleting the folder.');
      return;
    }
    if (
      !window.confirm(
        `Delete Shared Private folder "${folder.name}" and all ${folder.mediaCount} item(s) inside?`
      )
    ) {
      return;
    }
    try {
      await deleteSharedPrivateFolder({
        folderId: folder.id,
        sessionToken,
        folderToken: folderTokens[folder.id],
      });
      clearFolderToken(folder.id);
      toast.success('Shared Private folder deleted.');
      await loadFolders();
    } catch (err) {
      handleApiError(err);
      toast.error(err instanceof Error ? err.message : 'Failed to delete folder.');
    }
  };

  const handleOpenFolder = (folder: SharedPrivateFolder) => {
    if (folder.lockUntilMs && folder.lockUntilMs > Date.now()) {
      setPinTarget(folder);
      setFolderPinInput('');
      setPinError('This folder is currently locked for 5 minutes due to failed PIN attempts.');
      return;
    }

    if (folder.hasPin && !folderTokens[folder.id]) {
      setPinTarget(folder);
      setFolderPinInput('');
      setPinError(null);
      return;
    }

    navigate(`/shared-private/${folder.id}`);
  };

  const handleVerifyFolderPin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!pinTarget) return;
    setPinError(null);
    setVerifyingPin(true);
    const res = await verifySharedPrivateFolderPin({
      folderId: pinTarget.id,
      pin: folderPinInput,
      sessionToken,
    });
    setVerifyingPin(false);

    if (res.ok && res.folderToken && res.expiresAt) {
      grantFolderToken(pinTarget.id, res.folderToken, res.expiresAt);
      const destId = pinTarget.id;
      setPinTarget(null);
      navigate(`/shared-private/${destId}`);
      return;
    }

    setPinError(res.message);
    if (res.status === 'locked') {
      await loadFolders();
      if (res.lockedUntilMs) {
        setPinTarget({ ...pinTarget, lockUntilMs: res.lockedUntilMs });
      }
    }
  };

  return (
    <div className="space-y-6 animate-fade-slide-up">
      {/* Toolbar */}
      <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
        <div>
          <h2 className="text-lg font-semibold tracking-tight text-zinc-900 dark:text-zinc-100">
            Shared Private Folders
          </h2>
          <p className="mt-0.5 text-xs text-zinc-500 dark:text-zinc-400">
            Isolated PIN-only gallery. Folders can optionally enforce their own separate 4-digit PIN.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <div className="relative">
            <Search className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-zinc-400" />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search folders..."
              className="w-48 rounded-xl border border-zinc-200 bg-white py-2 pr-3 pl-8 text-xs text-zinc-900 placeholder-zinc-400 focus:border-zinc-900 focus:outline-none sm:w-56 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-100"
            />
          </div>

          <button
            type="button"
            onClick={() => setCreateOpen(true)}
            className="inline-flex items-center gap-2 rounded-xl bg-zinc-900 px-4 py-2 text-xs font-medium text-white transition-colors hover:bg-zinc-800 dark:bg-zinc-100 dark:text-zinc-950 dark:hover:bg-zinc-200"
          >
            <FolderPlus className="h-3.5 w-3.5" />
            New Folder
          </button>

          <button
            type="button"
            onClick={lockSharedPrivate}
            className="inline-flex items-center gap-2 rounded-xl border border-zinc-200 bg-white px-3.5 py-2 text-xs font-medium text-zinc-700 transition-colors hover:bg-zinc-100 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-200 dark:hover:bg-zinc-800"
          >
            <Lock className="h-3.5 w-3.5" />
            Lock Shared Private
          </button>
        </div>
      </div>

      {/* Folder Grid */}
      {loading ? (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <CardSkeleton />
          <CardSkeleton />
          <CardSkeleton />
        </div>
      ) : filteredFolders.length === 0 ? (
        <EmptyState
          icon={<FolderOpen className="h-6 w-6" />}
          title={searchQuery ? 'No Matching Folders' : 'No Shared Private Folders Yet'}
          description={
            searchQuery
              ? 'Try another search query.'
              : 'Create a folder to organize authenticated photos and videos for Shared Private viewers.'
          }
          action={
            !searchQuery ? (
              <button
                type="button"
                onClick={() => setCreateOpen(true)}
                className="rounded-xl bg-zinc-900 px-4 py-2 text-xs font-medium text-white dark:bg-zinc-100 dark:text-zinc-950"
              >
                Create First Folder
              </button>
            ) : undefined
          }
        />
      ) : (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {filteredFolders.map((folder) => {
            const isLocked = Boolean(folder.lockUntilMs && folder.lockUntilMs > Date.now());
            const isFolderUnlocked = !folder.hasPin || Boolean(folderTokens[folder.id]);

            return (
              <div
                key={folder.id}
                className="flex flex-col justify-between rounded-2xl border border-zinc-200 bg-white p-5 transition-colors hover:border-zinc-300 dark:border-zinc-800 dark:bg-zinc-900 dark:hover:border-zinc-700"
              >
                <div>
                  <div className="flex items-start justify-between gap-2">
                    <button
                      type="button"
                      onClick={() => handleOpenFolder(folder)}
                      className="flex min-w-0 flex-1 items-center gap-3 text-left"
                    >
                      <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-zinc-200 bg-zinc-50 text-zinc-700 dark:border-zinc-800 dark:bg-zinc-950 dark:text-zinc-300">
                        {folder.hasPin ? (
                          <FolderLock className="h-5 w-5" />
                        ) : (
                          <FolderOpen className="h-5 w-5" />
                        )}
                      </div>
                      <div className="min-w-0">
                        <p className="truncate text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                          {folder.name}
                        </p>
                        <p className="mt-0.5 text-[11px] text-zinc-500 dark:text-zinc-400">
                          {folder.mediaCount} item{folder.mediaCount === 1 ? '' : 's'}
                        </p>
                      </div>
                    </button>

                    <div className="flex shrink-0 items-center gap-1">
                      <button
                        type="button"
                        onClick={() => {
                          setRenameTarget(folder);
                          setRenameValue(folder.name);
                        }}
                        title="Rename folder"
                        className="rounded-lg p-1.5 text-zinc-400 transition-colors hover:bg-zinc-100 hover:text-zinc-700 dark:hover:bg-zinc-800 dark:hover:text-zinc-200"
                      >
                        <Pencil className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleDeleteFolder(folder)}
                        title="Delete folder"
                        className="rounded-lg p-1.5 text-zinc-400 transition-colors hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-950/40 dark:hover:text-red-400"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                </div>

                <div className="mt-5 flex items-center justify-between border-t border-zinc-100 pt-3.5 dark:border-zinc-800">
                  <span className="inline-flex items-center gap-1 text-[11px] font-medium text-zinc-500 dark:text-zinc-400">
                    {isLocked ? (
                      <>
                        <Clock className="h-3 w-3 text-red-500" /> Locked (5 min)
                      </>
                    ) : folder.hasPin ? (
                      <>
                        <KeyRound className="h-3 w-3" />{' '}
                        {isFolderUnlocked ? 'Folder PIN Unlocked' : 'Folder PIN Protected'}
                      </>
                    ) : (
                      'Master PIN Only'
                    )}
                  </span>

                  <button
                    type="button"
                    onClick={() => handleOpenFolder(folder)}
                    className="rounded-xl bg-zinc-900 px-3 py-1.5 text-xs font-medium text-white transition-colors hover:bg-zinc-800 dark:bg-zinc-100 dark:text-zinc-950 dark:hover:bg-zinc-200"
                  >
                    {folder.hasPin && !isFolderUnlocked ? 'Unlock Folder' : 'Open'}
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Create Folder Modal */}
      <Modal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title="New Shared Private Folder"
      >
        <form onSubmit={handleCreateFolder} className="space-y-4">
          <div>
            <label className="block text-xs font-medium text-zinc-700 dark:text-zinc-300">
              Folder Name
            </label>
            <input
              type="text"
              value={newFolderName}
              onChange={(e) => setNewFolderName(e.target.value)}
              placeholder="e.g., Family Event or Press Select"
              maxLength={120}
              required
              autoFocus
              className="mt-1.5 w-full rounded-xl border border-zinc-300 bg-white px-3.5 py-2 text-sm text-zinc-900 focus:border-zinc-900 focus:outline-none dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
            />
          </div>

          <label className="flex cursor-pointer items-center gap-2.5">
            <input
              type="checkbox"
              checked={useFolderPin}
              onChange={(e) => setUseFolderPin(e.target.checked)}
              className="h-4 w-4 rounded border-zinc-300"
            />
            <span className="text-xs text-zinc-700 dark:text-zinc-300">
              Protect this folder with an optional separate 4-digit PIN
            </span>
          </label>

          {useFolderPin && (
            <div>
              <label className="block text-xs font-medium text-zinc-700 dark:text-zinc-300">
                4-Digit Folder PIN
              </label>
              <input
                type="password"
                inputMode="numeric"
                maxLength={4}
                pattern="\d{4}"
                value={newFolderPin}
                onChange={(e) => setNewFolderPin(e.target.value.replace(/\D/g, '').slice(0, 4))}
                placeholder="••••"
                className="mt-1.5 w-full rounded-xl border border-zinc-300 bg-white px-3.5 py-2 text-center font-mono text-base tracking-[0.5em] text-zinc-900 focus:border-zinc-900 focus:outline-none dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
              />
            </div>
          )}

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setCreateOpen(false)}
              className="rounded-xl border border-zinc-200 px-4 py-2 text-xs font-medium text-zinc-700 dark:border-zinc-800 dark:text-zinc-300"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={creating}
              className="rounded-xl bg-zinc-900 px-4 py-2 text-xs font-medium text-white disabled:opacity-50 dark:bg-zinc-100 dark:text-zinc-950"
            >
              {creating ? 'Creating...' : 'Create Folder'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Rename Folder Modal */}
      <Modal
        open={Boolean(renameTarget)}
        onClose={() => setRenameTarget(null)}
        title="Rename Shared Private Folder"
      >
        <form onSubmit={handleRenameFolder} className="space-y-4">
          <input
            type="text"
            value={renameValue}
            onChange={(e) => setRenameValue(e.target.value)}
            maxLength={120}
            required
            autoFocus
            className="w-full rounded-xl border border-zinc-300 bg-white px-3.5 py-2 text-sm text-zinc-900 focus:border-zinc-900 focus:outline-none dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
          />
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setRenameTarget(null)}
              className="rounded-xl border border-zinc-200 px-4 py-2 text-xs font-medium text-zinc-700 dark:border-zinc-800 dark:text-zinc-300"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={renaming}
              className="rounded-xl bg-zinc-900 px-4 py-2 text-xs font-medium text-white disabled:opacity-50 dark:bg-zinc-100 dark:text-zinc-950"
            >
              {renaming ? 'Saving...' : 'Save Name'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Individual Folder PIN Modal */}
      <Modal
        open={Boolean(pinTarget)}
        onClose={() => setPinTarget(null)}
        title={`Unlock "${pinTarget?.name || 'Folder'}"`}
      >
        <form onSubmit={handleVerifyFolderPin} className="space-y-4">
          <p className="text-xs leading-relaxed text-zinc-500 dark:text-zinc-400">
            Enter the 4-digit PIN assigned specifically to this Shared Private folder.
          </p>

          <input
            type="password"
            inputMode="numeric"
            maxLength={4}
            pattern="\d{4}"
            disabled={verifyingPin || lockCountdown > 0}
            value={folderPinInput}
            onChange={(e) => setFolderPinInput(e.target.value.replace(/\D/g, '').slice(0, 4))}
            placeholder="••••"
            autoFocus
            className="w-full rounded-xl border border-zinc-300 bg-white px-4 py-2.5 text-center font-mono text-lg tracking-[0.6em] text-zinc-900 focus:border-zinc-900 focus:outline-none disabled:opacity-50 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
          />

          {lockCountdown > 0 && (
            <p className="text-xs font-medium text-red-600 dark:text-red-400">
              Folder locked for {formatCountdown(lockCountdown)} after 3 failed attempts.
            </p>
          )}

          {pinError && lockCountdown === 0 && (
            <p className="text-xs text-red-600 dark:text-red-400">{pinError}</p>
          )}

          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setPinTarget(null)}
              className="rounded-xl border border-zinc-200 px-4 py-2 text-xs font-medium text-zinc-700 dark:border-zinc-800 dark:text-zinc-300"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={verifyingPin || lockCountdown > 0 || folderPinInput.length !== 4}
              className="rounded-xl bg-zinc-900 px-4 py-2 text-xs font-medium text-white disabled:opacity-50 dark:bg-zinc-100 dark:text-zinc-950"
            >
              {verifyingPin ? 'Verifying...' : 'Unlock Folder'}
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
