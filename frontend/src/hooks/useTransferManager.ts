import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../lib/api';
import { playDrop, playError, playSuccess } from '../lib/sounds';
import {
  ensureFolderPath,
  extractDroppedEntries,
  isInternalDrag,
  pickFolderWithHandles,
  type FSDirHandleLike,
  type FSFileHandleLike,
  type FSHandleLike,
  type QueuedUploadItem,
} from '../lib/folderUpload';
import {
  clearTransferLog,
  deleteTransferLogEntry,
  isTerminalTransferStatus,
  loadTransferLog,
  upsertTransferLog,
} from '../lib/transferLog';
import {
  deletePendingUpload,
  deletePendingUploadsBatch,
  getPendingUpload,
  listPendingUploads,
  savePendingUpload,
  savePendingUploadsBatch,
  updatePendingUpload,
  type PersistedUpload,
} from '../lib/uploadStore';
import type {
  ConflictResolution,
  FileRecord,
  Section,
  TransferItem,
  UploadConflict,
} from '../lib/types';

interface UseTransferManagerArgs {
  authenticated: boolean;
  accountId: number;
  section: Section;
  folderId: string;
  onRefresh: () => void;
  onToast: (msg: string) => void;
}

export interface PendingUploadConflict {
  accountId: number;
  baseParent: string;
  items: QueuedUploadItem[];
  conflicts: UploadConflict[];
}

export interface BatchProgress {
  transferredBytes: number;
  totalBytes: number;
  speedBps: number;
  etaSeconds: number | null;
}

export interface PreparingStatus {
  phase: 'scanning' | 'checking';
  count: number;
}

interface PendingUploadEntry {
  id: string;
  accountId: number;
  baseParent: string;
  relativeDir: string;
  file?: File;
  fileHandle?: FSFileHandleLike;
  rootDirHandle?: FSDirHandleLike;
  fileName: string;
  mimeType: string;
  fileSize: number;
  lastModified: number;
  displayName: string;
  replaceFileId?: string;
  existingUploadId?: string;
  existingOffset?: number;
}

const MAX_STREAM_DOWNLOAD_BYTES = 250 * 1024 * 1024; // 250 MiB in-memory blob cap
const MIN_UPLOAD_CONCURRENCY = 3; // Floor when backing off on Google Drive 429/503 rate limits
const MAX_UPLOAD_CONCURRENCY = 10; // Dynamic ceiling: up to 10 parallel direct-to-Drive uploads
const MAX_HEAVY_CONCURRENCY = 4; // Cap large files (>= 25 MiB) to 4 concurrent slots for stable bandwidth & RAM
const HEAVY_FILE_BYTES = 25 * 1024 * 1024;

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

function splitFileName(name: string): { stem: string; ext: string } {
  const dot = name.lastIndexOf('.');
  if (dot <= 0) return { stem: name, ext: '' };
  return { stem: name.slice(0, dot), ext: name.slice(dot) };
}

function buildKeepBothName(name: string, usedKeys: Set<string>, dirPrefix: string): string {
  const { stem, ext } = splitFileName(name);
  let n = 2;
  while (n < 10_000) {
    const candidate = `${stem} (${n})${ext}`;
    const key = `${dirPrefix}/${candidate}`;
    if (!usedKeys.has(key)) {
      usedKeys.add(key);
      return candidate;
    }
    n++;
  }
  return `${stem} (${Date.now()})${ext}`;
}

