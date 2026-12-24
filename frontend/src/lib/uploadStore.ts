import type { FSDirHandleLike, FSFileHandleLike } from './folderUpload';

export const MAX_IDB_BLOB_BYTES = 100 * 1024 * 1024; // 100 MiB single-file raw blob cap
const MAX_BATCH_BLOB_BYTES = 150 * 1024 * 1024; // 150 MiB total raw blob budget per batch
const MAX_BATCH_BLOB_COUNT = 40; // Beyond 40 files, persist lightweight OS handles + metadata only

export interface PersistedUpload {
  id: string;
  accountId: number;
  parentId: string;
  relativeDir?: string;
  replaceFileId?: string;
  name: string;
  displayName: string;
  mimeType: string;
  size: number;
  lastModified: number;
  uploadId: string;
  offset: number;
  file?: Blob;
  fileHandle?: FSFileHandleLike;
  rootDirHandle?: FSDirHandleLike;
  failed?: boolean;
  createdAt: number;
}

const DB_NAME = 'lvn_drive_uploads';
const STORE_NAME = 'pending_uploads';
const DB_VERSION = 1;

let cachedDbPromise: Promise<IDBDatabase> | null = null;

function openDB(): Promise<IDBDatabase> {
  if (cachedDbPromise) return cachedDbPromise;
  cachedDbPromise = new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      cachedDbPromise = null;
      reject(new Error('IndexedDB unavailable'));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: 'id' });
      }
    };
    req.onsuccess = () => {
      const db = req.result;
      db.onclose = () => {
        cachedDbPromise = null;
      };
      db.onversionchange = () => {
        db.close();
        cachedDbPromise = null;
      };
      resolve(db);
    };
    req.onerror = () => {
      cachedDbPromise = null;
      reject(req.error || new Error('IndexedDB open failed'));
    };
  });
  return cachedDbPromise;
}

export async function savePendingUpload(rec: PersistedUpload): Promise<void> {
  await savePendingUploadsBatch([rec]);
}

/**
 * Persists an entire waiting queue (even 8,000+ files) in ONE fast IndexedDB transaction:
 * - Small batches (<= 40 files & <= 150 MiB total): stores raw blobs for 0-click silent auto-resume.
 * - Large batches (> 40 files): stores lightweight ~200-byte OS FileSystemHandles + metadata (< 2 MB for 8,000 files!)
 *   so ALL 8,000 items commit in ~100ms without hitting browser disk quota.
 */
export async function savePendingUploadsBatch(records: PersistedUpload[]): Promise<void> {
  if (records.length === 0) return;

  const isLargeBatch = records.length > MAX_BATCH_BLOB_COUNT;
  const prepareRecords = (stripAllBlobs: boolean): PersistedUpload[] => {
    let blobBytes = 0;
    let blobCount = 0;
    return records.map((rec) => {
      if (
        stripAllBlobs ||
        isLargeBatch ||
        !rec.file ||
        rec.size > MAX_IDB_BLOB_BYTES ||
        blobCount >= MAX_BATCH_BLOB_COUNT ||
        blobBytes + rec.size > MAX_BATCH_BLOB_BYTES
      ) {
        return { ...rec, file: undefined };
      }
      blobBytes += rec.size;
      blobCount++;
      return rec;
    });
  };

  const writeAll = async (prepared: PersistedUpload[]) => {
    const db = await openDB();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      for (const rec of prepared) {
        store.put(rec);
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error || new Error('IndexedDB write failed'));
      tx.onabort = () => reject(tx.error || new Error('IndexedDB write aborted'));
    });
  };

  try {
    await writeAll(prepareRecords(false));
  } catch {
    // Fallback: strip all blobs (keep handles + metadata only) so 100% of queue survives refresh
    try {
      await writeAll(prepareRecords(true));
    } catch {
      // Graceful degradation if Safari private mode blocks IndexedDB completely
    }
  }
}

export async function updatePendingUpload(
  id: string,
  patch: Partial<Pick<PersistedUpload, 'uploadId' | 'offset' | 'parentId' | 'relativeDir' | 'replaceFileId' | 'failed'>>
): Promise<void> {
  try {
    const db = await openDB();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      const getReq = store.get(id);
      getReq.onsuccess = () => {
        const existing = getReq.result as PersistedUpload | undefined;
        if (existing) {
          store.put({ ...existing, ...patch });
        }
      };
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // ignore storage errors
  }
}

export async function getPendingUpload(id: string): Promise<PersistedUpload | null> {
  try {
    const db = await openDB();
    const rec = await new Promise<PersistedUpload | undefined>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).get(id);
      req.onsuccess = () => resolve(req.result as PersistedUpload | undefined);
      req.onerror = () => reject(req.error);
    });
    return rec || null;
  } catch {
    return null;
  }
}

export async function listPendingUploads(accountId: number): Promise<PersistedUpload[]> {
  try {
    const db = await openDB();
    const all = await new Promise<PersistedUpload[]>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).getAll();
      req.onsuccess = () => resolve((req.result as PersistedUpload[]) || []);
      req.onerror = () => reject(req.error);
    });
    const cutoff = Date.now() - 48 * 60 * 60 * 1000;
    return all
      .filter((r) => r.accountId === accountId && !r.failed && r.createdAt > cutoff)
      .sort((a, b) => a.createdAt - b.createdAt);
  } catch {
    return [];
  }
}

export async function deletePendingUpload(id: string): Promise<void> {
  await deletePendingUploadsBatch([id]);
}

export async function deletePendingUploadsBatch(ids: string[]): Promise<void> {
  if (ids.length === 0) return;
  try {
    const db = await openDB();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      for (const id of ids) {
        store.delete(id);
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // ignore
  }
}
