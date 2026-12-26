import { useEffect, useState } from 'react';
import { LiquiGlass } from '@liqui-design/glass';
import {
  ArrowDown,
  ArrowUp,
  ChevronDown,
  ChevronUp,
  Clock,
  ExternalLink,
  Loader2,
  PauseCircle,
  RotateCw,
  X,
} from 'lucide-react';
import type { BatchProgress, PreparingStatus } from '../../hooks/useTransferManager';
import { formatBytes, formatEta, formatEtaSeconds } from '../../lib/format';
import type { TransferItem } from '../../lib/types';
import { TransferProgressFill } from './TransferProgressFill';

interface TransferMiniPillProps {
  transfers: TransferItem[];
  batchProgress: BatchProgress | null;
  preparing: PreparingStatus | null;
  hidden: boolean;
  onOpenTransfers: () => void;
  onCancel: (id: string) => void;
  onResumePaused: (id: string) => void;
  onResumeAllPaused: () => void;
}

export function TransferMiniPill({
  transfers,
  batchProgress,
  preparing,
  hidden,
  onOpenTransfers,
  onCancel,
  onResumePaused,
  onResumeAllPaused,
}: TransferMiniPillProps) {
  const [expanded, setExpanded] = useState(false);

  const activeItems = transfers.filter((t) => t.status === 'active' || t.status === 'resuming');
  const waitingItems = transfers.filter((t) => t.status === 'waiting');
  const pausedItems = transfers.filter((t) => t.status === 'paused');
  const liveItems = [...activeItems, ...waitingItems, ...pausedItems];
  const hasLive = liveItems.length > 0;

  useEffect(() => {
    if (!hasLive || hidden) setExpanded(false);
  }, [hasLive, hidden]);

  useEffect(() => {
    if (!expanded) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setExpanded(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [expanded]);

  if (preparing && !expanded) {
    const label =
      preparing.phase === 'checking'
        ? `Checking ${preparing.count.toLocaleString()} files…`
        : preparing.count > 0
          ? `Scanning ${preparing.count.toLocaleString()} files…`
          : 'Scanning files…';
    return (
      <div className="fixed ios-above-dock md:bottom-11 right-3 sm:right-4 z-40 max-w-[calc(100vw-24px)]">
        <LiquiGlass
          radius={18}
          corner="round"
          frost={0.28}
          refraction={48}
          bezel={13}
          elevated
          className="h-9"
          contentClassName="h-full px-3 flex items-center gap-2 text-xs"
        >
          <Loader2 size={14} className="animate-spin shrink-0" style={{ color: 'var(--primary)' }} />
          <span className="mono text-[11px] font-medium truncate">{label}</span>
        </LiquiGlass>
      </div>
    );
  }

  if (hidden || !hasLive) return null;

  const primary = activeItems[0] || pausedItems[0] || waitingItems[0];
  const queueItems = [...activeItems, ...waitingItems];
  const totalBatchBytes =
    batchProgress?.totalBytes ?? queueItems.reduce((acc, t) => acc + (t.totalBytes || 0), 0);
  const transferredBatchBytes =
    batchProgress?.transferredBytes ??
    queueItems.reduce(
      (acc, t) => acc + Math.min(t.transferredBytes || 0, t.totalBytes || t.transferredBytes || 0),
      0
    );
  const effectiveSpeed = batchProgress?.speedBps ?? 0;
  const overallPct =
    totalBatchBytes > 0 ? Math.min(99, Math.round((transferredBatchBytes / totalBatchBytes) * 100)) : 0;
  const batchEta = formatEtaSeconds(batchProgress?.etaSeconds);

  const uploadingCount = liveItems.filter((t) => t.direction === 'upload').length;
  const downloadingCount = liveItems.filter((t) => t.direction === 'download').length;

  const headerTitle =
    activeItems.length > 0
      ? uploadingCount > 0 && downloadingCount === 0
        ? queueItems.length === 1
          ? 'Uploading 1 file'
          : `Uploading ${queueItems.length} files`
        : downloadingCount > 0 && uploadingCount === 0
          ? queueItems.length === 1
            ? 'Downloading 1 file'
            : `Downloading ${queueItems.length} files`
          : `${queueItems.length} transfers`
      : pausedItems.length > 0
        ? `${pausedItems.length} paused`
        : `${waitingItems.length} waiting`;

  if (!expanded) {
    return (
      <div className="fixed ios-above-dock md:bottom-11 right-3 sm:right-4 z-40 max-w-[calc(100vw-24px)]">
        <LiquiGlass
          radius={18}
          corner="round"
          frost={0.28}
          refraction={48}
          bezel={13}
          elevated
          className="h-9 hover:brightness-95 active:scale-[0.98] transition-all cursor-pointer"
          contentClassName="h-full"
        >
          <button
            type="button"
            onClick={() => setExpanded(true)}
            className="h-full pl-2.5 pr-2.5 flex items-center gap-2 text-xs cursor-pointer max-w-full"
          >
            <span
              className="w-5 h-5 rounded-full flex items-center justify-center shrink-0"
              style={{
                background: activeItems.length > 0 ? 'var(--primary-soft)' : 'rgba(255, 159, 10, 0.16)',
                color: activeItems.length > 0 ? 'var(--primary)' : 'var(--warning)',
              }}
            >
              {activeItems.length > 0 ? (
                primary.direction === 'upload' ? (
                  <ArrowUp size={12} />
                ) : (
                  <ArrowDown size={12} />
                )
              ) : (
                <PauseCircle size={12} />
              )}
            </span>

            {activeItems.length > 0 ? (
              <span className="truncate mono text-[11px] font-medium flex items-center gap-1.5">
                <span>
                  {totalBatchBytes > 0
                    ? `${formatBytes(transferredBatchBytes)} / ${formatBytes(totalBatchBytes)}`
                    : formatBytes(transferredBatchBytes)}
                </span>
                {batchEta && (
                  <span style={{ color: 'var(--ink-3)' }}>· ~{batchEta}</span>
                )}
                {queueItems.length > 1 && (
                  <span style={{ color: 'var(--ink-3)' }}>· {queueItems.length}</span>
                )}
              </span>
            ) : (
              <span className="text-[11px] font-medium">
                {pausedItems.length > 0 ? `${pausedItems.length} paused` : `${waitingItems.length} waiting`}
              </span>
            )}

            <ChevronUp size={13} style={{ color: 'var(--ink-3)' }} className="shrink-0" />
          </button>
        </LiquiGlass>
      </div>
    );
  }

  return (
    <div
      style={{ background: 'var(--card)' }}
      className="fixed ios-above-dock md:bottom-11 right-3 sm:right-4 z-40 w-[calc(100vw-24px)] max-w-[348px] rounded-2xl b-all shadow-2xl overflow-hidden flex flex-col"
    >
      <div className="relative overflow-hidden px-3 py-2 b-b flex items-center justify-between gap-2">
        {activeItems.length > 0 && (
          <TransferProgressFill
            progress={overallPct}
            indeterminate={totalBatchBytes <= 0}
            subtle
          />
        )}
        <div className="relative z-10 min-w-0 flex-1">
          <div className="text-xs font-semibold truncate">{headerTitle}</div>
          <div className="mono text-[10.5px] truncate flex items-center gap-1" style={{ color: 'var(--ink-3)' }}>
            {totalBatchBytes > 0 ? (
              <span>
                {formatBytes(transferredBatchBytes)} / {formatBytes(totalBatchBytes)}
              </span>
            ) : (
              <span>{formatBytes(transferredBatchBytes)}</span>
            )}
            {effectiveSpeed > 0 && (
              <>
                <span>·</span>
                <span>{formatBytes(effectiveSpeed)}/s</span>
              </>
            )}
            {batchEta && (
              <>
                <span>·</span>
                <span style={{ color: 'var(--ink-2)' }}>~{batchEta} left</span>
              </>
            )}
          </div>
        </div>

        <div className="relative z-10 flex items-center gap-1 shrink-0">
          {pausedItems.length > 0 && activeItems.length === 0 && (
            <button
              type="button"
              onClick={onResumeAllPaused}
              style={{ background: 'var(--primary)', color: 'var(--primary-ink)' }}
              className="h-7 px-2.5 rounded-full text-[11px] font-medium inline-flex items-center gap-1 hover:brightness-95 cursor-pointer"
            >
              <RotateCw size={10.5} />
              <span>Resume</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => {
              setExpanded(false);
              onOpenTransfers();
            }}
            style={{ background: 'var(--surface)', color: 'var(--primary)' }}
            className="h-7 px-2.5 rounded-full text-[11px] font-medium inline-flex items-center gap-1 hover:brightness-95 cursor-pointer"
          >
            <span>Details</span>
            <ExternalLink size={10.5} />
          </button>
          <button
            type="button"
            title="Minimize"
            onClick={() => setExpanded(false)}
            style={{ color: 'var(--ink-3)' }}
            className="w-7 h-7 rounded-full hover:bg-[var(--hover)] flex items-center justify-center cursor-pointer"
          >
            <ChevronDown size={15} />
          </button>
        </div>
      </div>

      <div className="max-h-60 overflow-y-auto divide-y divide-[var(--border)]">
        {liveItems.slice(0, 30).map((item) => {
          const isRunning = item.status === 'active' || item.status === 'resuming';
          const isUp = item.direction === 'upload';
          const itemRemaining = Math.max(0, item.totalBytes - item.transferredBytes);
          const itemEta = isRunning ? formatEta(itemRemaining, item.speedBps) : '';

          return (
            <div key={item.id} className="relative overflow-hidden px-3 py-1.5">
              {(isRunning || item.status === 'paused') && (
                <TransferProgressFill
                  progress={item.progress}
                  paused={item.status === 'paused'}
                  indeterminate={item.totalBytes <= 0}
                />
              )}
              <div className="relative z-10 flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0 flex-1">
                  <span
                    className="w-5.5 h-5.5 rounded-full flex items-center justify-center shrink-0"
                    style={{
                      background:
                        item.status === 'paused' ? 'rgba(255, 159, 10, 0.14)' : 'var(--primary-soft)',
                      color: item.status === 'paused' ? 'var(--warning)' : 'var(--primary)',
                    }}
                  >
                    {item.status === 'waiting' ? (
                      <Clock size={11} />
                    ) : item.status === 'paused' ? (
                      <PauseCircle size={11} />
                    ) : isUp ? (
                      <ArrowUp size={11} />
                    ) : (
                      <ArrowDown size={11} />
                    )}
                  </span>

                  <div className="min-w-0 flex-1">
                    <div className="text-[11.5px] font-medium leading-tight truncate">{item.name}</div>
                    <div className="mono text-[10px] leading-tight truncate mt-0.5" style={{ color: 'var(--ink-3)' }}>
                      {item.status === 'waiting' ? (
                        <>Waiting{item.totalBytes > 0 ? ` · ${formatBytes(item.totalBytes)}` : ''}</>
                      ) : item.status === 'paused' ? (
                        <>
                          Paused · {item.progress}%
                          {item.totalBytes > 0 ? ` (${formatBytes(item.totalBytes)})` : ''}
                        </>
                      ) : (
                        <>
                          {item.totalBytes > 0
                            ? `${formatBytes(item.transferredBytes)} / ${formatBytes(item.totalBytes)}`
                            : formatBytes(item.transferredBytes)}
                          {item.speedBps && item.speedBps > 0 ? ` · ${formatBytes(item.speedBps)}/s` : ''}
                          {itemEta ? ` · ~${itemEta}` : ''}
                        </>
                      )}
                    </div>
                  </div>
                </div>

                <div className="relative z-10 flex items-center gap-1 shrink-0">
                  {isRunning && item.totalBytes > 0 && (
                    <span className="mono text-[10.5px] font-medium" style={{ color: 'var(--ink-2)' }}>
                      {item.progress}%
                    </span>
                  )}
                  {item.status === 'paused' && (
                    <button
                      type="button"
                      onClick={() => onResumePaused(item.id)}
                      style={{ background: 'var(--primary-soft)', color: 'var(--primary)' }}
                      className="h-6 px-2 rounded-full text-[10.5px] font-medium inline-flex items-center gap-1 cursor-pointer"
                    >
                      <RotateCw size={10} />
                      <span>Resume</span>
                    </button>
                  )}
                  <button
                    type="button"
                    title="Cancel"
                    onClick={() => onCancel(item.id)}
                    style={{ color: 'var(--ink-3)' }}
                    className="w-6 h-6 rounded-full hover:bg-[var(--hover)] flex items-center justify-center cursor-pointer"
                  >
                    <X size={12.5} />
                  </button>
                </div>
              </div>
            </div>
          );
        })}

        {liveItems.length > 30 && (
          <button
            type="button"
            onClick={() => {
              setExpanded(false);
              onOpenTransfers();
            }}
            style={{ color: 'var(--primary)' }}
            className="w-full py-2 text-[11px] font-medium text-center hover:bg-[var(--hover)] cursor-pointer"
          >
            +{liveItems.length - 30} more — open Details
          </button>
        )}
      </div>
    </div>
  );
}
