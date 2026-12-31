import { useCallback, useRef, type Dispatch, type SetStateAction } from 'react';
import type { FileImports, VaultSession } from './api/vault';
import type { Asset, AssetUpdatePayload } from './types';

interface AssetActions {
  session: VaultSession;
  setAssets: Dispatch<SetStateAction<Asset[]>>;
  setSelectedId: (id: string) => void;
  showToast: (message: string, icon: string, options?: { isError?: boolean; undo?: () => void }) => void;
}

type UndoEntry =
  | { label: 'import'; assets: Asset[] }
  | { label: string; changes: AssetUpdatePayload[] };

function revokeBlobUrls(items: Asset[]) {
  for (const asset of items) {
    if (asset.seedUrl?.startsWith('blob:')) URL.revokeObjectURL(asset.seedUrl);
    if (asset.filePath?.startsWith('blob:') && asset.filePath !== asset.seedUrl) {
      URL.revokeObjectURL(asset.filePath);
    }
  }
}

export function useAssetActions({ session, setAssets, setSelectedId, showToast }: AssetActions) {
  const history = useRef<UndoEntry[]>([]);
  const undoing = useRef(false);
  // Collection names are also the folder keys stored in pending move undos.
  const updateCollectionReferences = useCallback((names: Set<string>, renamedTo?: string) => {
    function update<T extends AssetUpdatePayload>(item: T): T {
      const folder = !!item.folder && names.has(item.folder);
      const group = !!item.collectionGroup && names.has(item.collectionGroup);
      if (!folder && !group) return item;
      if (!renamedTo) return { ...item, folder: '', collectionGroup: '' };
      return {
        ...item,
        folder: folder ? renamedTo : item.folder,
        collectionGroup: group ? renamedTo : item.collectionGroup,
      };
    }
    for (const entry of history.current) {
      if ('changes' in entry) entry.changes = entry.changes.map(update);
    }
    setAssets((prev) => prev.map(update));
  }, [setAssets]);

  const removeAssets = useCallback(async (items: Asset[], emptyTrash = false) => {
    const ids = new Set(items.map((asset) => asset.id));
    const result = emptyTrash ? await session.emptyTrash() : await session.deleteAssets([...ids]);
    setAssets((prev) => prev.filter((asset) => !ids.has(asset.id)));
    // A permanent delete invalidates only the deleted members of earlier batches.
    for (const entry of history.current) {
      if ('assets' in entry) entry.assets = entry.assets.filter((item) => !ids.has(item.id));
      else entry.changes = entry.changes.filter((item) => !ids.has(item.id));
    }
    history.current = history.current.filter((entry) =>
      'assets' in entry ? entry.assets.length > 0 : entry.changes.length > 0
    );
    revokeBlobUrls(items);
    return result.cleanupErrors;
  }, [session, setAssets]);

  // Only apply the fields that committed. Unrelated edits can finish while a batch is saving.
  const applyChanges = useCallback(async (changes: AssetUpdatePayload[]) => {
    await session.updateAssets(changes);
    const patches = new Map(changes.map((change) => [change.id, change]));
    setAssets((prev) => prev.map((item) => {
      const patch = patches.get(item.id);
      return patch ? { ...item, ...patch } : item;
    }));
  }, [session, setAssets]);

  const triggerUndo = useCallback(async () => {
    const entry = history.current.at(-1);
    if (!entry || undoing.current) return;
    undoing.current = true;
    try {
      if ('assets' in entry) {
        const failures = await removeAssets(entry.assets);
        if (failures.length) {
          showToast(`Removed from vault. ${failures[0]}`, 'warning', { isError: true });
          return;
        }
      } else {
        await applyChanges(entry.changes);
        history.current = history.current.filter((item) => item !== entry);
      }
      showToast(`Undid ${entry.label}`, 'arrow-counter-clockwise');
    } catch {
      showToast(`Could not undo ${entry.label}`, 'x', { isError: true });
    } finally {
      undoing.current = false;
    }
  }, [applyChanges, removeAssets, showToast]);

  const remember = useCallback((entry: UndoEntry) => {
    history.current = [...history.current.slice(-19), entry];
    return triggerUndo;
  }, [triggerUndo]);

  const finishImport = useCallback(({ results, errors }: FileImports) => {
    const inserted = new Map<string, Asset>();
    for (const { asset, duplicate } of results) {
      if (!duplicate) inserted.set(asset.id, asset);
    }
    const added = [...inserted.values()];
    if (!added.length) {
      if (results.length) setSelectedId(results[0].asset.id);
      if (errors.length) showToast(errors[0], 'x', { isError: true });
      else if (results.length) showToast('Already in your vault', 'check');
      return;
    }
    setAssets((prev) => [...added, ...prev.filter((asset) => !inserted.has(asset.id))]);
    setSelectedId(added[0].id);
    const undo = remember({ label: 'import', assets: added });
    const message = added.length === 1 ? `Saved ${added[0].title}` : `Saved ${added.length} assets`;
    if (errors.length) {
      showToast(`${message}. ${errors.length} failed. ${errors[0]}`, 'warning', { isError: true, undo });
    } else {
      showToast(message, 'check', { undo });
    }
  }, [remember, setAssets, setSelectedId, showToast]);

  return { history, triggerUndo, remember, finishImport, removeAssets, applyChanges, updateCollectionReferences };
}
