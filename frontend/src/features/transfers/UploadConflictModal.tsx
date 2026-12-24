import { CopyPlus, FileWarning, RefreshCw, SkipForward } from 'lucide-react';
import { formatBytes } from '../../lib/format';
import type { ConflictResolution } from '../../lib/types';
import type { PendingUploadConflict } from '../../hooks/useTransferManager';
import { Modal } from '../../ui/Modal';

interface UploadConflictModalProps {
  conflict: PendingUploadConflict | null;
  onResolve: (mode: ConflictResolution) => void;
  onCancel: () => void;
}

const MAX_PREVIEW_ROWS = 40;

export function UploadConflictModal({
  conflict,
  onResolve,
  onCancel,
}: UploadConflictModalProps) {
  if (!conflict) return null;

  const totalCount = conflict.items.length;
  const conflictCount = conflict.conflicts.length;
  const newCount = Math.max(0, totalCount - conflictCount);
  const visible = conflict.conflicts.slice(0, MAX_PREVIEW_ROWS);
  const hiddenCount = Math.max(0, conflictCount - visible.length);

  const title =
    conflictCount === 1 && totalCount === 1
      ? `"${conflict.conflicts[0].name}" already exists`
      : totalCount === conflictCount
        ? `${conflictCount} ${conflictCount === 1 ? 'file already exists' : 'files already exist'}`
        : `${conflictCount} of ${totalCount} files already exist`;

  const subtitle =
    newCount > 0
      ? `${newCount} new ${newCount === 1 ? 'file' : 'files'} will upload normally.`
      : 'Choose how to handle existing files in this folder.';

  return (
    <Modal open={Boolean(conflict)} onClose={onCancel} maxWidth="sm:max-w-md">
      <div className="p-5 space-y-4">
        <div className="flex items-start gap-3">
          <div
            className="w-10 h-10 rounded-xl flex items-center justify-center shrink-0"
            style={{ background: 'rgba(255, 159, 10, 0.14)', color: 'var(--warning)' }}
          >
            <FileWarning size={19} />
          </div>
          <div className="min-w-0 flex-1 space-y-0.5">
            <h3 className="text-[15px] font-semibold leading-snug break-words">{title}</h3>
            <p className="text-xs leading-relaxed" style={{ color: 'var(--ink-2)' }}>
              {subtitle}
            </p>
          </div>
        </div>

        {/* Compact preview of conflicting files */}
        <div
          style={{ background: 'var(--surface)' }}
          className="rounded-xl b-all max-h-44 overflow-y-auto divide-y divide-[var(--border)]"
        >
          {visible.map((c) => {
            const label = c.relativeDir ? `${c.relativeDir}/${c.name}` : c.name;
            return (
              <div
                key={`${c.index}-${c.existingFileId}`}
                className="px-3 py-2 flex items-center justify-between gap-2 text-xs"
              >
                <span className="truncate font-medium min-w-0">{label}</span>
                <span className="mono text-[11px] shrink-0 flex items-center gap-1.5" style={{ color: 'var(--ink-3)' }}>
                  {c.existingSize > 0 && <span>{formatBytes(c.existingSize)}</span>}
                  {c.sameSize && (
                    <span
                      style={{ background: 'var(--card)', color: 'var(--ink-2)' }}
                      className="px-1.5 py-0.5 rounded text-[10px]"
                    >
                      Same size
                    </span>
                  )}
                </span>
              </div>
            );
          })}
          {hiddenCount > 0 && (
            <div className="px-3 py-2 text-[11px] text-center" style={{ color: 'var(--ink-3)' }}>
              +{hiddenCount} more {hiddenCount === 1 ? 'file' : 'files'}
            </div>
          )}
        </div>

        {/* 3 Finder-style resolution actions */}
        <div className="space-y-2 pt-0.5">
          <button
            type="button"
            onClick={() => onResolve('skip')}
            style={{ background: 'var(--primary)', color: 'var(--primary-ink)' }}
            className="w-full h-10 px-4 rounded-xl text-xs font-medium inline-flex items-center justify-center gap-2 hover:brightness-95 cursor-pointer"
          >
            <SkipForward size={14} />
            <span>
              {newCount > 0
                ? `Skip Existing (upload ${newCount} new)`
                : 'Skip Existing'}
            </span>
          </button>

          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => onResolve('replace')}
              style={{ background: 'var(--surface)', color: 'var(--ink)' }}
              className="h-9.5 px-3 rounded-xl b-all text-xs font-medium inline-flex items-center justify-center gap-1.5 hover:brightness-95 cursor-pointer"
            >
              <RefreshCw size={13} />
              <span>Replace</span>
            </button>
            <button
              type="button"
              onClick={() => onResolve('keep_both')}
              style={{ background: 'var(--surface)', color: 'var(--ink)' }}
              className="h-9.5 px-3 rounded-xl b-all text-xs font-medium inline-flex items-center justify-center gap-1.5 hover:brightness-95 cursor-pointer"
            >
              <CopyPlus size={13} />
              <span>Keep Both</span>
            </button>
          </div>

          <button
            type="button"
            onClick={onCancel}
            style={{ color: 'var(--ink-3)' }}
            className="w-full py-1.5 text-xs font-medium hover:opacity-80 cursor-pointer"
          >
            Cancel
          </button>
        </div>
      </div>
    </Modal>
  );
}
