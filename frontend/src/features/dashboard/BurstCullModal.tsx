import { useEffect, useState } from 'react';
import { Check, Eye, Trash2, X } from 'lucide-react';
import { api } from '../../lib/api';
import { formatBytes, formatDateFull } from '../../lib/format';
import { hapticTap } from '../../lib/haptics';
import { playTrash } from '../../lib/sounds';
import type { BurstGroup, FileRecord } from '../../lib/types';
import { MediaThumb } from '../../ui/MediaThumb';
import { Modal } from '../../ui/Modal';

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
  const [keepIds, setKeepIds] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!group || group.files.length === 0) {
      setKeepIds(new Set());
      return;
    }
    setKeepIds(new Set([group.files[0].id]));
  }, [group]);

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
    <Modal open={Boolean(group)} onClose={onClose} maxWidth="sm:max-w-2xl">
      <div className="p-4 sm:p-5 space-y-4 max-h-[88dvh] flex flex-col">
        <div className="flex items-start justify-between gap-3 shrink-0">
          <div className="min-w-0">
            <div className="text-sm font-semibold">Pick Best Shot ({group.count} photos)</div>
            <div className="text-xs mt-0.5" style={{ color: 'var(--ink-3)' }}>
              {formatDateFull(group.startTime)} · Tap photos to keep, rest go to Trash
            </div>
          </div>
          <button
            type="button"
            aria-label="Close"
            onClick={onClose}
            style={{ background: 'var(--surface)', color: 'var(--ink-2)' }}
            className="w-7 h-7 rounded-full flex items-center justify-center shrink-0 cursor-pointer"
          >
            <X size={14} />
          </button>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5 overflow-y-auto pr-0.5 flex-1 min-h-0">
          {group.files.map((f, idx) => {
            const kept = keepIds.has(f.id);
            return (
              <div
                key={f.id}
                onClick={() => toggleKeep(f.id)}
                style={{
                  borderColor: kept ? 'var(--primary)' : 'var(--border)',
                  background: 'var(--bg)',
                }}
                className={`relative rounded-xl border-2 overflow-hidden cursor-pointer transition-all ${
                  kept ? 'opacity-100' : 'opacity-65 hover:opacity-90'
                }`}
              >
                <div className="aspect-square bg-zinc-900 relative overflow-hidden">
                  <MediaThumb
                    accountId={accountId}
                    file={f}
                    thumbSize="lg"
                    deferMs={0}
                    className="w-full h-full object-cover"
                    iconSize={28}
                  />
                  <span
                    style={
                      kept
                        ? { background: 'var(--primary)', color: '#ffffff' }
                        : { background: 'rgba(0,0,0,0.45)', color: '#ffffff' }
                    }
                    className="absolute top-2 left-2 h-6 px-2 rounded-full text-[10.5px] font-semibold inline-flex items-center gap-1 backdrop-blur-xs"
                  >
                    {kept ? <Check size={11} strokeWidth={3} /> : null}
                    <span>{kept ? 'Keep' : 'Trash'}</span>
                  </span>

                  <button
                    type="button"
                    title="Zoom preview"
                    onClick={(e) => {
                      e.stopPropagation();
                      hapticTap();
                      onPreviewFile(f);
                    }}
                    className="absolute top-2 right-2 w-6.5 h-6.5 rounded-full bg-black/50 text-white flex items-center justify-center backdrop-blur-xs hover:bg-black/70 cursor-pointer"
                  >
                    <Eye size={12} />
                  </button>

                  {idx === 0 && (
                    <span className="absolute bottom-1.5 left-1.5 px-1.5 py-0.5 rounded-md bg-black/60 text-white text-[9.5px] font-medium backdrop-blur-xs">
                      Sharpest
                    </span>
                  )}
                </div>

                <div className="px-2 py-1.5 flex items-center justify-between gap-1.5 text-[10.5px]">
                  <span className="truncate font-medium">{f.name}</span>
                  <span className="mono shrink-0" style={{ color: 'var(--ink-3)' }}>
                    {formatBytes(f.size)}
                  </span>
                </div>
              </div>
            );
          })}
        </div>

        <div className="flex items-center justify-between gap-3 pt-2 b-t shrink-0">
          <div className="text-xs mono" style={{ color: 'var(--ink-3)' }}>
            Keep {keepIds.size} · Save {formatBytes(savedBytes)}
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="h-9 px-3.5 rounded-xl b-all text-xs font-medium cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={busy || discardFiles.length === 0}
              onClick={() => void handleApply()}
              style={{ background: 'var(--error)', color: '#ffffff' }}
              className="h-9 px-4 rounded-xl text-xs font-semibold inline-flex items-center gap-1.5 hover:brightness-95 disabled:opacity-45 cursor-pointer"
            >
              <Trash2 size={13} />
              <span>
                {busy
                  ? 'Moving...'
                  : `Trash ${discardFiles.length} ${discardFiles.length === 1 ? 'Photo' : 'Photos'}`}
              </span>
            </button>
          </div>
        </div>
      </div>
    </Modal>
  );
}
