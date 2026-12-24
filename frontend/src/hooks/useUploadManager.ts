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
import type { Section } from '../lib/types';
import type { UploadJob } from '../features/upload/UploadQueue';

interface UseUploadManagerArgs {
  authenticated: boolean;
  accountId: number;
  section: Section;
  folderId: string;
  onRefresh: () => void;
  onToast: (msg: string) => void;
}

export function useUploadManager({
  authenticated,
  accountId,
  section,
  folderId,
  onRefresh,
  onToast,
}: UseUploadManagerArgs) {
  const [uploadJobs, setUploadJobs] = useState<UploadJob[]>([]);
  const [draggingExternal, setDraggingExternal] = useState(false);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const folderInputRef = useRef<HTMLInputElement>(null);
  const resumeInputRef = useRef<HTMLInputElement>(null);
  const resumingRecordRef = useRef<PersistedUpload | null>(null);
  const pausedUploadsRef = useRef<Map<string, PersistedUpload>>(new Map());
  const resumedAccountRef = useRef<number>(0);
  const dragCounter = useRef(0);

  const runResumableJob = useCallback(
    async (rec: PersistedUpload, blob: Blob, initialStatus: 'uploading' | 'resuming') => {
      const initPct = rec.size > 0 ? Math.round((rec.offset / rec.size) * 100) : 0;
      const startedAt = Date.now();
      const startOffset = rec.offset;
      let lastPersistAt = 0;

      setUploadJobs((prev) => {
        const exists = prev.some((j) => j.id === rec.id);
        const entry: UploadJob = {
          id: rec.id,
          name: rec.displayName,
          progress: initPct,
          uploadedBytes: rec.offset,
          totalBytes: rec.size,
          status: initialStatus,
          uploadId: rec.uploadId || undefined,
        };
        return exists ? prev.map((j) => (j.id === rec.id ? entry : j)) : [entry, ...prev];
      });

      try {
        await api.uploadFileResumable({
          accountId: rec.accountId,
          parentId: rec.parentId,
          file: blob,
          fileName: rec.name,
          mimeType: rec.mimeType,
          existingUploadId: rec.uploadId || undefined,
          onSessionReady: (uploadId) => {
            rec.uploadId = uploadId;
            void updatePendingUpload(rec.id, { uploadId });
            setUploadJobs((prev) => prev.map((j) => (j.id === rec.id ? { ...j, uploadId } : j)));
          },
          onProgress: (pct, uploadedBytes) => {
            rec.offset = uploadedBytes;
            const now = Date.now();
            // Throttle IndexedDB offset writes to once/sec while keeping UI progress instant
            if (now - lastPersistAt > 1000 || pct >= 100) {
              lastPersistAt = now;
              void updatePendingUpload(rec.id, { offset: uploadedBytes });
            }
            const elapsedSec = Math.max(0.2, (now - startedAt) / 1000);
            const deltaBytes = Math.max(0, uploadedBytes - startOffset);
            const speedBps = deltaBytes > 0 ? Math.round(deltaBytes / elapsedSec) : undefined;
            setUploadJobs((prev) =>
              prev.map((j) =>
                j.id === rec.id
                  ? { ...j, progress: pct, uploadedBytes, totalBytes: rec.size, speedBps, status: 'uploading' }
                  : j
              )
            );
          },
        });
        await deletePendingUpload(rec.id);
        pausedUploadsRef.current.delete(rec.id);
        setUploadJobs((prev) =>
          prev.map((j) =>
            j.id === rec.id
              ? { ...j, progress: 100, uploadedBytes: rec.size, totalBytes: rec.size, speedBps: undefined, status: 'done' }
              : j
          )
        );
        onRefresh();
        return true;
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Upload failed';
        setUploadJobs((prev) =>
          prev.map((j) => (j.id === rec.id ? { ...j, status: 'error', speedBps: undefined, error: msg } : j))
        );
        return false;
      }
    },
    [onRefresh]
  );

  // Silent Auto-Resume after reload or reconnect (reads IndexedDB queue + Google Drive byte offset)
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
          setUploadJobs((prev) => [
            {
              id: rec.id,
              name: rec.displayName,
              progress: pct,
              uploadedBytes: rec.offset,
              totalBytes: rec.size,
              status: 'paused',
              uploadId: rec.uploadId || undefined,
            },
            ...prev.filter((j) => j.id !== rec.id),
          ]);
        }
      }
      if (resumedCount > 0) {
        onToast(resumedCount === 1 ? 'Resumed & finished upload' : `Resumed & finished ${resumedCount} uploads`);
      }
    })();
  }, [authenticated, accountId, runResumableJob, onToast]);

  const uploadItems = useCallback(
    async (items: QueuedUploadItem[]) => {
      if (items.length === 0 || !accountId) return;
      const baseParent = section === 'drive' ? folderId : 'root';
      const folderCache = new Map<string, string>();
      let uploadedCount = 0;

      for (const item of items) {
        const displayName = item.relativeDir ? `${item.relativeDir}/${item.file.name}` : item.file.name;
        const jobId = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
        try {
          const targetParent = await ensureFolderPath(accountId, baseParent, item.relativeDir, folderCache);
          const persisted: PersistedUpload = {
            id: jobId,
            accountId,
            parentId: targetParent,
            name: item.file.name,
            displayName,
            mimeType: item.file.type || 'application/octet-stream',
            size: item.file.size,
            lastModified: item.file.lastModified,
            uploadId: '',
            offset: 0,
            file: item.file,
            createdAt: Date.now(),
          };
          await savePendingUpload(persisted);
          const ok = await runResumableJob(persisted, item.file, 'uploading');
          if (ok) uploadedCount++;
        } catch (err) {
          const msg = err instanceof Error ? err.message : 'Upload failed';
          setUploadJobs((prev) => [
            {
              id: jobId,
              name: displayName,
              progress: 0,
              uploadedBytes: 0,
              totalBytes: item.file.size,
              status: 'error',
              error: msg,
            },
            ...prev.filter((j) => j.id !== jobId),
          ]);
        }
      }
      if (uploadedCount > 0) {
        onRefresh();
        onToast(uploadedCount === 1 ? `Uploaded ${items[0].file.name}` : `Uploaded ${uploadedCount} files`);
      }
    },
    [accountId, folderId, section, runResumableJob, onRefresh, onToast]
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
          if (queued.length > 0) void uploadItems(queued);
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
        onToast(`Select the original "${rec.name}" to resume from ${Math.round((rec.offset / rec.size) * 100)}%`);
        return;
      }
      void runResumableJob(rec, picked, 'resuming').then((ok) => {
        if (ok) onToast(`Finished uploading ${rec.name}`);
      });
    },
    [runResumableJob, onToast]
  );

  const cancelUploadJob = useCallback(async (jobId: string) => {
    const rec = pausedUploadsRef.current.get(jobId);
    if (rec?.uploadId) {
      await api.cancelUpload(rec.uploadId).catch(() => {});
    }
    pausedUploadsRef.current.delete(jobId);
    await deletePendingUpload(jobId);
    setUploadJobs((prev) => prev.filter((j) => j.id !== jobId));
  }, []);

  const clearUploadJobs = useCallback(() => setUploadJobs([]), []);

  return {
    uploadJobs,
    draggingExternal,
    fileInputRef,
    folderInputRef,
    resumeInputRef,
    uploadItems,
    resumePausedJob,
    handleResumePickedFile,
    cancelUploadJob,
    clearUploadJobs,
  };
}
