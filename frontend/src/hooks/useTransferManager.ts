import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../lib/api';
import {
  ensureFolderPath,
  extractDroppedEntries,
  isInternalDrag,
  type QueuedUploadItem,
} from '../lib/folderUpload';
import {
  deletePendingUpload,
  listPendingUploads,
  savePendingUpload,
  updatePendingUpload,
  type PersistedUpload,
} from '../lib/uploadStore';
import type { FileRecord, Section, TransferItem } from '../lib/types';

interface UseTransferManagerArgs {
  authenticated: boolean;
  accountId: number;
  section: Section;
  folderId: string;
  onRefresh: () => void;
  onToast: (msg: string) => void;
}

interface PendingUploadEntry {
  id: string;
  accountId: number;
  baseParent: string;
  item: QueuedUploadItem;
  displayName: string;
}

const MAX_STREAM_DOWNLOAD_BYTES = 250 * 1024 * 1024; // 250 MiB in-memory blob cap
const UPLOAD_CONCURRENCY = 3; // 3 parallel direct-to-Drive uploads for ~3x faster multi-file/folder batches

function triggerBrowserSave(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

/**
 * Unified, modular Upload & Download Transfer Manager:
 * - Immediate waiting queue for multi-file & folder uploads
 * - Real-time MB/MB progress, speed, and cancel support for uploads & downloads
 * - IndexedDB silent auto-resume across page reloads
 */
export function useTransferManager({
  authenticated,
  accountId,
  section,
  folderId,
  onRefresh,
  onToast,
}: UseTransferManagerArgs) {
  const [transfers, setTransfers] = useState<TransferItem[]>([]);
  const [draggingExternal, setDraggingExternal] = useState(false);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const folderInputRef = useRef<HTMLInputElement>(null);
  const resumeInputRef = useRef<HTMLInputElement>(null);
  const resumingRecordRef = useRef<PersistedUpload | null>(null);
  const pausedUploadsRef = useRef<Map<string, PersistedUpload>>(new Map());
  const uploadQueueRef = useRef<PendingUploadEntry[]>([]);
  const activeWorkersRef = useRef(0);
  const folderCacheRef = useRef<Map<string, Promise<string>>>(new Map());
  const batchStatsRef = useRef({ uploaded: 0, lastName: '' });
  const refreshTimerRef = useRef<number | undefined>(undefined);
  const cancelledIdsRef = useRef<Set<string>>(new Set());
  const controllersRef = useRef<Map<string, AbortController>>(new Map());
  const resumedAccountRef = useRef<number>(0);
  const dragCounter = useRef(0);

  const scheduleRefresh = useCallback(
    (immediate = false) => {
      window.clearTimeout(refreshTimerRef.current);
      if (immediate) {
        onRefresh();
        return;
      }
      refreshTimerRef.current = window.setTimeout(() => onRefresh(), 450);
    },
    [onRefresh]
  );

  const patchTransfer = useCallback((id: string, patch: Partial<TransferItem>) => {
    setTransfers((prev) => prev.map((t) => (t.id === id ? { ...t, ...patch } : t)));
  }, []);

  const runResumableJob = useCallback(
    async (
      rec: PersistedUpload,
      blob: Blob,
      initialStatus: 'active' | 'resuming',
      savePromise?: Promise<void>
    ) => {
      if (cancelledIdsRef.current.has(rec.id)) {
        await (savePromise || Promise.resolve()).then(() => deletePendingUpload(rec.id));
        return false;
      }

      const initPct = rec.size > 0 ? Math.round((rec.offset / rec.size) * 100) : 0;
      const startedAt = Date.now();
      const startOffset = rec.offset;
      let lastPersistAt = 0;

      const ac = new AbortController();
      controllersRef.current.set(rec.id, ac);

      setTransfers((prev) => {
        const exists = prev.some((t) => t.id === rec.id);
        const entry: TransferItem = {
          id: rec.id,
          direction: 'upload',
          name: rec.displayName,
          progress: initPct,
          transferredBytes: rec.offset,
          totalBytes: rec.size,
          status: initialStatus,
          uploadId: rec.uploadId || undefined,
          createdAt: rec.createdAt,
        };
        return exists ? prev.map((t) => (t.id === rec.id ? { ...t, ...entry } : t)) : [entry, ...prev];
      });

      try {
        await api.uploadFileResumable({
          accountId: rec.accountId,
          parentId: rec.parentId,
          file: blob,
          fileName: rec.name,
          mimeType: rec.mimeType,
          existingUploadId: rec.uploadId || undefined,
          signal: ac.signal,
          onSessionReady: (uploadId) => {
            rec.uploadId = uploadId;
            void (savePromise || Promise.resolve()).then(() => updatePendingUpload(rec.id, { uploadId }));
            patchTransfer(rec.id, { uploadId });
          },
          onProgress: (pct, uploadedBytes) => {
            rec.offset = uploadedBytes;
            const now = Date.now();
            if (now - lastPersistAt > 1200 || pct >= 100) {
              lastPersistAt = now;
              void (savePromise || Promise.resolve()).then(() =>
                updatePendingUpload(rec.id, { offset: uploadedBytes })
              );
            }
            const elapsedSec = Math.max(0.2, (now - startedAt) / 1000);
            const deltaBytes = Math.max(0, uploadedBytes - startOffset);
            const speedBps = deltaBytes > 0 ? Math.round(deltaBytes / elapsedSec) : undefined;
            patchTransfer(rec.id, {
              progress: pct,
              transferredBytes: uploadedBytes,
              totalBytes: rec.size,
              speedBps,
              status: 'active',
            });
          },
        });

        controllersRef.current.delete(rec.id);
        // Clean up IndexedDB after any non-blocking initial save finishes (zero race, zero zombie entries)
        void (savePromise || Promise.resolve()).then(() => deletePendingUpload(rec.id));
        pausedUploadsRef.current.delete(rec.id);
        patchTransfer(rec.id, {
          progress: 100,
          transferredBytes: rec.size,
          totalBytes: rec.size,
          speedBps: undefined,
          status: 'done',
          error: undefined,
        });
        scheduleRefresh(false);
        return true;
      } catch (err) {
        controllersRef.current.delete(rec.id);
        if (ac.signal.aborted || cancelledIdsRef.current.has(rec.id)) {
          if (rec.uploadId) await api.cancelUpload(rec.uploadId).catch(() => {});
          await (savePromise || Promise.resolve()).then(() => deletePendingUpload(rec.id));
          setTransfers((prev) => prev.filter((t) => t.id !== rec.id));
          return false;
        }
        const msg = err instanceof Error ? err.message : 'Upload failed';
        patchTransfer(rec.id, { status: 'error', speedBps: undefined, error: msg });
        return false;
      }
    },
    [scheduleRefresh, patchTransfer]
  );

  // Process the waiting upload queue with up to 3 concurrent direct-to-Drive workers
  const drainUploadQueue = useCallback(() => {
    const worker = async () => {
      try {
        while (uploadQueueRef.current.length > 0) {
          const next = uploadQueueRef.current.shift()!;
          if (cancelledIdsRef.current.has(next.id)) {
            setTransfers((prev) => prev.filter((t) => t.id !== next.id));
            continue;
          }
          try {
            const targetParent = await ensureFolderPath(
              next.accountId,
              next.baseParent,
              next.item.relativeDir,
              folderCacheRef.current
            );
            const persisted: PersistedUpload = {
              id: next.id,
              accountId: next.accountId,
              parentId: targetParent,
              name: next.item.file.name,
              displayName: next.displayName,
              mimeType: next.item.file.type || 'application/octet-stream',
              size: next.item.file.size,
              lastModified: next.item.file.lastModified,
              uploadId: '',
              offset: 0,
              file: next.item.file,
              createdAt: Date.now(),
            };
            // Start IndexedDB snapshot in background (0 ms upload startup latency)
            const savePromise = savePendingUpload(persisted);
            const ok = await runResumableJob(persisted, next.item.file, 'active', savePromise);
            if (ok) {
              batchStatsRef.current.uploaded++;
              batchStatsRef.current.lastName = next.item.file.name;
            }
          } catch (err) {
            const msg = err instanceof Error ? err.message : 'Upload failed';
            patchTransfer(next.id, { status: 'error', speedBps: undefined, error: msg });
          }
        }
      } finally {
        activeWorkersRef.current--;
        if (activeWorkersRef.current === 0 && uploadQueueRef.current.length === 0) {
          folderCacheRef.current.clear();
          const { uploaded, lastName } = batchStatsRef.current;
          batchStatsRef.current = { uploaded: 0, lastName: '' };
          if (uploaded > 0) {
            scheduleRefresh(true);
            onToast(uploaded === 1 ? `Uploaded ${lastName}` : `Uploaded ${uploaded} files`);
          }
        }
      }
    };

    while (activeWorkersRef.current < UPLOAD_CONCURRENCY && uploadQueueRef.current.length > 0) {
      activeWorkersRef.current++;
      void worker();
    }
  }, [runResumableJob, patchTransfer, scheduleRefresh, onToast]);

  // Silent Auto-Resume after reload (reads IndexedDB queue + Google Drive byte offset)
  useEffect(() => {
    if (!authenticated || !accountId || resumedAccountRef.current === accountId) return;
    resumedAccountRef.current = accountId;

    void (async () => {
      const pending = await listPendingUploads(accountId);
      if (pending.length === 0) return;

      let resumedCount = 0;
      for (const rec of pending) {
        if (rec.file) {
          const ok = await runResumableJob(rec, rec.file, 'resuming');
          if (ok) resumedCount++;
        } else {
          pausedUploadsRef.current.set(rec.id, rec);
          const pct = rec.size > 0 ? Math.round((rec.offset / rec.size) * 100) : 0;
          setTransfers((prev) => [
            {
              id: rec.id,
              direction: 'upload',
              name: rec.displayName,
              progress: pct,
              transferredBytes: rec.offset,
              totalBytes: rec.size,
              status: 'paused',
              uploadId: rec.uploadId || undefined,
              createdAt: rec.createdAt,
            },
            ...prev.filter((t) => t.id !== rec.id),
          ]);
        }
      }
      if (resumedCount > 0) {
        onToast(resumedCount === 1 ? 'Resumed upload' : `Resumed ${resumedCount} uploads`);
      }
    })();
  }, [authenticated, accountId, runResumableJob, onToast]);

  // Enqueue all selected/dropped files immediately into the Waiting List
  const uploadItems = useCallback(
    (items: QueuedUploadItem[]) => {
      if (items.length === 0 || !accountId) return;
      const baseParent = section === 'drive' ? folderId : 'root';
      const now = Date.now();

      const entries: PendingUploadEntry[] = items.map((item, idx) => {
        const displayName = item.relativeDir ? `${item.relativeDir}/${item.file.name}` : item.file.name;
        return {
          id: `up-${now}-${idx}-${Math.random().toString(36).slice(2, 6)}`,
          accountId,
          baseParent,
          item,
          displayName,
        };
      });

      setTransfers((prev) => [
        ...entries.map<TransferItem>((e) => ({
          id: e.id,
          direction: 'upload',
          name: e.displayName,
          progress: 0,
          transferredBytes: 0,
          totalBytes: e.item.file.size,
          status: 'waiting',
          createdAt: now,
        })),
        ...prev,
      ]);

      uploadQueueRef.current.push(...entries);
      void drainUploadQueue();
    },
    [accountId, folderId, section, drainUploadQueue]
  );

  // Tracked File / Folder(.zip) Download with live MB/MB + speed + cancel
  const startDownload = useCallback(
    async (file: FileRecord) => {
      if (!accountId) return;
      const dlUrl = api.downloadUrl(accountId, file.id);
      const saveName = file.isFolder
        ? `${file.name}.zip`
        : file.mimeType.startsWith('application/vnd.google-apps.') && !file.name.toLowerCase().endsWith('.pdf')
          ? `${file.name}.pdf`
          : file.name;

      // Huge single file (>250 MiB): hand directly to browser download manager to keep RAM low
      if (!file.isFolder && file.size > MAX_STREAM_DOWNLOAD_BYTES) {
        const a = document.createElement('a');
        a.href = dlUrl;
        a.download = saveName;
        document.body.appendChild(a);
        a.click();
        a.remove();
        onToast(`Downloading "${saveName}"`);
        return;
      }

      const id = `dl-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      const ac = new AbortController();
      controllersRef.current.set(id, ac);
      const startedAt = Date.now();

      setTransfers((prev) => [
        {
          id,
          direction: 'download',
          name: saveName,
          progress: 0,
          transferredBytes: 0,
          totalBytes: file.isFolder ? 0 : file.size || 0,
          status: 'active',
          createdAt: startedAt,
        },
        ...prev,
      ]);

      try {
        const res = await fetch(dlUrl, { credentials: 'include', signal: ac.signal });
        if (!res.ok) {
          let msg = `Download failed (${res.status})`;
          try {
            const j = await res.json();
            if (j?.error) msg = j.error;
          } catch {
            // ignore
          }
          throw new Error(msg);
        }

        const headerLen = Number(res.headers.get('Content-Length') || '0');
        const totalBytes = headerLen > 0 ? headerLen : file.isFolder ? 0 : file.size || 0;
        const contentType = res.headers.get('Content-Type') || 'application/octet-stream';

        if (!res.body) {
          const blob = await res.blob();
          triggerBrowserSave(blob, saveName);
          patchTransfer(id, {
            progress: 100,
            transferredBytes: blob.size,
            totalBytes: blob.size,
            speedBps: undefined,
            status: 'done',
          });
          controllersRef.current.delete(id);
          return;
        }

        const reader = res.body.getReader();
        const chunks: BlobPart[] = [];
        let loaded = 0;
        let lastEmit = 0;

        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          if (value) {
            chunks.push(value);
            loaded += value.byteLength;
            const now = Date.now();
            if (now - lastEmit >= 120) {
              lastEmit = now;
              const elapsedSec = Math.max(0.2, (now - startedAt) / 1000);
              const speedBps = Math.round(loaded / elapsedSec);
              const pct = totalBytes > 0 ? Math.min(99, Math.round((loaded / totalBytes) * 100)) : 0;
              patchTransfer(id, {
                progress: pct,
                transferredBytes: loaded,
                totalBytes,
                speedBps,
                status: 'active',
              });
            }
          }
        }

        const blob = new Blob(chunks, { type: contentType });
        triggerBrowserSave(blob, saveName);
        controllersRef.current.delete(id);
        patchTransfer(id, {
          progress: 100,
          transferredBytes: loaded,
          totalBytes: loaded,
          speedBps: undefined,
          status: 'done',
        });
      } catch (err) {
        controllersRef.current.delete(id);
        if (ac.signal.aborted || cancelledIdsRef.current.has(id)) {
          setTransfers((prev) => prev.filter((t) => t.id !== id));
          return;
        }
        const msg = err instanceof Error ? err.message : 'Download failed';
        patchTransfer(id, { status: 'error', speedBps: undefined, error: msg });
      }
    },
    [accountId, onToast, patchTransfer]
  );

  // Full-window external OS file/folder drag & drop (ignores internal Finder drag-to-move)
  useEffect(() => {
    if (!authenticated || !accountId) return;
    const isExternal = (dt: DataTransfer | null) =>
      Boolean(dt) && !isInternalDrag(dt) && Array.from(dt?.types || []).includes('Files');

    const onEnter = (e: DragEvent) => {
      if (!isExternal(e.dataTransfer)) return;
      e.preventDefault();
      dragCounter.current++;
      setDraggingExternal(true);
    };
    const onOver = (e: DragEvent) => {
      if (!isExternal(e.dataTransfer)) return;
      e.preventDefault();
    };
    const onLeave = (e: DragEvent) => {
      if (!isExternal(e.dataTransfer)) return;
      dragCounter.current--;
      if (dragCounter.current <= 0) {
        dragCounter.current = 0;
        setDraggingExternal(false);
      }
    };
    const onDrop = (e: DragEvent) => {
      if (!isExternal(e.dataTransfer)) return;
      e.preventDefault();
      dragCounter.current = 0;
      setDraggingExternal(false);
      if (e.dataTransfer) {
        void extractDroppedEntries(e.dataTransfer).then((queued) => {
          if (queued.length > 0) uploadItems(queued);
        });
      }
    };
    window.addEventListener('dragenter', onEnter);
    window.addEventListener('dragover', onOver);
    window.addEventListener('dragleave', onLeave);
    window.addEventListener('drop', onDrop);
    return () => {
      window.removeEventListener('dragenter', onEnter);
      window.removeEventListener('dragover', onOver);
      window.removeEventListener('dragleave', onLeave);
      window.removeEventListener('drop', onDrop);
    };
  }, [authenticated, accountId, uploadItems]);

  const resumePausedJob = useCallback((jobId: string) => {
    const rec = pausedUploadsRef.current.get(jobId);
    if (!rec) return;
    resumingRecordRef.current = rec;
    resumeInputRef.current?.click();
  }, []);

  const handleResumePickedFile = useCallback(
    (picked: File | undefined) => {
      const rec = resumingRecordRef.current;
      resumingRecordRef.current = null;
      if (!picked || !rec) return;
      if (picked.size !== rec.size) {
        onToast(`Select "${rec.name}" to resume from ${Math.round((rec.offset / rec.size) * 100)}%`);
        return;
      }
      void runResumableJob(rec, picked, 'resuming').then((ok) => {
        if (ok) onToast(`Uploaded ${rec.name}`);
      });
    },
    [runResumableJob, onToast]
  );

  const cancelTransfer = useCallback(async (id: string) => {
    cancelledIdsRef.current.add(id);
    uploadQueueRef.current = uploadQueueRef.current.filter((e) => e.id !== id);
    const ac = controllersRef.current.get(id);
    if (ac) {
      ac.abort();
      controllersRef.current.delete(id);
    }
    const rec = pausedUploadsRef.current.get(id);
    if (rec?.uploadId) {
      await api.cancelUpload(rec.uploadId).catch(() => {});
    }
    pausedUploadsRef.current.delete(id);
    await deletePendingUpload(id);
    setTransfers((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const clearCompleted = useCallback(() => {
    setTransfers((prev) => prev.filter((t) => t.status !== 'done' && t.status !== 'error'));
  }, []);

  const activeCount = transfers.filter((t) => t.status === 'active' || t.status === 'resuming').length;
  const waitingCount = transfers.filter((t) => t.status === 'waiting').length;
  const pausedCount = transfers.filter((t) => t.status === 'paused').length;
  const pendingBadgeCount = activeCount + waitingCount + pausedCount;

  return {
    transfers,
    activeCount,
    waitingCount,
    pausedCount,
    pendingBadgeCount,
    draggingExternal,
    fileInputRef,
    folderInputRef,
    resumeInputRef,
    uploadItems,
    startDownload,
    resumePausedJob,
    handleResumePickedFile,
    cancelTransfer,
    clearCompleted,
  };
}