/**
 * Unified, modular Upload & Download Transfer Manager:
 * - Smart pre-upload duplicate detection (Skip / Replace / Keep Both)
 * - Immediate waiting queue for multi-file & folder uploads (3x parallel direct-to-Drive)
 * - Real-time MB/MB progress, speed, and cancel support for uploads & downloads
 * - IndexedDB silent auto-resume across page reloads
 * - Persistent Failed / Completed / Skipped history logs (log-only deletion; never touches Drive files)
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
  const [batchProgress, setBatchProgress] = useState<BatchProgress | null>(null);
  const [preparing, setPreparing] = useState<PreparingStatus | null>(null);
  const [draggingExternal, setDraggingExternal] = useState(false);
  const [pendingConflict, setPendingConflict] = useState<PendingUploadConflict | null>(null);

  const accountIdRef = useRef(accountId);
  accountIdRef.current = accountId;
  const transfersRef = useRef<TransferItem[]>(transfers);
  transfersRef.current = transfers;
  const pendingConflictRef = useRef<PendingUploadConflict | null>(pendingConflict);
  pendingConflictRef.current = pendingConflict;
  const batchCompletedBytesRef = useRef(0);
  const intakeChainRef = useRef<Promise<void>>(Promise.resolve());

  const fileInputRef = useRef<HTMLInputElement>(null);
  const folderInputRef = useRef<HTMLInputElement>(null);
  const resumeInputRef = useRef<HTMLInputElement>(null);
  const resumingRecordRef = useRef<PersistedUpload | null>(null);
  const pausedUploadsRef = useRef<Map<string, PersistedUpload>>(new Map());
  const failedUploadsRef = useRef<Map<string, PendingUploadEntry>>(new Map());
  const savePromisesRef = useRef<Map<string, Promise<void>>>(new Map());
  const inFlightKeysRef = useRef<Map<string, string>>(new Map());
  const uploadQueueRef = useRef<PendingUploadEntry[]>([]);
  const conflictQueueRef = useRef<PendingUploadConflict[]>([]);
  const activeWorkersRef = useRef(0);
  const heavyWorkersRef = useRef(0);
  const dynamicLimitRef = useRef(MAX_UPLOAD_CONCURRENCY);
  const consecutiveOkRef = useRef(0);
  const lastBackoffAtRef = useRef(0);
  const folderCacheRef = useRef<Map<string, Promise<string>>>(new Map());
  const batchStatsRef = useRef({ uploaded: 0, failed: 0, lastName: '' });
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
      refreshTimerRef.current = window.setTimeout(() => onRefresh(), 1500);
    },
    [onRefresh]
  );

  const patchTransfer = useCallback(
    (id: string, patch: Partial<TransferItem>, persistForAccount?: number) => {
      setTransfers((prev) =>
        prev.map((t) => {
          if (t.id !== id) return t;
          const next: TransferItem = { ...t, ...patch };
          if (persistForAccount && isTerminalTransferStatus(next.status)) {
            upsertTransferLog(persistForAccount, next);
          }
          return next;
        })
      );
    },
    []
  );

  // Load saved transfer logs (Failed / Completed / Skipped) whenever the active account changes
  useEffect(() => {
    if (!authenticated || !accountId) {
      setTransfers([]);
      return;
    }
    const saved = loadTransferLog(accountId);
    setTransfers((prev) => {
      const live = prev.filter((t) => !isTerminalTransferStatus(t.status));
      const liveIds = new Set(live.map((t) => t.id));
      return [...live, ...saved.filter((s) => !liveIds.has(s.id))];
    });
  }, [authenticated, accountId]);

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
      let smoothSpeed = 0;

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
          onRateLimited: () => {
            const now = Date.now();
            if (now - lastBackoffAtRef.current < 1500) return;
            lastBackoffAtRef.current = now;
            consecutiveOkRef.current = 0;
            dynamicLimitRef.current = Math.max(
              MIN_UPLOAD_CONCURRENCY,
              Math.floor(dynamicLimitRef.current * 0.6)
            );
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
            const elapsedSec = Math.max(0.4, (now - startedAt) / 1000);
            const deltaBytes = Math.max(0, uploadedBytes - startOffset);
            const avgBps = deltaBytes > 0 ? deltaBytes / elapsedSec : 0;
            if (avgBps > 0) {
              smoothSpeed = smoothSpeed > 0 ? 0.75 * smoothSpeed + 0.25 * avgBps : avgBps;
            }
            const speedBps = smoothSpeed > 0 ? Math.round(smoothSpeed) : undefined;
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
        savePromisesRef.current.delete(rec.id);
        void (savePromise || Promise.resolve()).then(() => deletePendingUpload(rec.id));
        pausedUploadsRef.current.delete(rec.id);
        failedUploadsRef.current.delete(rec.id);
        batchCompletedBytesRef.current += rec.size;
        patchTransfer(
          rec.id,
          {
            progress: 100,
            transferredBytes: rec.size,
            totalBytes: rec.size,
            speedBps: undefined,
            status: 'done',
            error: undefined,
            finishedAt: Date.now(),
          },
          rec.accountId
        );
        scheduleRefresh(false);
        return true;
      } catch (err) {
        controllersRef.current.delete(rec.id);
        if (ac.signal.aborted || cancelledIdsRef.current.has(rec.id)) {
          if (rec.uploadId) await api.cancelUpload(rec.uploadId).catch(() => {});
          savePromisesRef.current.delete(rec.id);
          await (savePromise || Promise.resolve()).then(() => deletePendingUpload(rec.id));
          failedUploadsRef.current.delete(rec.id);
          setTransfers((prev) => prev.filter((t) => t.id !== rec.id));
          return false;
        }
        const msg = err instanceof Error ? err.message : 'Upload failed';
        // Keep cached blob in IndexedDB marked as failed so 1-click Retry works even after reload
        void (savePromise || Promise.resolve()).then(() =>
          updatePendingUpload(rec.id, { failed: true, uploadId: rec.uploadId, offset: rec.offset })
        );
        const existingFailed = failedUploadsRef.current.get(rec.id);
        if (existingFailed) {
          existingFailed.existingUploadId = rec.uploadId || existingFailed.existingUploadId;
          existingFailed.existingOffset = rec.offset;
        } else if (blob instanceof File || rec.fileHandle) {
          failedUploadsRef.current.set(rec.id, {
            id: rec.id,
            accountId: rec.accountId,
            baseParent: rec.parentId,
            relativeDir: rec.relativeDir || '',
            file: blob instanceof File ? blob : undefined,
            fileHandle: rec.fileHandle,
            rootDirHandle: rec.rootDirHandle,
            fileName: rec.name,
            mimeType: rec.mimeType,
            fileSize: rec.size,
            lastModified: rec.lastModified,
            displayName: rec.displayName,
            existingUploadId: rec.uploadId || undefined,
            existingOffset: rec.offset,
          });
        }
        patchTransfer(
          rec.id,
          {
            status: 'error',
            speedBps: undefined,
            error: msg,
            finishedAt: Date.now(),
          },
          rec.accountId
        );
        return false;
      }
    },
    [scheduleRefresh, patchTransfer]
  );

  // Process waiting queue with adaptive concurrency: up to 6x for normal files, max 3x for large files (>= 25 MiB)
  const drainUploadQueue = useCallback(() => {
    const worker = async () => {
      try {
        while (uploadQueueRef.current.length > 0) {
          if (activeWorkersRef.current > dynamicLimitRef.current) break;
          let pickIdx = 0;
          if (heavyWorkersRef.current >= MAX_HEAVY_CONCURRENCY) {
            pickIdx = uploadQueueRef.current.findIndex((e) => e.fileSize < HEAVY_FILE_BYTES);
            if (pickIdx === -1) break;
          }
          const [next] = uploadQueueRef.current.splice(pickIdx, 1);
          if (cancelledIdsRef.current.has(next.id)) {
            setTransfers((prev) => prev.filter((t) => t.id !== next.id));
            continue;
          }
          const isHeavy = next.fileSize >= HEAVY_FILE_BYTES;
          if (isHeavy) heavyWorkersRef.current++;
          inFlightKeysRef.current.set(next.id, `${next.accountId}|${next.baseParent}|${next.displayName}`);
          try {
            // Keep reference in memory so 1-click Retry works even for huge files
            failedUploadsRef.current.set(next.id, next);

            let resolvedFile = next.file;
            if (!resolvedFile && next.fileHandle) {
              resolvedFile = await next.fileHandle.getFile();
              next.file = resolvedFile;
            }
            if (!resolvedFile) {
              throw new Error('File handle expired — drop file again to upload');
            }

            const targetParent = await ensureFolderPath(
              next.accountId,
              next.baseParent,
              next.relativeDir,
              folderCacheRef.current
            );

            // Replace mode: safely move conflicting old Drive file to Trash before uploading replacement
            if (next.replaceFileId) {
              await api.updateFile(next.accountId, next.replaceFileId, { trashed: true }).catch(() => {});
              next.replaceFileId = undefined;
            }

            const persisted: PersistedUpload = {
              id: next.id,
              accountId: next.accountId,
              parentId: targetParent,
              relativeDir: '',
              name: resolvedFile.name || next.fileName,
              displayName: next.displayName,
              mimeType: resolvedFile.type || next.mimeType || 'application/octet-stream',
              size: resolvedFile.size,
              lastModified: resolvedFile.lastModified || next.lastModified,
              uploadId: next.existingUploadId || '',
              offset: next.existingOffset || 0,
              file: resolvedFile,
              fileHandle: next.fileHandle,
              rootDirHandle: next.rootDirHandle,
              failed: false,
              createdAt: Date.now(),
            };
            // Chain off any batch IndexedDB write already in flight, or save if retried
            const priorSave = savePromisesRef.current.get(next.id);
            const savePromise = priorSave
              ? priorSave.then(() =>
                  updatePendingUpload(next.id, {
                    parentId: targetParent,
                    relativeDir: '',
                    replaceFileId: undefined,
                    failed: false,
                  })
                )
              : savePendingUpload(persisted);
            const ok = await runResumableJob(
              persisted,
              resolvedFile,
              next.existingUploadId ? 'resuming' : 'active',
              savePromise
            );
            if (ok) {
              batchStatsRef.current.uploaded++;
              batchStatsRef.current.lastName = resolvedFile.name;
              // AIMD additive ramp-up: smoothly climb back toward 10x after any rate-limit dip
              if (dynamicLimitRef.current < MAX_UPLOAD_CONCURRENCY) {
                consecutiveOkRef.current++;
                if (consecutiveOkRef.current >= 6) {
                  consecutiveOkRef.current = 0;
                  dynamicLimitRef.current = Math.min(MAX_UPLOAD_CONCURRENCY, dynamicLimitRef.current + 1);
                  if (activeWorkersRef.current < dynamicLimitRef.current && uploadQueueRef.current.length > 0) {
                    activeWorkersRef.current++;
                    void worker();
                  }
                }
              }
            } else if (!cancelledIdsRef.current.has(next.id)) {
              batchStatsRef.current.failed++;
            }
          } catch (err) {
            const msg = err instanceof Error ? err.message : 'Upload failed';
            batchStatsRef.current.failed++;
            patchTransfer(
              next.id,
              {
                status: 'error',
                speedBps: undefined,
                error: msg,
                finishedAt: Date.now(),
              },
              next.accountId
            );
          } finally {
            inFlightKeysRef.current.delete(next.id);
            if (isHeavy) heavyWorkersRef.current--;
          }
        }
      } finally {
        activeWorkersRef.current--;
        if (activeWorkersRef.current === 0 && uploadQueueRef.current.length === 0) {
          folderCacheRef.current.clear();
          dynamicLimitRef.current = MAX_UPLOAD_CONCURRENCY;
          consecutiveOkRef.current = 0;
          const { uploaded, failed, lastName } = batchStatsRef.current;
          batchStatsRef.current = { uploaded: 0, failed: 0, lastName: '' };
          if (uploaded > 0 && failed > 0) {
            scheduleRefresh(true);
            playSuccess();
            onToast(`Uploaded ${uploaded} files · ${failed} failed`);
          } else if (uploaded > 0) {
            scheduleRefresh(true);
            playSuccess();
            onToast(uploaded === 1 ? `Uploaded ${lastName}` : `Uploaded ${uploaded} files`);
          } else if (failed > 0) {
            playError();
            onToast(failed === 1 ? 'Upload failed' : `${failed} uploads failed`);
          }
        }
      }
    };

    while (activeWorkersRef.current < dynamicLimitRef.current && uploadQueueRef.current.length > 0) {
      activeWorkersRef.current++;
      void worker();
    }
  }, [runResumableJob, patchTransfer, scheduleRefresh, onToast]);

  // Silent Auto-Resume after reload: restores BOTH active & waiting uploads straight into the 6x parallel queue
  useEffect(() => {
    if (!authenticated || !accountId || resumedAccountRef.current === accountId) return;
    resumedAccountRef.current = accountId;

    void (async () => {
      const pending = await listPendingUploads(accountId);
      if (pending.length === 0) return;

      const autoEntries: PendingUploadEntry[] = [];
      const restoredTransfers: TransferItem[] = [];
      const permCache = new Map<FSHandleLike, boolean>();

      const hasGrantedRead = async (rec: PersistedUpload): Promise<boolean> => {
        const permTarget: FSHandleLike | undefined = rec.rootDirHandle || rec.fileHandle;
        if (!permTarget) return false;
        const cached = permCache.get(permTarget);
        if (cached !== undefined) return cached;
        let granted = false;
        try {
          if (typeof permTarget.queryPermission === 'function') {
            granted = (await permTarget.queryPermission({ mode: 'read' })) === 'granted';
          }
        } catch {
          granted = false;
        }
        permCache.set(permTarget, granted);
        return granted;
      };

      for (const rec of pending) {
        if (rec.file) {
          const fileObj =
            rec.file instanceof File
              ? rec.file
              : new File([rec.file], rec.name, {
                  type: rec.mimeType || 'application/octet-stream',
                  lastModified: rec.lastModified || rec.createdAt,
                });
          const entry: PendingUploadEntry = {
            id: rec.id,
            accountId: rec.accountId,
            baseParent: rec.parentId,
            relativeDir: rec.relativeDir || '',
            file: fileObj,
            fileHandle: rec.fileHandle,
            rootDirHandle: rec.rootDirHandle,
            fileName: rec.name,
            mimeType: rec.mimeType || 'application/octet-stream',
            fileSize: rec.size,
            lastModified: rec.lastModified || rec.createdAt,
            displayName: rec.displayName,
            replaceFileId: rec.replaceFileId,
            existingUploadId: rec.uploadId || undefined,
            existingOffset: rec.offset || 0,
          };
          autoEntries.push(entry);
          savePromisesRef.current.set(rec.id, Promise.resolve());
          const pct = rec.size > 0 ? Math.round((rec.offset / rec.size) * 100) : 0;
          restoredTransfers.push({
            id: rec.id,
            direction: 'upload',
            name: rec.displayName,
            progress: pct,
            transferredBytes: rec.offset || 0,
            totalBytes: rec.size,
            status: 'waiting',
            uploadId: rec.uploadId || undefined,
            createdAt: rec.createdAt,
          });
        } else if (rec.fileHandle && (await hasGrantedRead(rec))) {
          const entry: PendingUploadEntry = {
            id: rec.id,
            accountId: rec.accountId,
            baseParent: rec.parentId,
            relativeDir: rec.relativeDir || '',
            fileHandle: rec.fileHandle,
            rootDirHandle: rec.rootDirHandle,
            fileName: rec.name,
            mimeType: rec.mimeType || 'application/octet-stream',
            fileSize: rec.size,
            lastModified: rec.lastModified || rec.createdAt,
            displayName: rec.displayName,
            replaceFileId: rec.replaceFileId,
            existingUploadId: rec.uploadId || undefined,
            existingOffset: rec.offset || 0,
          };
          autoEntries.push(entry);
          savePromisesRef.current.set(rec.id, Promise.resolve());
          const pct = rec.size > 0 ? Math.round((rec.offset / rec.size) * 100) : 0;
          restoredTransfers.push({
            id: rec.id,
            direction: 'upload',
            name: rec.displayName,
            progress: pct,
            transferredBytes: rec.offset || 0,
            totalBytes: rec.size,
            status: 'waiting',
            uploadId: rec.uploadId || undefined,
            createdAt: rec.createdAt,
          });
        } else {
          pausedUploadsRef.current.set(rec.id, rec);
          const pct = rec.size > 0 ? Math.round((rec.offset / rec.size) * 100) : 0;
          restoredTransfers.push({
            id: rec.id,
            direction: 'upload',
            name: rec.displayName,
            progress: pct,
            transferredBytes: rec.offset || 0,
            totalBytes: rec.size,
            status: 'paused',
            uploadId: rec.uploadId || undefined,
            createdAt: rec.createdAt,
          });
        }
      }

      if (restoredTransfers.length > 0) {
        const restoredIds = new Set(restoredTransfers.map((t) => t.id));
        setTransfers((prev) => [
          ...restoredTransfers,
          ...prev.filter((t) => !restoredIds.has(t.id)),
        ]);
      }

      if (autoEntries.length > 0) {
        uploadQueueRef.current.push(...autoEntries);
        drainUploadQueue();
        onToast(
          autoEntries.length === 1
            ? `Resuming "${autoEntries[0].displayName}"`
            : `Resuming ${autoEntries.length} queued uploads`
        );
      }
    })();
  }, [authenticated, accountId, drainUploadQueue, onToast]);

  const enqueueUploadEntries = useCallback(
    (entries: PendingUploadEntry[]) => {
      if (entries.length === 0) return;
      const now = Date.now();
      setTransfers((prev) => [
        ...entries.map<TransferItem>((e) => ({
          id: e.id,
          direction: 'upload',
          name: e.displayName,
          progress: 0,
          transferredBytes: 0,
          totalBytes: e.fileSize,
          status: 'waiting',
          createdAt: now,
        })),
        ...prev,
      ]);

      // Persist EVERY waiting item (even 8,000+ files) in ONE fast IndexedDB transaction
      const batchRecords: PersistedUpload[] = entries.map((e, idx) => ({
        id: e.id,
        accountId: e.accountId,
        parentId: e.baseParent,
        relativeDir: e.relativeDir,
        replaceFileId: e.replaceFileId,
        name: e.fileName,
        displayName: e.displayName,
        mimeType: e.mimeType || 'application/octet-stream',
        size: e.fileSize,
        lastModified: e.lastModified,
        uploadId: e.existingUploadId || '',
        offset: e.existingOffset || 0,
        file: e.file,
        fileHandle: e.fileHandle,
        rootDirHandle: e.rootDirHandle,
        failed: false,
        createdAt: now + idx,
      }));
      const batchSavePromise = savePendingUploadsBatch(batchRecords);
      for (const e of entries) {
        savePromisesRef.current.set(e.id, batchSavePromise);
      }

      uploadQueueRef.current.push(...entries);
      void drainUploadQueue();
    },
    [drainUploadQueue]
  );

  const toPendingEntry = (
    id: string,
    targetAccountId: number,
    baseParent: string,
    item: QueuedUploadItem,
    replaceFileId?: string
  ): PendingUploadEntry => ({
    id,
    accountId: targetAccountId,
    baseParent,
    relativeDir: item.relativeDir,
    file: item.file,
    fileHandle: item.fileHandle,
    rootDirHandle: item.rootDirHandle,
    fileName: item.file.name,
    mimeType: item.file.type || 'application/octet-stream',
    fileSize: item.file.size,
    lastModified: item.file.lastModified,
    displayName: item.relativeDir ? `${item.relativeDir}/${item.file.name}` : item.file.name,
    replaceFileId,
  });

  // Check for existing files before queuing uploads; deduplicates against live queue + pending conflict modals
  const uploadItems = useCallback(
    async (items: QueuedUploadItem[]) => {
      if (items.length === 0 || !accountId) return;
      const baseParent = section === 'drive' ? folderId : 'root';

      // 1. Deduplicate against active, waiting, AND currently-open conflict modals (prevents double-drop duplicates!)
      const liveKeys = new Set<string>(inFlightKeysRef.current.values());
      for (const q of uploadQueueRef.current) {
        liveKeys.add(`${q.accountId}|${q.baseParent}|${q.displayName}`);
      }
      const pendingBatches = [
        ...(pendingConflictRef.current ? [pendingConflictRef.current] : []),
        ...conflictQueueRef.current,
      ];
      for (const b of pendingBatches) {
        for (const bi of b.items) {
          const dn = bi.relativeDir ? `${bi.relativeDir}/${bi.file.name}` : bi.file.name;
          liveKeys.add(`${b.accountId}|${b.baseParent}|${dn}`);
        }
      }

      // If re-dropping items that are sitting in Paused, cleanly replace the stale Paused entries
      const pausedByKey = new Map<string, string>();
      for (const [pid, rec] of pausedUploadsRef.current.entries()) {
        pausedByKey.set(`${rec.accountId}|${rec.parentId}|${rec.displayName}`, pid);
      }

      const filteredItems: QueuedUploadItem[] = [];
      const stalePausedIds: string[] = [];
      let alreadyQueuedCount = 0;

      for (const it of items) {
        const displayName = it.relativeDir ? `${it.relativeDir}/${it.file.name}` : it.file.name;
        const key = `${accountId}|${baseParent}|${displayName}`;
        if (liveKeys.has(key)) {
          alreadyQueuedCount++;
          continue;
        }
        liveKeys.add(key);
        const pausedId = pausedByKey.get(key);
        if (pausedId) {
          stalePausedIds.push(pausedId);
          pausedByKey.delete(key);
        }
        filteredItems.push(it);
      }

      if (stalePausedIds.length > 0) {
        const staleSet = new Set(stalePausedIds);
        for (const id of stalePausedIds) {
          pausedUploadsRef.current.delete(id);
          savePromisesRef.current.delete(id);
        }
        void deletePendingUploadsBatch(stalePausedIds);
        setTransfers((prev) => prev.filter((t) => !staleSet.has(t.id)));
      }

      if (filteredItems.length === 0) {
        onToast(
          alreadyQueuedCount === 1
            ? 'File is already in upload queue'
            : `Already in upload queue (${alreadyQueuedCount.toLocaleString()} files)`
        );
        return;
      }

      if (alreadyQueuedCount > 0) {
        onToast(
          `Skipped ${alreadyQueuedCount.toLocaleString()} already queued · checking ${filteredItems.length.toLocaleString()} new`
        );
      }

      setPreparing({ phase: 'checking', count: filteredItems.length });
      let conflicts: UploadConflict[] = [];
      try {
        const check = await api.checkUploadConflicts(
          accountId,
          baseParent,
          filteredItems.map((it) => ({
            relativeDir: it.relativeDir,
            name: it.file.name,
            size: it.file.size,
          }))
        );
        conflicts = check.conflicts || [];
      } catch {
        // Fail open if index check fails so uploads are never blocked
        conflicts = [];
      } finally {
        setPreparing(null);
      }

      if (conflicts.length > 0) {
        const batch: PendingUploadConflict = { accountId, baseParent, items: filteredItems, conflicts };
        setPendingConflict((curr) => {
          if (curr) {
            conflictQueueRef.current.push(batch);
            return curr;
          }
          pendingConflictRef.current = batch;
          return batch;
        });
        return;
      }

      const now = Date.now();
      const entries: PendingUploadEntry[] = filteredItems.map((item, idx) =>
        toPendingEntry(
          `up-${now}-${idx}-${Math.random().toString(36).slice(2, 6)}`,
          accountId,
          baseParent,
          item
        )
      );
      enqueueUploadEntries(entries);
    },
    [accountId, folderId, section, enqueueUploadEntries, onToast]
  );

  const popNextConflict = useCallback(() => {
    const next = conflictQueueRef.current.shift() || null;
    setPendingConflict(next);
  }, []);

  const resolveConflict = useCallback(
    (mode: ConflictResolution) => {
      if (!pendingConflict) return;
      const { accountId: targetAccountId, baseParent, items, conflicts } = pendingConflict;
      const conflictByIdx = new Map<number, UploadConflict>();
      for (const c of conflicts) conflictByIdx.set(c.index, c);

      const now = Date.now();
      const entries: PendingUploadEntry[] = [];
      const skippedLogs: TransferItem[] = [];

      if (mode === 'skip') {
        items.forEach((item, idx) => {
          const displayName = item.relativeDir ? `${item.relativeDir}/${item.file.name}` : item.file.name;
          if (conflictByIdx.has(idx)) {
            const logItem: TransferItem = {
              id: `skip-${now}-${idx}-${Math.random().toString(36).slice(2, 6)}`,
              direction: 'upload',
              name: displayName,
              progress: 100,
              transferredBytes: item.file.size,
              totalBytes: item.file.size,
              status: 'skipped',
              createdAt: now,
              finishedAt: now,
            };
            skippedLogs.push(logItem);
            upsertTransferLog(targetAccountId, logItem);
          } else {
            entries.push(
              toPendingEntry(
                `up-${now}-${idx}-${Math.random().toString(36).slice(2, 6)}`,
                targetAccountId,
                baseParent,
                item
              )
            );
          }
        });

        if (skippedLogs.length > 0) {
          setTransfers((prev) => [...skippedLogs, ...prev]);
        }
        if (entries.length === 0) {
          onToast(
            skippedLogs.length === 1
              ? `Skipped "${skippedLogs[0].name}"`
              : `Skipped ${skippedLogs.length} existing files`
          );
        } else {
          onToast(`Skipping ${skippedLogs.length} existing · uploading ${entries.length} new`);
          enqueueUploadEntries(entries);
        }
      } else if (mode === 'replace') {
        items.forEach((item, idx) => {
          const c = conflictByIdx.get(idx);
          entries.push(
            toPendingEntry(
              `up-${now}-${idx}-${Math.random().toString(36).slice(2, 6)}`,
              targetAccountId,
              baseParent,
              item,
              c?.existingFileId
            )
          );
        });
        enqueueUploadEntries(entries);
      } else {
        // keep_both: auto-suffix conflicting filenames cleanly e.g. photo (2).jpg
        const usedKeys = new Set<string>(
          items.map((it) => `${it.relativeDir}/${it.file.name}`)
        );
        items.forEach((item, idx) => {
          let finalItem = item;
          if (conflictByIdx.has(idx)) {
            const newName = buildKeepBothName(item.file.name, usedKeys, item.relativeDir);
            const renamed = new File([item.file], newName, {
              type: item.file.type,
              lastModified: item.file.lastModified,
            });
            finalItem = { ...item, file: renamed };
          }
          entries.push(
            toPendingEntry(
              `up-${now}-${idx}-${Math.random().toString(36).slice(2, 6)}`,
              targetAccountId,
              baseParent,
              finalItem
            )
          );
        });
        enqueueUploadEntries(entries);
      }

      popNextConflict();
    },
    [pendingConflict, enqueueUploadEntries, onToast, popNextConflict]
  );

  const cancelConflict = useCallback(() => {
    popNextConflict();
  }, [popNextConflict]);

  // Tracked File / Folder(.zip) Download with live MB/MB + speed + cancel
  const startDownload = useCallback(
    async (file: FileRecord) => {
      if (!accountId) return;
      const targetAccountId = accountId;
      const dlUrl = api.downloadUrl(targetAccountId, file.id);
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
          patchTransfer(
            id,
            {
              progress: 100,
              transferredBytes: blob.size,
              totalBytes: blob.size,
              speedBps: undefined,
              status: 'done',
              finishedAt: Date.now(),
            },
            targetAccountId
          );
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
        patchTransfer(
          id,
          {
            progress: 100,
            transferredBytes: loaded,
            totalBytes: loaded,
            speedBps: undefined,
            status: 'done',
            finishedAt: Date.now(),
          },
          targetAccountId
        );
      } catch (err) {
        controllersRef.current.delete(id);
        if (ac.signal.aborted || cancelledIdsRef.current.has(id)) {
          setTransfers((prev) => prev.filter((t) => t.id !== id));
          return;
        }
        const msg = err instanceof Error ? err.message : 'Download failed';
        patchTransfer(
          id,
          {
            status: 'error',
            speedBps: undefined,
            error: msg,
            finishedAt: Date.now(),
          },
          targetAccountId
        );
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
        // Immediately show scanning feedback so user never thinks a 7,000-file drop didn't register
        setPreparing({ phase: 'scanning', count: 0 });
        playDrop();
        const scanPromise = extractDroppedEntries(e.dataTransfer, (count) => {
          setPreparing({ phase: 'scanning', count });
        });
        // Serialize intake so back-to-back drops always deduplicate cleanly against the first drop
        intakeChainRef.current = intakeChainRef.current.then(async () => {
          try {
            const queued = await scanPromise;
            if (queued.length > 0) {
              await uploadItems(queued);
            } else {
              setPreparing(null);
            }
          } catch {
            setPreparing(null);
          }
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

  const resumePausedJob = useCallback(
    async (jobId: string) => {
      const rec = pausedUploadsRef.current.get(jobId);
      if (!rec) return;

      // 1-click handle resume (no file picker needed!) when FileSystemHandle was saved
      if (rec.fileHandle) {
        const permTarget: FSHandleLike = rec.rootDirHandle || rec.fileHandle;
        try {
          if (typeof permTarget.requestPermission === 'function') {
            const res = await permTarget.requestPermission({ mode: 'read' });
            if (res !== 'granted') {
              onToast('Permission required to resume upload');
              return;
            }
          }
          pausedUploadsRef.current.delete(jobId);
          const entry: PendingUploadEntry = {
            id: rec.id,
            accountId: rec.accountId,
            baseParent: rec.parentId,
            relativeDir: rec.relativeDir || '',
            fileHandle: rec.fileHandle,
            rootDirHandle: rec.rootDirHandle,
            fileName: rec.name,
            mimeType: rec.mimeType || 'application/octet-stream',
            fileSize: rec.size,
            lastModified: rec.lastModified || rec.createdAt,
            displayName: rec.displayName,
            replaceFileId: rec.replaceFileId,
            existingUploadId: rec.uploadId || undefined,
            existingOffset: rec.offset || 0,
          };
          savePromisesRef.current.set(rec.id, Promise.resolve());
          setTransfers((prev) =>
            prev.map((t) => (t.id === jobId ? { ...t, status: 'waiting', error: undefined } : t))
          );
          uploadQueueRef.current.push(entry);
          drainUploadQueue();
          return;
        } catch {
          // Fall through to manual file picker if handle was revoked/moved
        }
      }

      resumingRecordRef.current = rec;
      resumeInputRef.current?.click();
    },
    [drainUploadQueue, onToast]
  );

  // 1-click resume for ALL paused queued files:
  // 1) If saved OS FileSystemHandles exist -> requests permission once per root folder & resumes immediately.
  // 2) Otherwise (legacy paused items / Safari / <input webkitdirectory>) -> opens folder picker right away
  //    to re-attach files & auto-skip anything already uploaded!
  const resumeAllPaused = useCallback(async () => {
    const allPaused = Array.from(pausedUploadsRef.current.values());
    if (allPaused.length === 0) return;

    const handleItems = allPaused.filter((r) => Boolean(r.fileHandle));
    if (handleItems.length === 0) {
      const hasNestedFolder = allPaused.some((r) => Boolean(r.relativeDir) || r.displayName.includes('/'));
      if (hasNestedFolder) {
        const picked = await pickFolderWithHandles();
        if (picked === null) {
          // Browser doesn't support showDirectoryPicker -> trigger native folder picker input
          folderInputRef.current?.click();
          return;
        }
        if (picked.length === 0) return; // user cancelled picker

        // Clear stale handle-less paused entries before queuing fresh handle-backed batch
        const staleIds = allPaused.map((r) => r.id);
        for (const id of staleIds) {
          pausedUploadsRef.current.delete(id);
          savePromisesRef.current.delete(id);
        }
        await deletePendingUploadsBatch(staleIds);
        const staleSet = new Set(staleIds);
        setTransfers((prev) => prev.filter((t) => !staleSet.has(t.id)));

        void uploadItems(picked);
        return;
      }

      // Single/flat paused file(s): open file picker for the first paused item directly
      resumingRecordRef.current = allPaused[0];
      resumeInputRef.current?.click();
      return;
    }

    const grantedMap = new Map<FSHandleLike, boolean>();
    for (const rec of handleItems) {
      const target: FSHandleLike = rec.rootDirHandle || rec.fileHandle!;
      if (grantedMap.has(target)) continue;
      let ok = true;
      try {
        if (typeof target.requestPermission === 'function') {
          ok = (await target.requestPermission({ mode: 'read' })) === 'granted';
        }
      } catch {
        ok = false;
      }
      grantedMap.set(target, ok);
    }

    const resumedIds = new Set<string>();
    const entries: PendingUploadEntry[] = [];
    for (const rec of handleItems) {
      const target: FSHandleLike = rec.rootDirHandle || rec.fileHandle!;
      if (!grantedMap.get(target)) continue;
      pausedUploadsRef.current.delete(rec.id);
      resumedIds.add(rec.id);
      savePromisesRef.current.set(rec.id, Promise.resolve());
      entries.push({
        id: rec.id,
        accountId: rec.accountId,
        baseParent: rec.parentId,
        relativeDir: rec.relativeDir || '',
        fileHandle: rec.fileHandle,
        rootDirHandle: rec.rootDirHandle,
        fileName: rec.name,
        mimeType: rec.mimeType || 'application/octet-stream',
        fileSize: rec.size,
        lastModified: rec.lastModified || rec.createdAt,
        displayName: rec.displayName,
        replaceFileId: rec.replaceFileId,
        existingUploadId: rec.uploadId || undefined,
        existingOffset: rec.offset || 0,
      });
    }

    if (entries.length === 0) {
      onToast('Permission denied — click Resume to allow folder access');
      return;
    }

    setTransfers((prev) =>
      prev.map((t) => (resumedIds.has(t.id) ? { ...t, status: 'waiting', error: undefined } : t))
    );
    uploadQueueRef.current.push(...entries);
    drainUploadQueue();
    onToast(`Resuming ${entries.length.toLocaleString()} queued uploads`);
  }, [drainUploadQueue, onToast, uploadItems]);

  const openFolderPicker = useCallback(async () => {
    const picked = await pickFolderWithHandles((count) => {
      setPreparing({ phase: 'scanning', count });
    });
    if (picked === null) {
      setPreparing(null);
      folderInputRef.current?.click();
      return;
    }
    if (picked.length > 0) {
      await uploadItems(picked);
    } else {
      setPreparing(null);
    }
  }, [uploadItems]);

  const cancelAllQueued = useCallback(async () => {
    const liveIds: string[] = [];
    for (const t of transfersRef.current) {
      if (!isTerminalTransferStatus(t.status)) {
        liveIds.push(t.id);
        cancelledIdsRef.current.add(t.id);
      }
    }
    uploadQueueRef.current = [];
    for (const ac of controllersRef.current.values()) {
      ac.abort();
    }
    controllersRef.current.clear();
    pausedUploadsRef.current.clear();
    for (const id of liveIds) {
      savePromisesRef.current.delete(id);
    }
    await deletePendingUploadsBatch(liveIds);
    setTransfers((prev) => prev.filter((t) => isTerminalTransferStatus(t.status)));
    onToast('Upload queue cleared');
  }, [onToast]);

  const handleResumePickedFile = useCallback(
    (picked: File | undefined) => {
      const rec = resumingRecordRef.current;
      resumingRecordRef.current = null;
      if (!picked || !rec) return;
      if (picked.size !== rec.size) {
        onToast(`Select "${rec.name}" to resume from ${Math.round((rec.offset / rec.size) * 100)}%`);
        return;
      }
      deleteTransferLogEntry(rec.accountId, rec.id);
      void updatePendingUpload(rec.id, { failed: false });
      void runResumableJob({ ...rec, failed: false }, picked, 'resuming').then((ok) => {
        if (ok) {
          playSuccess();
          onToast(`Uploaded ${rec.name}`);
        }
      });
    },
    [runResumableJob, onToast]
  );

  // Retry a single failed upload (instant from memory or IndexedDB, or prompts file pick if >300 MiB after reload)
  const retryUpload = useCallback(
    async (id: string, silent = false): Promise<boolean> => {
      const currAccountId = accountIdRef.current;
      cancelledIdsRef.current.delete(id);

      // 1. Same-session in-memory entry (works for any size, including folder-creation errors)
      const mem = failedUploadsRef.current.get(id);
      if (mem) {
        deleteTransferLogEntry(mem.accountId, id);
        void updatePendingUpload(id, { failed: false });
        setTransfers((prev) =>
          prev.map((t) =>
            t.id === id
              ? {
                  ...t,
                  status: 'waiting',
                  error: undefined,
                  finishedAt: undefined,
                  speedBps: undefined,
                }
              : t
          )
        );
        uploadQueueRef.current.push(mem);
        void drainUploadQueue();
        return true;
      }

      // 2. Post-reload IndexedDB cached blob or OS file handle
      const persisted = await getPendingUpload(id);
      if (persisted && persisted.accountId === currAccountId) {
        if (persisted.file || persisted.fileHandle) {
          if (!persisted.file && persisted.fileHandle) {
            const permTarget: FSHandleLike = persisted.rootDirHandle || persisted.fileHandle;
            try {
              if (typeof permTarget.requestPermission === 'function') {
                const res = await permTarget.requestPermission({ mode: 'read' });
                if (res !== 'granted') return false;
              }
            } catch {
              return false;
            }
          }
          deleteTransferLogEntry(persisted.accountId, id);
          await updatePendingUpload(id, { failed: false });
          const fileObj = persisted.file
            ? persisted.file instanceof File
              ? persisted.file
              : new File([persisted.file], persisted.name, {
                  type: persisted.mimeType,
                  lastModified: persisted.lastModified,
                })
            : undefined;
          const entry: PendingUploadEntry = {
            id: persisted.id,
            accountId: persisted.accountId,
            baseParent: persisted.parentId,
            relativeDir: persisted.relativeDir || '',
            file: fileObj,
            fileHandle: persisted.fileHandle,
            rootDirHandle: persisted.rootDirHandle,
            fileName: persisted.name,
            mimeType: persisted.mimeType || 'application/octet-stream',
            fileSize: persisted.size,
            lastModified: persisted.lastModified || persisted.createdAt,
            displayName: persisted.displayName,
            existingUploadId: persisted.uploadId || undefined,
            existingOffset: persisted.offset || 0,
          };
          failedUploadsRef.current.set(id, entry);
          setTransfers((prev) =>
            prev.map((t) =>
              t.id === id
                ? {
                    ...t,
                    status: 'waiting',
                    error: undefined,
                    finishedAt: undefined,
                    speedBps: undefined,
                  }
                : t
            )
          );
          uploadQueueRef.current.push(entry);
          void drainUploadQueue();
          return true;
        }
        // Huge file (>300 MiB) after reload: let user re-pick exact file to resume from saved offset
        if (!silent) {
          resumingRecordRef.current = persisted;
          resumeInputRef.current?.click();
        }
        return false;
      }

      if (!silent) {
        onToast('File is no longer cached — drop it again to retry');
      }
      return false;
    },
    [drainUploadQueue, onToast]
  );

  const retryAllFailed = useCallback(async () => {
    const failedIds = transfers
      .filter((t) => t.direction === 'upload' && t.status === 'error')
      .map((t) => t.id);
    if (failedIds.length === 0) return;

    let started = 0;
    for (const id of failedIds) {
      const ok = await retryUpload(id, true);
      if (ok) started++;
    }
    if (started === 0) {
      onToast('Cached files expired — drop the files again to retry (existing ones will skip)');
    } else if (started < failedIds.length) {
      onToast(`Retrying ${started} of ${failedIds.length} failed uploads`);
    }
  }, [transfers, retryUpload, onToast]);

  // Cancels active/waiting/paused transfer OR removes a log entry ONLY (never touches Google Drive files)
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
    failedUploadsRef.current.delete(id);
    const pendingSave = savePromisesRef.current.get(id);
    savePromisesRef.current.delete(id);
    await (pendingSave || Promise.resolve()).then(() => deletePendingUpload(id));
    deleteTransferLogEntry(accountIdRef.current, id);
    setTransfers((prev) => prev.filter((t) => t.id !== id));
  }, []);

  // Strictly clears local transfer log entries — NEVER deletes files on Google Drive
  const clearLogs = useCallback((scope: 'all' | 'failed' | 'history') => {
    clearTransferLog(accountIdRef.current, scope);
    if (scope === 'all' || scope === 'failed') {
      for (const id of failedUploadsRef.current.keys()) {
        void deletePendingUpload(id);
      }
      failedUploadsRef.current.clear();
    }
    setTransfers((prev) => {
      if (scope === 'all' || scope === 'failed') {
        for (const t of prev) {
          if (t.status === 'error') void deletePendingUpload(t.id);
        }
      }
      return prev.filter((t) => {
        if (!isTerminalTransferStatus(t.status)) return true;
        if (scope === 'all') return false;
        if (scope === 'failed') return t.status !== 'error';
        return t.status === 'error';
      });
    });
  }, []);

  const activeCount = transfers.filter((t) => t.status === 'active' || t.status === 'resuming').length;
  const waitingCount = transfers.filter((t) => t.status === 'waiting').length;
  const pausedCount = transfers.filter((t) => t.status === 'paused').length;
  const failedCount = transfers.filter((t) => t.status === 'error').length;
  const pendingBadgeCount = activeCount + waitingCount + pausedCount;
  const hasRunningQueue = activeCount + waitingCount > 0;

  // Steady 1s batch meter using cumulative average + EMA so ETA never jitters across 6 parallel workers
  useEffect(() => {
    if (!hasRunningQueue) {
      batchCompletedBytesRef.current = 0;
      setBatchProgress(null);
      return;
    }

    const startedAt = Date.now();
    let lastSampleAt = startedAt;
    let lastSampleBytes = batchCompletedBytesRef.current;
    let emaSpeedBps = 0;

    const sample = () => {
      const curr = transfersRef.current;
      const live = curr.filter(
        (t) => t.status === 'active' || t.status === 'resuming' || t.status === 'waiting'
      );
      if (live.length === 0) return;

      const completed = batchCompletedBytesRef.current;
      const activeTransferred = live.reduce(
        (acc, t) =>
          acc +
          (t.status === 'waiting'
            ? 0
            : Math.min(t.transferredBytes || 0, t.totalBytes || t.transferredBytes || 0)),
        0
      );
      const totalTransferred = completed + activeTransferred;
      const totalBytes = completed + live.reduce((acc, t) => acc + (t.totalBytes || 0), 0);
      const remainingBytes = Math.max(0, totalBytes - totalTransferred);

      const now = Date.now();
      const elapsedSec = Math.max(0.5, (now - startedAt) / 1000);
      const cumulativeBps = totalTransferred > 0 ? totalTransferred / elapsedSec : 0;
      const dtSec = Math.max(0.25, (now - lastSampleAt) / 1000);
      const windowBps = Math.max(0, (totalTransferred - lastSampleBytes) / dtSec);

      if (totalTransferred > 0) {
        if (elapsedSec < 4 || emaSpeedBps === 0) {
          emaSpeedBps = cumulativeBps;
        } else {
          // Heavily weighted toward steady average + gentle adaptation to recent speed
          emaSpeedBps = 0.7 * emaSpeedBps + 0.2 * cumulativeBps + 0.1 * windowBps;
        }
      }

      lastSampleAt = now;
      lastSampleBytes = totalTransferred;

      const etaSeconds =
        elapsedSec >= 1.5 && emaSpeedBps > 0 && remainingBytes > 0
          ? Math.ceil(remainingBytes / emaSpeedBps)
          : null;

      setBatchProgress({
        transferredBytes: totalTransferred,
        totalBytes,
        speedBps: Math.round(emaSpeedBps),
        etaSeconds,
      });
    };

    sample();
    const timer = window.setInterval(sample, 1000);
    return () => window.clearInterval(timer);
  }, [hasRunningQueue]);

  return {
    transfers,
    batchProgress,
    preparing,
    activeCount,
    waitingCount,
    pausedCount,
    failedCount,
    pendingBadgeCount,
    draggingExternal,
    pendingConflict,
    fileInputRef,
    folderInputRef,
    resumeInputRef,
    uploadItems,
    openFolderPicker,
    resolveConflict,
    cancelConflict,
    startDownload,
    resumePausedJob,
    resumeAllPaused,
    handleResumePickedFile,
    retryUpload,
    retryAllFailed,
    cancelTransfer,
    cancelAllQueued,
    clearLogs,
  };
}
