export const MAX_IDB_BLOB_BYTES = 300 * 1024 * 1024; // 300 MiB auto-resume blob cap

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
  failed?: boolean;
  createdAt: number;
}

const DB_NAME = 'lvn_drive_uploads';
const STORE_NAME = 'pending_uploads';
const DB_VERSION = 1;

function openDB(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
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
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('IndexedDB open failed'));
  });
}

function sanitizeRecord(rec: PersistedUpload, stripBlob = false): PersistedUpload {
  if (stripBlob || (rec.file && rec.size > MAX_IDB_BLOB_BYTES)) {
    return { ...rec, file: undefined };
  }
  return rec;
}

export async function savePendingUpload(rec: PersistedUpload): Promise<void> {
  await savePendingUploadsBatch([rec]);
}

/**
 * Persists a waiting upload batch in small IndexedDB transactions (chunks of 8) so
 * waiting items survive page reloads immediately without all-or-nothing rollback.
 */
export async function savePendingUploadsBatch(records: PersistedUpload[]): Promise<void> {
  if (records.length === 0) return;
  const CHUNK_SIZE = 8;
  const writeChunk = async (chunk: PersistedUpload[], stripBlobs: boolean) => {
    const db = await openDB();
    try {
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        const store = tx.objectStore(STORE_NAME);
        for (const rec of chunk) {
          store.put(sanitizeRecord(rec, stripBlobs));
        }
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error || new Error('IndexedDB write failed'));
        tx.onabort = () => reject(tx.error || new Error('IndexedDB write aborted'));
      });
    } finally {
      db.close();
    }
  };

  for (let i = 0; i < records.length; i += CHUNK_SIZE) {
    const chunk = records.slice(i, i + CHUNK_SIZE);
    try {
      await writeChunk(chunk, false);
    } catch {
      // Quota exceeded: still persist queue metadata so waiting/paused items survive reload
      try {
        await writeChunk(chunk, true);
      } catch {
        // Graceful degradation if Safari private mode blocks IndexedDB completely
      }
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
    db.close();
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
    db.close();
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
    db.close();
    const cutoff = Date.now() - 48 * 60 * 60 * 1000;
    return all
      .filter((r) => r.accountId === accountId && !r.failed && r.createdAt > cutoff)
      .sort((a, b) => a.createdAt - b.createdAt);
  } catch {
    return [];
  }
}

export async function deletePendingUpload(id: string): Promise<void> {
  try {
    const db = await openDB();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).delete(id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  } catch {
    // ignore
  }
}
