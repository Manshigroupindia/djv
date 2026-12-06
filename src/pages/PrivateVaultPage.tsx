import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  AlertTriangle,
  Clock,
  FolderLock,
  FolderPlus,
  KeyRound,
  Lock,
  Pencil,
  Search,
  Trash2,
} from 'lucide-react';
import { toast } from 'sonner';
import { VaultSecurityGate } from '@/components/vault/VaultSecurityGate';
import { EmptyState } from '@/components/ui/EmptyState';
import { Modal } from '@/components/ui/Modal';
import { CardSkeleton } from '@/components/ui/Skeleton';
import { useVaultSecurity } from '@/contexts/VaultSecurityContext';
import {
  createPrivateFolder,
  deletePrivateFolder,
  formatFirestoreDate,
  listPrivateFolders,
  renamePrivateFolder,
} from '@/lib/firestore';
import { triggerThreatCaptureIfPermitted } from '@/services/biometrics';
import {
  formatLockCountdown,
  getFolderLockRemainingSeconds,
  isValidFourDigitPin,
  setupFolderPin,
  verifyFolderPinServerSide,
} from '@/services/pinSecurity';
import type { PrivateFolder } from '@/types';

export function PrivateVaultPage() {
  const {
    pinVerified,
    faceVerified,
    vaultSessionToken,
    folderTokens,
    phase1WorkspaceMode,
    cameraPermission,
    unlockedFolderIds,
    markFolderUnlocked,
    lockVaultSession,
  } = useVaultSecurity();

  const navigate = useNavigate();

  const vaultAccessible = (pinVerified && faceVerified) || phase1WorkspaceMode;

  const [folders, setFolders] = useState<PrivateFolder[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState('');

  // Create folder modal
  const [createOpen, setCreateOpen] = useState(false);
  const [newFolderName, setNewFolderName] = useState('');
  const [useFolderPin, setUseFolderPin] = useState(false);
  const [newFolderPin, setNewFolderPin] = useState('');
  const [creating, setCreating] = useState(false);

  // Rename folder modal
  const [renameTarget, setRenameTarget] = useState<PrivateFolder | null>(null);
  const [renameValue, setRenameValue] = useState('');
  const [renaming, setRenaming] = useState(false);

  // Folder PIN challenge modal
  const [pinTarget, setPinTarget] = useState<PrivateFolder | null>(null);
  const [folderPinInput, setFolderPinInput] = useState('');
  const [pinError, setPinError] = useState<string | null>(null);
  const [verifyingPin, setVerifyingPin] = useState(false);
  const [lockCountdown, setLockCountdown] = useState(0);

  const loadFolders = async () => {
    setLoading(true);
    try {
      const list = await listPrivateFolders();
      setFolders(list);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Unable to load private folders.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (vaultAccessible) {
      loadFolders();
    }
  }, [vaultAccessible]);

  useEffect(() => {
    if (!pinTarget) return;
    const update = () => setLockCountdown(getFolderLockRemainingSeconds(pinTarget));
    update();
    const timer = window.setInterval(update, 1000);
    return () => window.clearInterval(timer);
  }, [pinTarget]);

  if (!vaultAccessible) {
    return <VaultSecurityGate />;
  }

  const filteredFolders = folders.filter((f) =>
    f.name.toLowerCase().includes(searchQuery.trim().toLowerCase())
  );

  const handleCreateFolder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newFolderName.trim()) return;
    if (useFolderPin && !isValidFourDigitPin(newFolderPin)) {
      toast.error('Folder PIN must be exactly 4 numeric digits.');
      return;
    }

    setCreating(true);
    try {
      const folderId = await createPrivateFolder(newFolderName);
      if (useFolderPin) {
        const pinRes = await setupFolderPin(folderId, newFolderPin, vaultSessionToken);
        if (!pinRes.ok) {
          toast.error(pinRes.message);
        } else {
          if (pinRes.folderToken) markFolderUnlocked(folderId, pinRes.folderToken);
          toast.success('Private folder created with server-side PIN.');
        }
      } else {
        toast.success('Private folder created.');
      }
      setNewFolderName('');
      setNewFolderPin('');
      setUseFolderPin(false);
      setCreateOpen(false);
      await loadFolders();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to create folder.');
    } finally {
      setCreating(false);
    }
  };

  const handleRenameFolder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!renameTarget || !renameValue.trim()) return;
    setRenaming(true);
    try {
      await renamePrivateFolder(renameTarget.id, renameValue);
      toast.success('Folder renamed.');
      setRenameTarget(null);
      await loadFolders();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to rename folder.');
    } finally {
      setRenaming(false);
    }
  };

  const handleDeleteFolder = async (folder: PrivateFolder) => {
    if (
      !window.confirm(
        `Delete private folder "${folder.name}" and its Firestore media metadata?`
      )
    ) {
      return;
    }
    try {
      await deletePrivateFolder(folder.id, vaultSessionToken, folderTokens[folder.id]);
      toast.success('Private folder deleted.');
      await loadFolders();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to delete folder.');
    }
  };

  const handleOpenFolder = (folder: PrivateFolder) => {
    const remaining = getFolderLockRemainingSeconds(folder);
    if (remaining > 0) {
      setPinTarget(folder);
      setFolderPinInput('');
      setPinError('This folder is currently locked for 5 minutes due to repeated failed PIN attempts.');
      return;
    }

    if (folder.hasPin && !unlockedFolderIds.includes(folder.id)) {
      setPinTarget(folder);
      setFolderPinInput('');
      setPinError(null);
      return;
    }

    navigate(`/private/${folder.id}`);
  };

  const handleVerifyFolderPin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!pinTarget) return;
    setPinError(null);
    setVerifyingPin(true);

    const res = await verifyFolderPinServerSide(
      pinTarget.id,
      folderPinInput,
      vaultSessionToken
    );
    setVerifyingPin(false);

    if (res.ok) {
      markFolderUnlocked(pinTarget.id, res.folderToken);
      const destId = pinTarget.id;
      setPinTarget(null);
      navigate(`/private/${destId}`);
      return;
    }

    setPinError(res.message);

    if (res.status === 'locked') {
      await triggerThreatCaptureIfPermitted({
        cameraPermission,
        folderId: pinTarget.id,
        folderName: pinTarget.name,
        reason: '3 consecutive failed folder PIN attempts',
      });
      await loadFolders();
    }
  };

  return (
    <div className="space-y-6 animate-fade-slide-up">
      {/* Phase 1 Notice Banner */}
      {phase1WorkspaceMode && !(pinVerified && faceVerified) && (
        <div className="flex flex-col justify-between gap-3 rounded-2xl border border-amber-300/70 bg-amber-50 p-4 text-xs text-amber-950 sm:flex-row sm:items-center dark:border-amber-800/70 dark:bg-amber-950/30 dark:text-amber-200">
          <div className="flex items-start gap-2.5">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
            <p>
              <strong>Phase 1 Workspace Mode:</strong> Firebase Auth verified. Private media
              downloads remain disabled until server-side PIN and biometric verification are active.
            </p>
          </div>
          <button
            type="button"
            onClick={lockVaultSession}
            className="shrink-0 rounded-lg border border-amber-400/60 bg-white/80 px-3 py-1.5 text-xs font-medium text-amber-950 hover:bg-white dark:border-amber-700 dark:bg-zinc-900 dark:text-amber-200"
          >
            Return to Verification Gate
          </button>
        </div>
      )}

      {/* Action Bar */}
      <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
        <div className="relative max-w-sm flex-1">
          <Search className="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-zinc-400" />
          <input
            type="search"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search private folders..."
            className="w-full rounded-xl border border-zinc-200 bg-white py-2.5 pr-4 pl-10 text-xs text-zinc-900 placeholder-zinc-400 focus:border-zinc-900 focus:outline-none dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-100"
          />
        </div>

        <div className="flex items-center gap-2.5">
          <button
            type="button"
            onClick={lockVaultSession}
            className="inline-flex items-center gap-2 rounded-xl border border-zinc-200 bg-white px-3.5 py-2.5 text-xs font-medium text-zinc-700 hover:bg-zinc-100 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-200 dark:hover:bg-zinc-800"
          >
            <Lock className="h-3.5 w-3.5" />
            Lock Vault
          </button>
          <button
            type="button"
            onClick={() => setCreateOpen(true)}
            className="inline-flex items-center gap-2 rounded-xl bg-zinc-900 px-4 py-2.5 text-xs font-medium text-white hover:bg-zinc-800 dark:bg-zinc-100 dark:text-zinc-950 dark:hover:bg-zinc-200"
          >
            <FolderPlus className="h-3.5 w-3.5" />
            New Private Folder
          </button>
        </div>
      </div>

      {/* Mandatory folder rule note */}
      <div className="rounded-xl border border-zinc-200 bg-white px-4 py-3 text-xs text-zinc-600 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-400">
        Private media uploads are permitted strictly inside a selected folder. Select or create a
        folder below to upload or inspect private media.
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
          icon={<FolderLock className="h-6 w-6" />}
          title={searchQuery ? 'No Matching Folders' : 'No Private Folders Yet'}
          description={
            searchQuery
              ? 'No private folders match your current search filter.'
              : 'Create your first private folder to organize sensitive photos and videos.'
          }
          action={
            !searchQuery && (
              <button
                type="button"
                onClick={() => setCreateOpen(true)}
                className="rounded-xl bg-zinc-900 px-4 py-2 text-xs font-medium text-white hover:bg-zinc-800 dark:bg-zinc-100 dark:text-zinc-950"
              >
                Create First Folder
              </button>
            )
          }
        />
      ) : (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {filteredFolders.map((folder) => {
            const lockedSecs = getFolderLockRemainingSeconds(folder);
            return (
              <div
                key={folder.id}
                className="group flex flex-col justify-between rounded-2xl border border-zinc-200 bg-white p-5 transition-all hover:border-zinc-400 dark:border-zinc-800 dark:bg-zinc-900 dark:hover:border-zinc-600"
              >
                <button
                  type="button"
                  onClick={() => handleOpenFolder(folder)}
                  className="text-left"
                >
                  <div className="flex items-start justify-between">
                    <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-zinc-100 text-zinc-700 dark:bg-zinc-800 dark:text-zinc-200">
                      <FolderLock className="h-5 w-5" />
                    </div>
                    <div className="flex items-center gap-1.5">
                      {lockedSecs > 0 && (
                        <span className="inline-flex items-center gap-1 rounded-full bg-red-100 px-2.5 py-0.5 text-[11px] font-medium text-red-700 dark:bg-red-950/50 dark:text-red-300">
                          <Clock className="h-3 w-3" />
                          Locked {formatLockCountdown(lockedSecs)}
                        </span>
                      )}
                      {folder.hasPin && (
                        <span className="inline-flex items-center gap-1 rounded-full border border-zinc-200 bg-zinc-50 px-2 py-0.5 text-[11px] font-medium text-zinc-600 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-300">
                          <KeyRound className="h-3 w-3" />
                          PIN
                        </span>
                      )}
                    </div>
                  </div>
                  <h3 className="mt-4 truncate text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                    {folder.name}
                  </h3>
                  <p className="mt-1 text-[11px] text-zinc-500">
                    Created {formatFirestoreDate(folder.createdAt)}
                  </p>
                </button>

                <div className="mt-4 flex items-center justify-between border-t border-zinc-100 pt-3 dark:border-zinc-800">
                  <button
                    type="button"
                    onClick={() => handleOpenFolder(folder)}
                    className="text-xs font-medium text-zinc-900 hover:underline dark:text-zinc-100"
                  >
                    Open Folder
                  </button>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => {
                        setRenameTarget(folder);
                        setRenameValue(folder.name);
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
            );
          })}
        </div>
      )}

      {/* Create Folder Modal */}
      <Modal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title="Create Private Folder"
        subtitle="Stored securely in Firestore privateFolders collection"
      >
        <form onSubmit={handleCreateFolder} className="space-y-4">
          <div>
            <label
              htmlFor="private-folder-name"
              className="block text-xs font-medium text-zinc-700 dark:text-zinc-300"
            >
              Folder Name
            </label>
            <input
              id="private-folder-name"
              type="text"
              required
              value={newFolderName}
              onChange={(e) => setNewFolderName(e.target.value)}
              placeholder="e.g., Personal Documents, Archive 2026"
              className="mt-1.5 w-full rounded-xl border border-zinc-300 bg-white px-3.5 py-2.5 text-sm text-zinc-900 focus:border-zinc-900 focus:outline-none dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
            />
          </div>

          <label className="flex cursor-pointer items-center gap-2.5">
            <input
              type="checkbox"
              checked={useFolderPin}
              onChange={(e) => setUseFolderPin(e.target.checked)}
              className="h-4 w-4 rounded border-zinc-300"
            />
            <span className="text-xs font-medium text-zinc-700 dark:text-zinc-300">
              Protect this folder with an optional 4-digit PIN
            </span>
          </label>

          {useFolderPin && (
            <div>
              <label
                htmlFor="folder-pin-setup"
                className="block text-xs font-medium text-zinc-700 dark:text-zinc-300"
              >
                Optional 4-Digit Folder PIN
              </label>
              <input
                id="folder-pin-setup"
                type="password"
                inputMode="numeric"
                maxLength={4}
                value={newFolderPin}
                onChange={(e) => setNewFolderPin(e.target.value.replace(/\D/g, '').slice(0, 4))}
                placeholder="••••"
                className="mt-1.5 w-full rounded-xl border border-zinc-300 bg-white px-4 py-2 text-center font-mono text-base tracking-[0.5em] text-zinc-900 focus:border-zinc-900 focus:outline-none dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
              />
              {!vaultSessionToken && (
                <p className="mt-1.5 text-[11px] text-amber-600 dark:text-amber-400">
                  Note: Setting a server-hashed Folder PIN requires an active PIN + biometric
                  Vault session.
                </p>
              )}
            </div>
          )}

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setCreateOpen(false)}
              className="rounded-xl border border-zinc-200 px-4 py-2 text-xs font-medium text-zinc-700 hover:bg-zinc-100 dark:border-zinc-700 dark:text-zinc-300 dark:hover:bg-zinc-800"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={creating}
              className="rounded-xl bg-zinc-900 px-4 py-2 text-xs font-medium text-white hover:bg-zinc-800 disabled:opacity-50 dark:bg-zinc-100 dark:text-zinc-950"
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
        title="Rename Private Folder"
      >
        <form onSubmit={handleRenameFolder} className="space-y-4">
          <input
            type="text"
            required
            value={renameValue}
            onChange={(e) => setRenameValue(e.target.value)}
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
              {renaming ? 'Saving...' : 'Save Name'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Folder PIN Verification / Lockout Modal */}
      <Modal
        open={Boolean(pinTarget)}
        onClose={() => setPinTarget(null)}
        title={lockCountdown > 0 ? 'Folder Locked' : `Unlock "${pinTarget?.name}"`}
        subtitle="Server-enforced 3-attempt PIN verification with 5-minute lockout"
      >
        {pinTarget && lockCountdown > 0 ? (
          <div className="space-y-4 text-center">
            <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-red-100 text-red-700 dark:bg-red-950/60 dark:text-red-300">
              <Clock className="h-6 w-6" />
            </div>
            <p className="text-xs leading-relaxed text-zinc-600 dark:text-zinc-400">
              This folder is locked server-side after 3 failed PIN attempts.
            </p>
            <p className="font-mono text-2xl font-semibold text-zinc-900 dark:text-zinc-100">
              {formatLockCountdown(lockCountdown)}
            </p>
          </div>
        ) : (
          <form onSubmit={handleVerifyFolderPin} className="space-y-4">
            <input
              type="password"
              inputMode="numeric"
              maxLength={4}
              value={folderPinInput}
              onChange={(e) => setFolderPinInput(e.target.value.replace(/\D/g, '').slice(0, 4))}
              placeholder="••••"
              className="w-full rounded-xl border border-zinc-300 bg-white px-4 py-2.5 text-center font-mono text-lg tracking-[0.6em] text-zinc-900 focus:border-zinc-900 focus:outline-none dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
            />
            {pinError && (
              <div className="rounded-xl border border-amber-300/70 bg-amber-50 p-3 text-xs text-amber-900 dark:border-amber-800/70 dark:bg-amber-950/30 dark:text-amber-200">
                {pinError}
              </div>
            )}
            <div className="flex flex-wrap items-center justify-end gap-2">
              <div className="ml-auto flex gap-2">
                <button
                  type="button"
                  onClick={() => setPinTarget(null)}
                  className="rounded-xl border border-zinc-200 px-4 py-2 text-xs font-medium text-zinc-700 dark:border-zinc-700 dark:text-zinc-300"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={verifyingPin}
                  className="rounded-xl bg-zinc-900 px-4 py-2 text-xs font-medium text-white dark:bg-zinc-100 dark:text-zinc-950"
                >
                  {verifyingPin ? 'Verifying...' : 'Unlock'}
                </button>
              </div>
            </div>
          </form>
        )}
      </Modal>
    </div>
  );
}
