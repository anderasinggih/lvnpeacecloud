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

export interface QueuedUploadItem {
  file: File;
  relativeDir: string; // e.g. "" or "Vacation/Day 1"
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

async function walkEntry(entry: FSEntry, dirPrefix: string, out: QueuedUploadItem[]): Promise<void> {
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
    }
    return;
  }

  if (entry.isDirectory) {
    const nextPrefix = dirPrefix ? `${dirPrefix}/${entry.name}` : entry.name;
    const children = await readAllDirectoryEntries(entry);
    for (const child of children) {
      await walkEntry(child, nextPrefix, out);
    }
  }
}

/**
 * Extracts dropped files AND recursively walks dropped folders from macOS Finder / OS file managers.
 */
export async function extractDroppedEntries(dt: DataTransfer): Promise<QueuedUploadItem[]> {
  const items = dt.items ? Array.from(dt.items) : [];
  const entries: FSEntry[] = [];
  for (const item of items) {
    const getEntry = (item as DataTransferItem & { webkitGetAsEntry?: () => FSEntry | null }).webkitGetAsEntry;
    if (typeof getEntry === 'function') {
      const entry = getEntry.call(item);
      if (entry) entries.push(entry);
    }
  }

  if (entries.length > 0) {
    const out: QueuedUploadItem[] = [];
    for (const entry of entries) {
      await walkEntry(entry, '', out);
    }
    return out;
  }

  return extractInputFiles(dt.files);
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
 * Creates nested destination folders on Google Drive on demand using a single-flight Promise cache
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
        .createFolder(accountId, currParent, seg)
        .then((created) => created.id)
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
