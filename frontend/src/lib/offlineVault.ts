import { api } from './api';
import type { FileRecord } from './types';

export const OFFLINE_CACHE_NAME = 'lvn-cloud-offline-v1';
const META_KEY = 'lvn-offline-items-v1';
const EVENT_NAME = 'lvn-offline-changed';

export interface OfflineItemMeta {
  id: string;
  accountId: number;
  name: string;
  mimeType: string;
  fileType: string;
  size: number;
  savedAt: number;
}

function readMeta(): OfflineItemMeta[] {
  try {
    const raw = localStorage.getItem(META_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function writeMeta(items: OfflineItemMeta[]) {
  try {
    localStorage.setItem(META_KEY, JSON.stringify(items));
  } catch {}
  window.dispatchEvent(new CustomEvent(EVENT_NAME));
}

export function subscribeOfflineVault(cb: () => void): () => void {
  window.addEventListener(EVENT_NAME, cb);
  return () => window.removeEventListener(EVENT_NAME, cb);
}

export function listOfflineItems(): OfflineItemMeta[] {
  return readMeta().sort((a, b) => b.savedAt - a.savedAt);
}

export function isPinnedOffline(fileId: string): boolean {
  return readMeta().some((x) => x.id === fileId);
}

export function getOfflineTotalBytes(): number {
  return readMeta().reduce((sum, x) => sum + (x.size || 0), 0);
}

export async function pinFileOffline(accountId: number, file: FileRecord): Promise<void> {
  if (typeof caches === 'undefined') {
    throw new Error('Offline cache is unavailable in this browser');
  }
  if (file.size > 150 * 1024 * 1024) {
    throw new Error('Offline pin supports files up to 150 MB');
  }
  const cache = await caches.open(OFFLINE_CACHE_NAME);
  const streamUrl = api.streamUrl(accountId, file.id);
  const resp = await fetch(streamUrl, { credentials: 'include' });
  if (!resp.ok) {
    throw new Error(`Failed to download file (${resp.status})`);
  }
  await cache.put(new Request(streamUrl, { method: 'GET' }), resp.clone());

  if (file.fileType === 'image' || file.fileType === 'video') {
    const thumbSm = api.thumbnailUrl(accountId, file.id, 'sm');
    fetch(thumbSm, { credentials: 'include' })
      .then((r) => (r.ok ? cache.put(new Request(thumbSm, { method: 'GET' }), r) : undefined))
      .catch(() => {});
  }

  const next = readMeta().filter((x) => x.id !== file.id);
  next.push({
    id: file.id,
    accountId,
    name: file.name,
    mimeType: file.mimeType,
    fileType: file.fileType,
    size: file.size,
    savedAt: Date.now(),
  });
  writeMeta(next);
}

export async function unpinFileOffline(accountId: number, fileId: string): Promise<void> {
  if (typeof caches !== 'undefined') {
    const cache = await caches.open(OFFLINE_CACHE_NAME);
    await cache.delete(api.streamUrl(accountId, fileId)).catch(() => {});
    await cache.delete(api.thumbnailUrl(accountId, fileId, 'sm')).catch(() => {});
  }
  writeMeta(readMeta().filter((x) => x.id !== fileId));
}

export async function clearOfflineVault(): Promise<void> {
  if (typeof caches !== 'undefined') {
    await caches.delete(OFFLINE_CACHE_NAME).catch(() => {});
  }
  writeMeta([]);
}
