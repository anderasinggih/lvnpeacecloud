import { ArrowDown, ArrowUp, ChevronRight, PauseCircle } from 'lucide-react';
import { formatBytes } from '../../lib/format';
import type { TransferItem } from '../../lib/types';

interface TransferMiniPillProps {
  transfers: TransferItem[];
  hidden: boolean;
  onOpenTransfers: () => void;
}

/**
 * Compact 1-line floating pill while uploads/downloads are running (click to open /transfers).
 */
export function TransferMiniPill({ transfers, hidden, onOpenTransfers }: TransferMiniPillProps) {
  if (hidden) return null;
  const active = transfers.find((t) => t.status === 'active' || t.status === 'resuming');
  const waitingCount = transfers.filter((t) => t.status === 'waiting').length;
  const pausedCount = transfers.filter((t) => t.status === 'paused').length;

  if (!active && waitingCount === 0 && pausedCount === 0) return null;

  return (
    <button
      type="button"
      onClick={onOpenTransfers}
      className="ios-glass fixed bottom-24 md:bottom-11 right-3 sm:right-4 z-40 h-9 pl-3 pr-2.5 rounded-full flex items-center gap-2 text-xs hover:brightness-95 active:scale-[0.98] transition-all cursor-pointer max-w-[calc(100vw-24px)]"
    >
      <span
        className="w-5 h-5 rounded-full flex items-center justify-center shrink-0"
        style={{
          background: active ? 'var(--primary-soft)' : 'rgba(255, 159, 10, 0.16)',
          color: active ? 'var(--primary)' : 'var(--warning)',
        }}
      >
        {active ? (
          active.direction === 'upload' ? (
            <ArrowUp size={12} />
          ) : (
            <ArrowDown size={12} />
          )
        ) : (
          <PauseCircle size={12} />
        )}
      </span>

      {active ? (
        <span className="truncate mono text-[11px] font-medium">
          {active.totalBytes > 0
            ? `${formatBytes(active.transferredBytes)} / ${formatBytes(active.totalBytes)}`
            : formatBytes(active.transferredBytes)}
          {waitingCount > 0 ? ` · +${waitingCount}` : ''}
        </span>
      ) : (
        <span className="text-[11px] font-medium">
          {pausedCount > 0 ? `${pausedCount} paused` : `${waitingCount} waiting`}
        </span>
      )}

      <ChevronRight size={13} style={{ color: 'var(--ink-3)' }} className="shrink-0" />
    </button>
  );
}
