import type {
  Account,
  ActiveSessionRecord,
  AnalyticsReport,
  ArchiveInspectResult,
  AuthStatus,
  Breadcrumb,
  DocumentPreview,
  FaceBox,
  FileRecord,
  FolderCounts,
  MemberProfile,
  OrganizeApplyResult,
  OrganizePlan,
  OrganizerConfig,
  PasskeyRecord,
  PeopleSummary,
  PublicShareMeta,
  SecurityAuditLog,
  ShareLink,
  Tag,
  UploadConflict,
} from './types';
import { extractOriginalMediaIso } from './mediaDate';

export class ApiError extends Error {
  status: number;
  reason?: string;
  constructor(message: string, status: number, reason?: string) {
    super(message);
    this.status = status;
    this.reason = reason;
  }
}

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    credentials: 'include',
    ...init,
    headers: {
      ...(init?.body && !(init.body instanceof Blob) ? { 'Content-Type': 'application/json' } : {}),
      ...(init?.headers || {}),
    },
  });
  if (!res.ok) {
    let msg = `Request failed (${res.status})`;
    let reason: string | undefined;
    try {
      const data = await res.json();
      if (data?.error) msg = data.error;
      if (data?.reason) reason = data.reason;
    } catch {
      // keep status message
    }
    throw new ApiError(msg, res.status, reason);
  }
  return res.json() as Promise<T>;
}

function parseDriveRangeNext(rangeHdr: string | null): number | null {
  if (!rangeHdr) return null;
  const idx = rangeHdr.lastIndexOf('-');
  if (idx < 0) return null;
  const end = Number(rangeHdr.slice(idx + 1).trim());
  return Number.isFinite(end) && end >= 0 ? end + 1 : null;
}

/**
 * 100% Direct Browser -> Google Drive resumable chunk PUT (zero hosting bandwidth).
 */
function directUploadChunkXHR(
  uploadUrl: string,
  body: ArrayBuffer,
  contentRange: string,
  mimeType: string,
  onUploadProgress?: (loaded: number) => void,
  signal?: AbortSignal
): Promise<{ completed: boolean; uploadedBytes?: number; driveFileId?: string; driveFileMeta?: unknown }> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new Error('Upload cancelled'));
      return;
    }
    const xhr = new XMLHttpRequest();
    xhr.open('PUT', uploadUrl, true);
    xhr.withCredentials = false;
    xhr.timeout = 300_000;
    xhr.setRequestHeader('Content-Type', mimeType || 'application/octet-stream');
    if (contentRange) {
      xhr.setRequestHeader('Content-Range', contentRange);
    }

    const onAbort = () => xhr.abort();
    signal?.addEventListener('abort', onAbort, { once: true });
    const cleanup = () => signal?.removeEventListener('abort', onAbort);

    let lastProgressAt = 0;
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable && onUploadProgress) {
        const now = Date.now();
        if (now - lastProgressAt >= 100 || e.loaded >= e.total) {
          lastProgressAt = now;
          onUploadProgress(e.loaded);
        }
      }
    };

    xhr.onload = () => {
      cleanup();
      // 308 Resume Incomplete -> intermediate chunk accepted by Google Drive
      if (xhr.status === 308) {
        const next = parseDriveRangeNext(xhr.getResponseHeader('Range'));
        resolve({ completed: false, uploadedBytes: next ?? undefined });
        return;
      }
      if (xhr.status >= 200 && xhr.status < 300) {
        let driveFileId = '';
        let driveFileMeta: unknown;
        try {
          const parsed = JSON.parse(xhr.responseText);
          if (parsed?.id) {
            driveFileId = String(parsed.id);
            driveFileMeta = parsed;
          }
        } catch {
          // Finalize endpoint will probe Drive status if JSON body wasn't readable
        }
        resolve({ completed: true, driveFileId, driveFileMeta });
        return;
      }
      reject(new ApiError(`Drive upload failed (${xhr.status})`, xhr.status));
    };

    xhr.onerror = () => {
      cleanup();
      reject(new Error('Connection interrupted'));
    };
    xhr.ontimeout = () => {
      cleanup();
      reject(new Error('Upload timed out'));
    };
    xhr.onabort = () => {
      cleanup();
      reject(new Error('Upload cancelled'));
    };
    xhr.send(body);
  });
}

