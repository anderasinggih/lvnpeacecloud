import { api } from './api';

export const LVN_DRAG_MIME = 'application/x-lvn-file-ids';

export function isInternalDrag(dt: DataTransfer | null): boolean {
  if (!dt) return false;
  return Array.from(dt.types || []).includes(LVN_DRAG_MIME);
}

export function getDraggedFileIds(dt: DataTransfer | null): string[] {
  if (!dt) return [];
  const raw = dt.getData(LVN_DRAG_MIME);
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

// Lightweight DOM File System Access types (Chrome/Edge/Arc/Brave) so 8,000+ queued files
// persist in IndexedDB as ~200-byte OS handles instead of copying gigabytes of blobs!
export interface FSHandleLike {
  kind: 'file' | 'directory';
  name: string;
  queryPermission?: (opts?: { mode?: 'read' | 'readwrite' }) => Promise<'granted' | 'denied' | 'prompt'>;
  requestPermission?: (opts?: { mode?: 'read' | 'readwrite' }) => Promise<'granted' | 'denied' | 'prompt'>;
}

export interface FSFileHandleLike extends FSHandleLike {
  kind: 'file';
  getFile: () => Promise<File>;
}

export interface FSDirHandleLike extends FSHandleLike {
  kind: 'directory';
  values: () => AsyncIterable<FSFileHandleLike | FSDirHandleLike>;
}

export interface QueuedUploadItem {
  file: File;
  relativeDir: string; // e.g. "" or "Vacation/Day 1"
  fileHandle?: FSFileHandleLike;
  rootDirHandle?: FSDirHandleLike;
}

interface FSEntry {
  isFile: boolean;
  isDirectory: boolean;
  name: string;
  file?: (cb: (f: File) => void, err?: (e: unknown) => void) => void;
  createReader?: () => { readEntries: (cb: (entries: FSEntry[]) => void, err?: (e: unknown) => void) => void };
}

function shouldSkipName(name: string): boolean {
  return name === '.DS_Store' || name === 'Thumbs.db' || name.startsWith('._');
}

function readAllDirectoryEntries(entry: FSEntry): Promise<FSEntry[]> {
  return new Promise((resolve) => {
    if (!entry.createReader) {
      resolve([]);
      return;
    }
    const reader = entry.createReader();
    const all: FSEntry[] = [];
    const readBatch = () => {
      reader.readEntries(
        (batch) => {
          if (!batch || batch.length === 0) {
            resolve(all);
            return;
          }
          all.push(...batch);
          readBatch();
        },
        () => resolve(all)
      );
    };
    readBatch();
  });
}

async function walkEntry(
  entry: FSEntry,
  dirPrefix: string,
  out: QueuedUploadItem[],
  onScanCount?: (count: number) => void
): Promise<void> {
  if (shouldSkipName(entry.name)) return;

  if (entry.isFile && entry.file) {
    const file = await new Promise<File | null>((resolve) => {
      entry.file!(
        (f) => resolve(f),
        () => resolve(null)
      );
    });
    if (file) {
      out.push({ file, relativeDir: dirPrefix });
      if (onScanCount && (out.length === 1 || out.length % 100 === 0)) {
        onScanCount(out.length);
      }
    }
    return;
  }

  if (entry.isDirectory) {
    const nextPrefix = dirPrefix ? `${dirPrefix}/${entry.name}` : entry.name;
    const children = await readAllDirectoryEntries(entry);
    for (const child of children) {
      await walkEntry(child, nextPrefix, out, onScanCount);
    }
  }
}

async function walkFSHandle(
  handle: FSFileHandleLike | FSDirHandleLike,
  dirPrefix: string,
  rootDirHandle: FSDirHandleLike | undefined,
  out: QueuedUploadItem[],
  onScanCount?: (count: number) => void
): Promise<void> {
  if (shouldSkipName(handle.name)) return;

  if (handle.kind === 'file') {
    try {
      const file = await handle.getFile();
      out.push({
        file,
        relativeDir: dirPrefix,
        fileHandle: handle,
        rootDirHandle,
      });
      if (onScanCount && (out.length === 1 || out.length % 100 === 0)) {
        onScanCount(out.length);
      }
    } catch {
      // skip unreadable OS file
    }
    return;
  }

  if (handle.kind === 'directory') {
    const nextPrefix = dirPrefix ? `${dirPrefix}/${handle.name}` : handle.name;
    const root = rootDirHandle || handle;
    try {
      for await (const child of handle.values()) {
        await walkFSHandle(child, nextPrefix, root, out, onScanCount);
      }
    } catch {
      // skip unreadable directory
    }
  }
}

/**
 * Extracts dropped files AND recursively walks dropped folders from macOS Finder / OS file managers.
 * Prefers FileSystemHandle (Chrome/Arc/Edge) so 8,000+ queued files persist cleanly across refreshes
 * without copying gigabytes into IndexedDB; gracefully falls back to webkitGetAsEntry on Safari/Firefox.
 */
export async function extractDroppedEntries(
  dt: DataTransfer,
  onScanCount?: (count: number) => void
): Promise<QueuedUploadItem[]> {
  const items = dt.items ? Array.from(dt.items) : [];

  // Snapshot handle promises OR legacy entries synchronously before any await (never call both on the same item in Chrome!)
  const hasHandleApi = items.some(
    (item) =>
      typeof (
        item as DataTransferItem & {
          getAsFileSystemHandle?: () => Promise<FSFileHandleLike | FSDirHandleLike | null>;
        }
      ).getAsFileSystemHandle === 'function'
  );

  const handlePromises: Array<Promise<FSFileHandleLike | FSDirHandleLike | null>> = [];
  const legacyEntries: FSEntry[] = [];
  const fallbackFiles = dt.files ? Array.from(dt.files) : [];

  for (const item of items) {
    if (hasHandleApi) {
      const asHandle = (
        item as DataTransferItem & {
          getAsFileSystemHandle?: () => Promise<FSFileHandleLike | FSDirHandleLike | null>;
        }
      ).getAsFileSystemHandle;
      if (typeof asHandle === 'function') {
        handlePromises.push(asHandle.call(item).catch(() => null));
      }
    } else {
      const getEntry = (item as DataTransferItem & { webkitGetAsEntry?: () => FSEntry | null }).webkitGetAsEntry;
      if (typeof getEntry === 'function') {
        const entry = getEntry.call(item);
        if (entry) legacyEntries.push(entry);
      }
    }
  }

  if (handlePromises.length > 0) {
    const handles = (await Promise.all(handlePromises)).filter(
      (h): h is FSFileHandleLike | FSDirHandleLike => Boolean(h)
    );
    if (handles.length > 0) {
      const out: QueuedUploadItem[] = [];
      for (const h of handles) {
        await walkFSHandle(h, '', undefined, out, onScanCount);
      }
      if (out.length > 0) return out;
    }
  }

  if (legacyEntries.length > 0) {
    const out: QueuedUploadItem[] = [];
    for (const entry of legacyEntries) {
      await walkEntry(entry, '', out, onScanCount);
    }
    return out;
  }

  const out: QueuedUploadItem[] = [];
  for (const file of fallbackFiles) {
    if (shouldSkipName(file.name)) continue;
    out.push({ file, relativeDir: '' });
  }
  return out;
}

/**
 * Walks a FileSystemDirectoryHandle returned by showDirectoryPicker() so folder uploads
 * retain persistent OS handles (enabling 1-click Resume All after page reloads).
 */
export async function walkDirectoryHandle(
  dirHandle: FSDirHandleLike,
  onScanCount?: (count: number) => void
): Promise<QueuedUploadItem[]> {
  const out: QueuedUploadItem[] = [];
  await walkFSHandle(dirHandle, '', undefined, out, onScanCount);
  return out;
}

export async function pickFolderWithHandles(
  onScanCount?: (count: number) => void
): Promise<QueuedUploadItem[] | null> {
  const picker = (
    window as unknown as {
      showDirectoryPicker?: (opts?: { mode?: 'read' | 'readwrite' }) => Promise<FSDirHandleLike>;
    }
  ).showDirectoryPicker;
  if (typeof picker !== 'function') return null;
  try {
    const dirHandle = await picker({ mode: 'read' });
    return await walkDirectoryHandle(dirHandle, onScanCount);
  } catch (err) {
    // AbortError means user cancelled picker -> return [] so caller does NOT fall back to <input>
    if (err instanceof DOMException && err.name === 'AbortError') return [];
    return null;
  }
}

/**
 * Extracts files from standard file input or folder input (`webkitdirectory`).
 */
export function extractInputFiles(fileList: FileList | null): QueuedUploadItem[] {
  if (!fileList || fileList.length === 0) return [];
  const out: QueuedUploadItem[] = [];
  for (const file of Array.from(fileList)) {
    if (shouldSkipName(file.name)) continue;
    const rel = (file as File & { webkitRelativePath?: string }).webkitRelativePath || '';
    const lastSlash = rel.lastIndexOf('/');
    const relativeDir = lastSlash > 0 ? rel.slice(0, lastSlash) : '';
    out.push({ file, relativeDir });
  }
  return out;
}

/**
 * Reuses or creates nested destination folders on Google Drive on demand using a single-flight Promise cache
 * so concurrent upload workers never create duplicate subfolders.
 */
export async function ensureFolderPath(
  accountId: number,
  baseParentId: string,
  relativeDir: string,
  cache: Map<string, Promise<string>>
): Promise<string> {
  if (!relativeDir) return baseParentId;
  const parts = relativeDir.split('/').filter(Boolean);
  let currParent = baseParentId;
  for (const seg of parts) {
    const key = `${currParent}/${seg}`;
    let pending = cache.get(key);
    if (!pending) {
      pending = api
        .ensureFolder(accountId, currParent, seg)
        .then((folder) => folder.id)
        .catch((err) => {
          cache.delete(key);
          throw err;
        });
      cache.set(key, pending);
    }
    currParent = await pending;
  }
  return currParent;
}
