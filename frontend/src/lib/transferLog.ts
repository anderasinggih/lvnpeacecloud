import type { TransferItem } from './types';

const MAX_LOG_ENTRIES = 150;

function logKey(accountId: number): string {
  return `lvn-transfer-log-${accountId}`;
}

export function isTerminalTransferStatus(status: TransferItem['status']): boolean {
  return status === 'done' || status === 'error' || status === 'skipped';
}

function readRawLog(accountId: number): TransferItem[] {
  if (!accountId) return [];
  try {
    const raw = localStorage.getItem(logKey(accountId));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is TransferItem =>
        Boolean(item) &&
        typeof item.id === 'string' &&
        typeof item.name === 'string' &&
        (item.direction === 'upload' || item.direction === 'download') &&
        isTerminalTransferStatus(item.status)
    );
  } catch {
    return [];
  }
}

function writeRawLog(accountId: number, items: TransferItem[]): void {
  if (!accountId) return;
  try {
    const trimmed = items.slice(0, MAX_LOG_ENTRIES);
    if (trimmed.length === 0) {
      localStorage.removeItem(logKey(accountId));
    } else {
      localStorage.setItem(logKey(accountId), JSON.stringify(trimmed));
    }
  } catch {
    // Ignore storage quota errors cleanly
  }
}

/**
 * Loads persistent transfer history (Failed, Completed, Skipped) for an account.
 * Strictly local log storage — never touches Google Drive files.
 */
export function loadTransferLog(accountId: number): TransferItem[] {
  return readRawLog(accountId).sort(
    (a, b) => (b.finishedAt ?? b.createdAt) - (a.finishedAt ?? a.createdAt)
  );
}

export function upsertTransferLog(accountId: number, item: TransferItem): void {
  if (!accountId || !isTerminalTransferStatus(item.status)) return;
  const entry: TransferItem = {
    id: item.id,
    direction: item.direction,
    name: item.name,
    progress: item.progress,
    transferredBytes: item.transferredBytes,
    totalBytes: item.totalBytes,
    status: item.status,
    error: item.error,
    createdAt: item.createdAt,
    finishedAt: item.finishedAt ?? Date.now(),
  };
  const existing = readRawLog(accountId).filter((x) => x.id !== entry.id);
  writeRawLog(accountId, [entry, ...existing]);
}

export function deleteTransferLogEntry(accountId: number, id: string): void {
  if (!accountId || !id) return;
  const existing = readRawLog(accountId);
  const next = existing.filter((x) => x.id !== id);
  if (next.length !== existing.length) {
    writeRawLog(accountId, next);
  }
}

export function clearTransferLog(
  accountId: number,
  scope: 'all' | 'failed' | 'history'
): void {
  if (!accountId) return;
  if (scope === 'all') {
    writeRawLog(accountId, []);
    return;
  }
  const existing = readRawLog(accountId);
  const next =
    scope === 'failed'
      ? existing.filter((x) => x.status !== 'error')
      : existing.filter((x) => x.status === 'error');
  writeRawLog(accountId, next);
}
