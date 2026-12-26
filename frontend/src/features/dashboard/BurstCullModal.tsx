import { useEffect, useState } from 'react';
import { Check, Maximize2 } from 'lucide-react';
import { useBodyScrollLock } from '../../hooks/useBodyScrollLock';
import { api } from '../../lib/api';
import { formatBytes, formatDateFull } from '../../lib/format';
import { hapticTap } from '../../lib/haptics';
import { playTrash } from '../../lib/sounds';
import type { BurstGroup, FileRecord } from '../../lib/types';
import { MediaThumb } from '../../ui/MediaThumb';

interface BurstCullModalProps {
  accountId: number;
  group: BurstGroup | null;
  onClose: () => void;
  onPreviewFile: (f: FileRecord) => void;
  onCompleted: (trashedCount: number, savedBytes: number) => void;
  onToast?: (msg: string) => void;
}

export function BurstCullModal({
  accountId,
  group,
  onClose,
  onPreviewFile,
  onCompleted,
  onToast,
}: BurstCullModalProps) {
  const open = Boolean(group);
  useBodyScrollLock(open);

  const [keepIds, setKeepIds] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!group || group.files.length === 0) {
      setKeepIds(new Set());
      return;
    }
    setKeepIds(new Set([group.files[0].id]));
  }, [group]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !busy) onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, busy, onClose]);

  if (!group) return null;

  const toggleKeep = (id: string) => {
    hapticTap();
    setKeepIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) {
        if (next.size <= 1) return prev;
        next.delete(id);
      } else {
        next.add(id);
      }
      return next;
    });
  };

  const discardFiles = group.files.filter((f) => !keepIds.has(f.id));
  const savedBytes = discardFiles.reduce((s, f) => s + (f.size || 0), 0);

  const handleApply = async () => {
    if (discardFiles.length === 0 || busy) return;
    setBusy(true);
    try {
      const res = await api.batchTrashFiles(
        accountId,
        discardFiles.map((f) => f.id),
        true
      );
      if (res.updated > 0) {
        playTrash();
        onCompleted(res.updated, savedBytes);
        onClose();
      } else {
        onToast?.(res.lastError || 'Failed to move photos to Trash');
      }
    } catch (err) {
      onToast?.(err instanceof Error ? err.message : 'Failed to move photos to Trash');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 sm:bg-black/60 sm:backdrop-blur-[2px] flex items-center justify-center sm:p-5 ios-backdrop-in"
      onClick={(e) => {
        if (e.target === e.currentTarget && !busy) onClose();
      }}
    >
      <div
        style={{ background: 'var(--bg)' }}
        className="w-full h-[100dvh] sm:w-full sm:max-w-2xl sm:h-auto sm:max-h-[86dvh] sm:rounded-2xl sm:b-all sm:shadow-2xl flex flex-col overflow-hidden"
      >
        <header
          style={{ background: 'var(--card)' }}
          className="shrink-0 pt-safe-lightbox sm:pt-3 pb-2.5 px-4 b-b flex items-center justify-between gap-3"
        >
          <button
            type="button"
            disabled={busy}
            onClick={onClose}
            style={{ color: 'var(--ink-2)' }}
            className="text-[13px] whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-40"
          >
            Cancel
          </button>

          <div className="min-w-0 text-center flex-1">
            <div className="text-[14px] font-semibold truncate">Select Best Shot</div>
            <div className="text-[11px] truncate" style={{ color: 'var(--ink-3)' }}>
              {formatDateFull(group.startTime)}
            </div>
          </div>

          <button
            type="button"
            disabled={busy || discardFiles.length === 0}
            onClick={() => void handleApply()}
            style={{ color: 'var(--error)' }}
            className="text-[13.5px] font-semibold whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-35"
          >
            {busy ? 'Moving...' : `Trash ${discardFiles.length}`}
          </button>
        </header>

        <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain p-2 sm:p-3">
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5">
            {group.files.map((f) => {
              const kept = keepIds.has(f.id);
              return (
                <div
                  key={f.id}
                  onClick={() => toggleKeep(f.id)}
                  className="relative aspect-square rounded-lg overflow-hidden bg-zinc-900 cursor-pointer select-none"
                >
                  <MediaThumb
                    accountId={accountId}
                    file={f}
                    thumbSize="lg"
                    deferMs={0}
                    className={`w-full h-full object-cover transition-opacity duration-150 ${
                      kept ? 'opacity-100' : 'opacity-50'
                    }`}
                    iconSize={28}
                  />

                  <button
                    type="button"
                    aria-label="Preview photo"
                    onClick={(e) => {
                      e.stopPropagation();
                      hapticTap();
                      onPreviewFile(f);
                    }}
                    className="absolute top-2 right-2 w-7 h-7 rounded-full bg-black/45 text-white flex items-center justify-center active:scale-90 transition-transform cursor-pointer"
                  >
                    <Maximize2 size={12} />
                  </button>

                  <span
                    className="absolute bottom-2 left-2 text-[10.5px] font-medium text-white mono pointer-events-none"
                    style={{ textShadow: '0 1px 3px rgba(0,0,0,0.85)' }}
                  >
                    {formatBytes(f.size)}
                  </span>

                  <span
                    style={
                      kept
                        ? { background: 'var(--primary)', borderColor: 'var(--primary)', color: '#ffffff' }
                        : { background: 'rgba(0, 0, 0, 0.28)', borderColor: 'rgba(255, 255, 255, 0.85)' }
                    }
                    className="absolute bottom-2 right-2 w-6 h-6 rounded-full border-[1.5px] flex items-center justify-center pointer-events-none transition-colors"
                  >
                    {kept && <Check size={13} strokeWidth={3} />}
                  </span>
                </div>
              );
            })}
          </div>
        </div>

        <footer
          style={{ background: 'var(--card)' }}
          className="shrink-0 b-t px-4 py-2.5 pb-safe sm:pb-2.5 flex items-center justify-between gap-3 text-xs"
        >
          <span className="truncate" style={{ color: 'var(--ink-3)' }}>
            Keep {keepIds.size} of {group.count}
          </span>
          <span className="mono whitespace-nowrap shrink-0" style={{ color: 'var(--ink-2)' }}>
            {discardFiles.length > 0 ? `Save ${formatBytes(savedBytes)}` : 'Nothing to trash'}
          </span>
        </footer>
      </div>
    </div>
  );
}