function withAccount(accountId: number | null, extra?: Record<string, string>) {
  const headers: Record<string, string> = { ...(extra || {}) };
  if (accountId) headers['X-Account-ID'] = String(accountId);
  return headers;
}

export const api = {
  // Auth
  authStatus: () => request<AuthStatus>('/auth/status'),
  setupOwner: (email?: string) =>
    request<{
      owner: { email: string; displayName: string };
      recoveryPhrase: string;
      ceremonyId: string;
      passkeyOptions: any;
    }>('/auth/setup', {
      method: 'POST',
      body: JSON.stringify({ email: email || '' }),
    }),
  loginPassphrase: (passphrase: string) =>
    request<{ ok: boolean }>('/auth/passphrase', {
      method: 'POST',
      body: JSON.stringify({ passphrase }),
    }),
  regenerateRecoveryPhrase: () =>
    request<{ recoveryPhrase: string }>('/api/auth/recovery-phrase/regenerate', {
      method: 'POST',
    }),
  updatePreferences: (accentColor: string) =>
    request<{ accentColor: string }>('/api/auth/preferences', {
      method: 'PUT',
      body: JSON.stringify({ accentColor }),
    }),
  listMembers: () => request<{ members: MemberProfile[] }>('/api/members'),
  createMember: (
    accountId: number,
    payload: {
      displayName: string;
      homeFolderId?: string;
      newFolderName?: string;
      writableFolderIds?: string[];
      accessMode: 'sandbox' | 'readonly';
      canTrashOwn: boolean;
      passphrase: string;
    }
  ) =>
    request<MemberProfile>('/api/members', {
      method: 'POST',
      headers: withAccount(accountId),
      body: JSON.stringify(payload),
    }),
  updateMember: (
    id: number,
    payload: {
      displayName?: string;
      homeFolderId?: string;
      newFolderName?: string;
      writableFolderIds?: string[];
      accessMode?: 'sandbox' | 'readonly';
      canTrashOwn?: boolean;
      active?: boolean;
      passphrase?: string;
    }
  ) =>
    request<MemberProfile>(`/api/members/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),
  deleteMember: (id: number) => request<{ ok: boolean }>(`/api/members/${id}`, { method: 'DELETE' }),
  logout: () => request<{ ok: boolean }>('/auth/logout', { method: 'POST' }),

  // Passkeys (Face ID / Touch ID)
  listPasskeys: () => request<{ passkeys: PasskeyRecord[] }>('/api/auth/passkeys'),
  deletePasskey: (id: number) => request<{ ok: boolean }>(`/api/auth/passkeys/${id}`, { method: 'DELETE' }),
  beginPasskeyRegister: () =>
    request<{ ceremonyId: string; options: any }>('/api/auth/passkeys/register/begin', { method: 'POST' }),
  finishPasskeyRegister: (ceremonyId: string, name: string, credential: any) =>
    request<PasskeyRecord>(
      `/api/auth/passkeys/register/finish?ceremonyId=${encodeURIComponent(ceremonyId)}&name=${encodeURIComponent(name)}`,
      { method: 'POST', body: JSON.stringify(credential) }
    ),
  beginPasskeyLogin: () =>
    request<{ ceremonyId: string; options: any }>('/auth/passkey/login/begin', { method: 'POST' }),
  finishPasskeyLogin: (ceremonyId: string, assertion: any) =>
    request<{ ok: boolean }>(`/auth/passkey/login/finish?ceremonyId=${encodeURIComponent(ceremonyId)}`, {
      method: 'POST',
      body: JSON.stringify(assertion),
    }),

  // Vault Lock (Trash & Protected Folders)
  beginVaultPasskey: () =>
    request<{ ceremonyId: string; options: any }>('/api/vault/unlock/passkey/begin', { method: 'POST' }),
  finishVaultPasskey: (ceremonyId: string, assertion: any) =>
    request<{ vaultUnlocked: boolean }>(
      `/api/vault/unlock/passkey/finish?ceremonyId=${encodeURIComponent(ceremonyId)}`,
      { method: 'POST', body: JSON.stringify(assertion) }
    ),
  unlockVaultPassphrase: (passphrase: string) =>
    request<{ vaultUnlocked: boolean }>('/api/vault/unlock/passphrase', {
      method: 'POST',
      body: JSON.stringify({ passphrase }),
    }),
  lockVault: () => request<{ vaultUnlocked: boolean }>('/api/vault/lock', { method: 'POST' }),

  // Storage Accounts
  listAccounts: () => request<{ accounts: Account[] }>('/api/accounts'),
  updateAutoCleanTrash: (accountId: number, days: number) =>
    request<{ ok: boolean; autoCleanTrashDays: number }>(`/api/accounts/${accountId}/auto-clean-trash`, {
      method: 'PUT',
      body: JSON.stringify({ days }),
    }),
  deleteAccount: (id: number) => request<{ ok: boolean }>(`/api/accounts/${id}`, { method: 'DELETE' }),
  listSessions: () =>
    request<{ sessions: ActiveSessionRecord[]; currentSessionId: string }>('/api/security/sessions'),
  revokeSession: (id: string) =>
    request<{ ok: boolean }>(`/api/security/sessions/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  listAuditLogs: () => request<{ logs: SecurityAuditLog[] }>('/api/security/audit'),
  triggerSync: (accountId: number, full = false) =>
    request<{ started: boolean }>(`/api/sync?full=${full}`, {
      method: 'POST',
      headers: withAccount(accountId),
    }),

  // Files, Analytics & Search
  analytics: (accountId: number) =>
    request<AnalyticsReport>('/api/analytics', { headers: withAccount(accountId) }),
  trashDuplicates: (accountId: number, fileIds?: string[]) =>
    request<{ trashed: number; failed: number; reclaimedBytes: number }>('/api/analytics/duplicates/trash', {
      method: 'POST',
      headers: withAccount(accountId),
      body: JSON.stringify(fileIds && fileIds.length > 0 ? { fileIds } : {}),
    }),
  trashOldScreenshots: (accountId: number) =>
    request<{ trashed: number; failed: number; reclaimedBytes: number }>('/api/analytics/screenshots/trash', {
      method: 'POST',
      headers: withAccount(accountId),
    }),
  dismissBurst: (accountId: number, burstKey: string) =>
    request<{ ok: boolean }>('/api/analytics/bursts/dismiss', {
      method: 'POST',
      headers: withAccount(accountId),
      body: JSON.stringify({ burstKey }),
    }),
  getSemanticStatus: (accountId: number) =>
    request<{
      configured: boolean;
      indexing: boolean;
      totalFiles: number;
      indexedFiles: number;
      visualIndexed: number;
      statusMessage?: string;
      lastError?: string;
    }>('/api/semantic/status', { headers: withAccount(accountId) }),
  startSemanticReindex: (accountId: number, includeVisual: boolean) =>
    request<{ started: boolean }>('/api/semantic/reindex', {
      method: 'POST',
      headers: withAccount(accountId),
      body: JSON.stringify({ includeVisual }),
    }),
  clearSemanticIndex: (accountId: number) =>
    request<{ ok: boolean }>('/api/semantic/index', {
      method: 'DELETE',
      headers: withAccount(accountId),
    }),
  listPeople: (accountId: number) =>
    request<PeopleSummary>('/api/photos/people', { headers: withAccount(accountId) }),
  upsertFaceBatch: (
    accountId: number,
    items: Array<{ fileId: string; faces: Array<{ box: FaceBox; descriptor: number[] }> }>
  ) =>
    request<{ ok: boolean; facesStored: number }>('/api/photos/people/batch', {
      method: 'POST',
      headers: withAccount(accountId),
      body: JSON.stringify({ items }),
    }),
  renamePerson: (accountId: number, personId: number, name: string) =>
    request<{ ok: boolean }>(`/api/photos/people/${personId}`, {
      method: 'PATCH',
      headers: withAccount(accountId),
      body: JSON.stringify({ name }),
    }),
  mergePeople: (accountId: number, sourceId: number, targetId: number) =>
    request<{ ok: boolean }>('/api/photos/people/merge', {
      method: 'POST',
      headers: withAccount(accountId),
      body: JSON.stringify({ sourceId, targetId }),
    }),
  dismissPersonPair: (accountId: number, clusterA: number, clusterB: number) =>
    request<{ ok: boolean }>('/api/photos/people/dismiss-pair', {
      method: 'POST',
      headers: withAccount(accountId),
      body: JSON.stringify({ clusterA, clusterB }),
    }),
  deletePerson: (accountId: number, personId: number) =>
    request<{ ok: boolean }>(`/api/photos/people/${personId}`, {
      method: 'DELETE',
      headers: withAccount(accountId),
    }),
  resetFaceScan: (accountId: number) =>
    request<{ ok: boolean }>('/api/photos/people', {
      method: 'DELETE',
      headers: withAccount(accountId),
    }),
  listFiles: (
    accountId: number,
    params: {
      parentId?: string;
      section?: string;
      type?: string;
      tagId?: number | null;
      sortBy?: string;
      sortDir?: string;
    }
  ) => {
    const qs = new URLSearchParams();
    if (params.parentId) qs.set('parentId', params.parentId);
    if (params.section) qs.set('section', params.section);
    if (params.type && params.type !== 'all') qs.set('type', params.type);
    if (params.tagId) qs.set('tagId', String(params.tagId));
    if (params.sortBy) qs.set('sortBy', params.sortBy);
    if (params.sortDir) qs.set('sortDir', params.sortDir);
    return request<{ files: FileRecord[] }>(`/api/files?${qs.toString()}`, {
      headers: withAccount(accountId),
    });
  },
  searchFiles: (accountId: number, q: string, type?: string) => {
    const qs = new URLSearchParams({ q });
    if (type && type !== 'all') qs.set('type', type);
    return request<{ files: FileRecord[]; mode: string }>(`/api/search?${qs.toString()}`, {
      headers: withAccount(accountId),
    });
  },
  folderCounts: (accountId: number) =>
    request<FolderCounts>('/api/files/counts', { headers: withAccount(accountId) }),
  listFolders: (accountId: number) =>
    request<{ folders: FileRecord[] }>('/api/files/folders', { headers: withAccount(accountId) }),
  breadcrumbs: (accountId: number, folderId: string) =>
    request<{ breadcrumbs: Breadcrumb[] }>(`/api/files/${encodeURIComponent(folderId)}/breadcrumbs`, {
      headers: withAccount(accountId),
    }),
  createFolder: (accountId: number, parentId: string, name: string) =>
    request<FileRecord>('/api/folders', {
      method: 'POST',
      headers: withAccount(accountId),
      body: JSON.stringify({ parentId, name }),
    }),
  ensureFolder: (accountId: number, parentId: string, name: string) =>
    request<FileRecord>('/api/folders/ensure', {
      method: 'POST',
      headers: withAccount(accountId),
      body: JSON.stringify({ parentId, name }),
    }),
  checkUploadConflicts: (
    accountId: number,
    parentId: string,
    items: Array<{ relativeDir: string; name: string; size: number }>
  ) =>
    request<{ conflicts: UploadConflict[] }>('/api/uploads/check-conflicts', {
      method: 'POST',
      headers: withAccount(accountId),
      body: JSON.stringify({ parentId, items }),
    }),
  setFolderProtected: (accountId: number, folderId: string, isProtected: boolean) =>
    request<FileRecord>(`/api/folders/${encodeURIComponent(folderId)}/protect`, {
      method: 'PUT',
      headers: withAccount(accountId),
      body: JSON.stringify({ protected: isProtected }),
    }),
  updateFile: (
    accountId: number,
    fileId: string,
    patch: { name?: string; parentId?: string; starred?: boolean; trashed?: boolean }
  ) =>
    request<FileRecord>(`/api/files/${encodeURIComponent(fileId)}`, {
      method: 'PATCH',
      headers: withAccount(accountId),
      body: JSON.stringify(patch),
    }),
  saveFileOCR: (accountId: number, fileId: string, text: string) =>
    request<{ ok: boolean }>(`/api/files/${encodeURIComponent(fileId)}/ocr`, {
      method: 'PUT',
      headers: withAccount(accountId),
      body: JSON.stringify({ text }),
    }),
  copyFiles: (accountId: number, fileIds: string[], destinationParentId: string) =>
    request<{ copied: number; failed: number; lastError?: string }>('/api/files/copy', {
      method: 'POST',
      headers: withAccount(accountId),
      body: JSON.stringify({ fileIds, destinationParentId }),
    }),
  deleteFile: (accountId: number, fileId: string) =>
    request<{ ok: boolean }>(`/api/files/${encodeURIComponent(fileId)}`, {
      method: 'DELETE',
      headers: withAccount(accountId),
    }),
  batchDeleteFiles: (accountId: number, fileIds: string[]) =>
    request<{ deleted: number; failed: number; lastError?: string }>('/api/files/batch-delete', {
      method: 'POST',
      headers: withAccount(accountId),
      body: JSON.stringify({ fileIds }),
    }),
  batchTrashFiles: (accountId: number, fileIds: string[], trashed: boolean) =>
    request<{ updated: number; failed: number; lastError?: string }>('/api/files/batch-trash', {
      method: 'POST',
      headers: withAccount(accountId),
      body: JSON.stringify({ fileIds, trashed }),
    }),
  batchRenameFiles: (accountId: number, items: Array<{ id: string; name: string }>) =>
    request<{ renamed: number; failed: number; lastError?: string }>('/api/files/batch-rename', {
      method: 'POST',
      headers: withAccount(accountId),
      body: JSON.stringify({ items }),
    }),
  emptyTrash: (accountId: number) =>
    request<{ ok: boolean }>('/api/trash/empty', {
      method: 'POST',
      headers: withAccount(accountId),
    }),

  thumbnailUrl: (accountId: number, fileId: string, size: 'sm' | 'lg' | 'hd' = 'sm') =>
    `/api/files/${encodeURIComponent(fileId)}/thumbnail?accountId=${accountId}&size=${size}`,
  streamUrl: (accountId: number, fileId: string) =>
    `/api/files/${encodeURIComponent(fileId)}/stream?accountId=${accountId}`,
  downloadUrl: (accountId: number, fileId: string) =>
    `/api/files/${encodeURIComponent(fileId)}/download?accountId=${accountId}`,
  previewDocument: (accountId: number, fileId: string) =>
    request<DocumentPreview>(`/api/files/${encodeURIComponent(fileId)}/preview`, {
      headers: withAccount(accountId),
    }),

  // 100% Direct-to-Drive Resumable Upload (0 hosting bandwidth + auto-resume across reloads)
  queryUploadStatus: (uploadId: string) =>
    request<{
      uploadId: string;
      uploadUrl?: string;
      uploadedBytes: number;
      totalSize: number;
      completed: boolean;
      expired: boolean;
      file?: FileRecord;
    }>(`/api/uploads/${encodeURIComponent(uploadId)}/status`),

  completeUpload: (uploadId: string, fileId?: string, fileMeta?: unknown) =>
    request<{ completed: boolean; file?: FileRecord }>(
      `/api/uploads/${encodeURIComponent(uploadId)}/complete`,
      { method: 'POST', body: JSON.stringify({ fileId: fileId || '', ...(fileMeta ? { fileMeta } : {}) }) }
    ),

  cancelUpload: (uploadId: string) =>
    request<{ ok: boolean }>(`/api/uploads/${encodeURIComponent(uploadId)}`, { method: 'DELETE' }),

  uploadFileResumable: async (opts: {
    accountId: number;
    parentId: string;
    file: Blob;
    fileName: string;
    mimeType: string;
    existingUploadId?: string;
    signal?: AbortSignal;
    onSessionReady?: (uploadId: string) => void;
    onRateLimited?: () => void;
    onProgress: (pct: number, uploadedBytes: number) => void;
  }): Promise<FileRecord | null> => {
    const {
      accountId,
      parentId,
      file,
      fileName,
      mimeType,
      signal,
      onSessionReady,
      onRateLimited,
      onProgress,
    } = opts;
    const total = file.size;
    const resolvedMime = mimeType || 'application/octet-stream';
    let uploadId = opts.existingUploadId || '';
    let uploadUrl = '';
    let offset = 0;

    // 1. If resuming an existing session, probe Google Drive for exact confirmed byte offset & URL
    if (uploadId) {
      try {
        const status = await api.queryUploadStatus(uploadId);
        if (status.completed) {
          onProgress(100, total);
          return status.file || null;
        }
        if (status.expired || !status.uploadUrl) {
          uploadId = '';
          uploadUrl = '';
          offset = 0;
        } else {
          uploadUrl = status.uploadUrl;
          offset = Math.min(status.uploadedBytes || 0, total);
          onProgress(total > 0 ? Math.round((offset / total) * 100) : 0, offset);
        }
      } catch {
        uploadId = '';
        uploadUrl = '';
        offset = 0;
      }
    }

    // 2. Initialize a new direct-to-Drive resumable session (server forwards Origin for CORS)
    // Includes gentle exponential backoff with jitter for bursts at 6x parallel concurrency
    if (!uploadId || !uploadUrl) {
      let init: { uploadId: string; uploadUrl: string } | null = null;
      let initErr: unknown = null;
      const fileModifiedIso = await extractOriginalMediaIso(file, fileName, resolvedMime);
      for (let attempt = 0; attempt < 4; attempt++) {
        if (signal?.aborted) throw new Error('Upload cancelled');
        try {
          init = await request<{ uploadId: string; uploadUrl: string }>('/api/uploads/init', {
            method: 'POST',
            headers: withAccount(accountId),
            body: JSON.stringify({
              name: fileName,
              mimeType: resolvedMime,
              size: total,
              parentId,
              ...(fileModifiedIso ? { modifiedTime: fileModifiedIso } : {}),
            }),
          });
          initErr = null;
          break;
        } catch (err) {
          initErr = err;
          if (err instanceof ApiError && (err.status === 429 || err.status === 503)) {
            onRateLimited?.();
          }
          const retryable =
            !(err instanceof ApiError) ||
            err.status === 429 ||
            err.status === 502 ||
            err.status === 503 ||
            err.status === 504;
          if (!retryable || attempt === 3) break;
          const delayMs = 700 * 2 ** attempt + Math.round(Math.random() * 400);
          await new Promise((r) => setTimeout(r, delayMs));
        }
      }
      if (!init) throw initErr || new Error('Failed to start upload');
      uploadId = init.uploadId;
      uploadUrl = init.uploadUrl;
      offset = 0;
      onSessionReady?.(uploadId);
    }

    if (total === 0) {
      const res = await directUploadChunkXHR(uploadUrl, new ArrayBuffer(0), '', resolvedMime, undefined, signal);
      const finalized = await api.completeUpload(uploadId, res.driveFileId, res.driveFileMeta);
      onProgress(100, 0);
      return finalized.file || null;
    }

    // Adaptive chunk size (always a multiple of 256 KiB as required by Google Drive):
    // <= 32 MiB: single-shot direct PUT (zero round-trip overhead)
    // <= 256 MiB: 16 MiB chunks, > 256 MiB: 32 MiB chunks to saturate full WiFi/fiber upload speed
    const CHUNK =
      total <= 32 * 1024 * 1024
        ? total
        : total <= 256 * 1024 * 1024
          ? 16 * 1024 * 1024
          : 32 * 1024 * 1024;
    let uploaded: FileRecord | null = null;

    while (offset < total) {
      if (signal?.aborted) throw new Error('Upload cancelled');
      const end = Math.min(offset + CHUNK, total);
      const slice = file.slice(offset, end);
      let chunkBuf: ArrayBuffer;
      try {
        chunkBuf = await slice.arrayBuffer();
      } catch {
        throw new Error('Could not read file — drag & drop folders instead of pasting');
      }
      const contentRange = `bytes ${offset}-${end - 1}/${total}`;

      let chunkRes: {
        completed: boolean;
        uploadedBytes?: number;
        driveFileId?: string;
        driveFileMeta?: unknown;
      } | null = null;
      let lastErr: unknown = null;

      for (let attempt = 0; attempt < 3; attempt++) {
        if (signal?.aborted) throw new Error('Upload cancelled');
        try {
          chunkRes = await directUploadChunkXHR(
            uploadUrl,
            chunkBuf,
            contentRange,
            resolvedMime,
            (loaded) => {
              const liveBytes = Math.min(offset + loaded, Math.max(offset, end - 1));
              const pct = Math.min(99, Math.round((liveBytes / total) * 100));
              onProgress(pct, liveBytes);
            },
            signal
          );
          lastErr = null;
          break;
        } catch (err) {
          if (signal?.aborted) throw new Error('Upload cancelled');
          if (err instanceof ApiError && (err.status === 429 || err.status === 503)) {
            onRateLimited?.();
          }
          lastErr = err;
          if (attempt < 2) {
            await new Promise((r) => setTimeout(r, 1000 * (attempt + 1) + Math.round(Math.random() * 400)));
            // Re-probe Drive via backend in case chunk landed before connection dropped
            try {
              const st = await api.queryUploadStatus(uploadId);
              if (st.completed) {
                onProgress(100, total);
                return st.file || null;
              }
              if (!st.expired && st.uploadedBytes > offset) {
                offset = st.uploadedBytes;
                chunkRes = { completed: false, uploadedBytes: offset };
                lastErr = null;
                break;
              }
            } catch {
              // continue retry loop
            }
          }
        }
      }

      if (lastErr) throw lastErr;

      if (chunkRes?.completed) {
        const finalized = await api.completeUpload(uploadId, chunkRes.driveFileId, chunkRes.driveFileMeta);
        offset = total;
        onProgress(100, total);
        uploaded = finalized.file || null;
        break;
      }

      offset = chunkRes?.uploadedBytes && chunkRes.uploadedBytes > offset ? chunkRes.uploadedBytes : end;
      onProgress(Math.round((offset / total) * 100), offset);
    }
    return uploaded;
  },

  // Cloud Archive Compress & Extract
  compressFiles: (accountId: number, fileIds: string[], parentId: string, archiveName: string) =>
    request<FileRecord>('/api/archive/compress', {
      method: 'POST',
      headers: withAccount(accountId),
      body: JSON.stringify({ fileIds, parentId, archiveName }),
    }),
  extractArchive: (accountId: number, fileId: string, destinationParentId: string) =>
    request<{ folderId: string; folderName: string; extractedFiles: number }>('/api/archive/extract', {
      method: 'POST',
      headers: withAccount(accountId),
      body: JSON.stringify({ fileId, destinationParentId, createSubfolder: true }),
    }),
  inspectArchive: (accountId: number, fileId: string) =>
    request<ArchiveInspectResult>(`/api/archive/${encodeURIComponent(fileId)}/inspect`, {
      headers: withAccount(accountId),
    }),

  // Tags
  listTags: (accountId: number) =>
    request<{ tags: Tag[] }>('/api/tags', { headers: withAccount(accountId) }),
  createTag: (accountId: number, name: string, color: string) =>
    request<Tag>('/api/tags', {
      method: 'POST',
      headers: withAccount(accountId),
      body: JSON.stringify({ name, color }),
    }),
  deleteTag: (accountId: number, tagId: number) =>
    request<{ ok: boolean }>(`/api/tags/${tagId}`, {
      method: 'DELETE',
      headers: withAccount(accountId),
    }),
  setFileTags: (accountId: number, fileId: string, tagIds: number[]) =>
    request<{ ok: boolean }>(`/api/files/${encodeURIComponent(fileId)}/tags`, {
      method: 'PUT',
      headers: withAccount(accountId),
      body: JSON.stringify({ tagIds }),
    }),

  // Shares
  listShares: (accountId: number, fileId?: string) =>
    request<{ shares: ShareLink[] }>(
      `/api/shares${fileId ? `?fileId=${encodeURIComponent(fileId)}` : ''}`,
      { headers: withAccount(accountId) }
    ),
  createShare: (
    accountId: number,
    payload: { fileId: string; slug?: string; pin?: string; expiresHours?: number }
  ) =>
    request<ShareLink>('/api/shares', {
      method: 'POST',
      headers: withAccount(accountId),
      body: JSON.stringify(payload),
    }),
  deleteShare: (accountId: number, id: number) =>
    request<{ ok: boolean }>(`/api/shares/${id}`, {
      method: 'DELETE',
      headers: withAccount(accountId),
    }),

  // Public Share
  publicShareMeta: (slug: string, folderId?: string) =>
    request<PublicShareMeta>(
      `/api/public/shares/${encodeURIComponent(slug)}${folderId ? `?folderId=${encodeURIComponent(folderId)}` : ''}`
    ),
  unlockPublicShare: (slug: string, pin: string) =>
    request<{ unlocked: boolean }>(`/api/public/shares/${encodeURIComponent(slug)}/unlock`, {
      method: 'POST',
      body: JSON.stringify({ pin }),
    }),

  // WebDAV (macOS Finder mount)
  getWebDAV: (accountId: number) =>
    request<{
      enabled: boolean;
      url: string;
      username: string;
      createdAt?: string;
      lastUsedAt?: string | null;
    }>('/api/webdav', { headers: withAccount(accountId) }),
  generateWebDAV: (accountId: number) =>
    request<{
      enabled: boolean;
      url: string;
      username: string;
      password: string;
    }>('/api/webdav/generate', { method: 'POST', headers: withAccount(accountId) }),
  disableWebDAV: (accountId: number) =>
    request<{ ok: boolean }>('/api/webdav', { method: 'DELETE', headers: withAccount(accountId) }),

  getShortcut: (accountId: number) =>
    request<{
      enabled: boolean;
      endpointUrl: string;
      folderId: string;
      folderName: string;
      duplicateMode: 'skip' | 'replace' | 'keep_both';
      duplicateScope: 'folder' | 'drive';
      lastUsedAt?: string | null;
      uploadCount: number;
    }>('/api/shortcut', { headers: withAccount(accountId) }),
  generateShortcut: (accountId: number, folderId?: string, folderName?: string) =>
    request<{
      enabled: boolean;
      endpointUrl: string;
      token: string;
      folderId: string;
      folderName: string;
      duplicateMode: 'skip' | 'replace' | 'keep_both';
      duplicateScope: 'folder' | 'drive';
    }>('/api/shortcut/generate', {
      method: 'POST',
      headers: withAccount(accountId),
      body: JSON.stringify({ folderId: folderId || '', folderName: folderName || '' }),
    }),
  updateShortcutSettings: (
    accountId: number,
    patch: {
      folderId?: string;
      folderName?: string;
      duplicateMode?: 'skip' | 'replace' | 'keep_both';
      duplicateScope?: 'folder' | 'drive';
    }
  ) =>
    request<{
      ok: boolean;
      folderId: string;
      folderName: string;
      duplicateMode: 'skip' | 'replace' | 'keep_both';
      duplicateScope: 'folder' | 'drive';
    }>('/api/shortcut', {
      method: 'PATCH',
      headers: withAccount(accountId),
      body: JSON.stringify(patch),
    }),
  disableShortcut: (accountId: number) =>
    request<{ ok: boolean }>('/api/shortcut', { method: 'DELETE', headers: withAccount(accountId) }),
  listShortcutTransfers: (accountId: number) =>
    request<{
      transfers: Array<{
        id: number;
        accountId: number;
        fileName: string;
        folderName: string;
        size: number;
        transferredBytes: number;
        status: 'active' | 'done' | 'skipped' | 'error';
        error?: string;
        createdAt: string;
        finishedAt?: string | null;
      }>;
    }>('/api/shortcut/transfers', { headers: withAccount(accountId) }),
  deleteShortcutTransfer: (accountId: number, id: string) =>
    request<{ ok: boolean }>(`/api/shortcut/transfers/${encodeURIComponent(id)}`, {
      method: 'DELETE',
      headers: withAccount(accountId),
    }),
  clearShortcutTransfers: (accountId: number, scope: 'all' | 'failed' | 'history') =>
    request<{ ok: boolean }>(`/api/shortcut/transfers?scope=${encodeURIComponent(scope)}`, {
      method: 'DELETE',
      headers: withAccount(accountId),
    }),

  // Folder Organizer (move-only, user-configured model)
  getOrganizerConfig: () => request<OrganizerConfig>('/api/organizer/config'),
  saveOrganizerConfig: (payload: { apiKey?: string; model: string; endpoint?: string }) =>
    request<OrganizerConfig>('/api/organizer/config', {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),
  clearOrganizerConfig: () => request<{ ok: boolean }>('/api/organizer/config', { method: 'DELETE' }),
  planOrganize: (accountId: number, folderId: string, instruction?: string) =>
    request<OrganizePlan>('/api/organize/plan', {
      method: 'POST',
      headers: withAccount(accountId),
      body: JSON.stringify({ folderId, instruction: instruction || '' }),
    }),
  applyOrganize: (accountId: number, folderId: string, moves: Array<{ fileId: string; targetFolder: string }>) =>
    request<OrganizeApplyResult>('/api/organize/apply', {
      method: 'POST',
      headers: withAccount(accountId),
      body: JSON.stringify({ folderId, moves }),
    }),
};
