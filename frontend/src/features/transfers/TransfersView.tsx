import { useState } from 'react';
import {
  AlertCircle,
  ArrowDown,
  ArrowUp,
  CheckCircle2,
  Clock,
  PauseCircle,
  RotateCw,
  SkipForward,
  Trash2,
  X,
} from 'lucide-react';
import type { BatchProgress } from '../../hooks/useTransferManager';
import { formatBytes, formatDate, formatEta, formatEtaSeconds } from '../../lib/format';
import type { TransferItem } from '../../lib/types';

interface TransfersViewProps {
  transfers: TransferItem[];
  batchProgress: BatchProgress | null;
  onCancel: (id: string) => void;
  onCancelAllQueued: () => void;
  onResumePaused: (id: string) => void;
  onResumeAllPaused: () => void;
  onRetry: (id: string) => void;
  onRetryAllFailed: () => void;
  onClearLogs: (scope: 'all' | 'failed' | 'history') => void;
}

const INITIAL_SECTION_ROWS = 80;

type ViewFilter = 'all' | 'upload' | 'download' | 'failed';

function TransferRow({
  item,
  onCancel,
  onResumePaused,
  onRetry,
}: {
  item: TransferItem;
  onCancel: (id: string) => void;
  onResumePaused: (id: string) => void;
  onRetry?: (id: string) => void;
}) {
  const isUp = item.direction === 'upload';
  const isRunning = item.status === 'active' || item.status === 'resuming';
  const remaining = Math.max(0, item.totalBytes - item.transferredBytes);
  const eta = isRunning ? formatEta(remaining, item.speedBps) : '';
  const isLogEntry = item.status === 'done' || item.status === 'error' || item.status === 'skipped';
  const timestamp = isLogEntry ? formatDate(new Date(item.finishedAt ?? item.createdAt).toISOString()) : '';

  const iconBg =
    item.status === 'error'
      ? 'rgba(255, 69, 58, 0.14)'
      : item.status === 'done'
        ? 'rgba(48, 209, 88, 0.14)'
        : item.status === 'skipped'
          ? 'var(--surface)'
          : 'var(--primary-soft)';

  const iconColor =
    item.status === 'error'
      ? 'var(--error)'
      : item.status === 'done'
        ? 'var(--success)'
        : item.status === 'skipped'
          ? 'var(--ink-2)'
          : 'var(--primary)';

  return (
    <div className="relative overflow-hidden px-4 py-3">
      {(isRunning || item.status === 'paused') && (
        <div
          aria-hidden="true"
          className="absolute inset-y-0 left-0 pointer-events-none transition-[width] duration-200 ease-out"
          style={{
            width: item.totalBytes > 0 ? `${Math.max(3, item.progress)}%` : '100%',
            background:
              item.status === 'paused'
                ? 'rgba(255, 159, 10, 0.11)'
                : 'rgba(10, 132, 255, 0.12)',
            borderRight:
              item.totalBytes > 0 && item.progress > 0 && item.progress < 100
                ? item.status === 'paused'
                  ? '1px solid rgba(255, 159, 10, 0.28)'
                  : '1px solid rgba(10, 132, 255, 0.25)'
                : 'none',
          }}
        />
      )}

      <div className="relative z-10 flex items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0 flex-1">
          <div
            className="w-8 h-8 rounded-full flex items-center justify-center shrink-0"
            style={{ background: iconBg, color: iconColor }}
          >
            {item.status === 'done' ? (
              <CheckCircle2 size={15} />
            ) : item.status === 'error' ? (
              <AlertCircle size={15} />
            ) : item.status === 'skipped' ? (
              <SkipForward size={15} />
            ) : item.status === 'waiting' ? (
              <Clock size={15} />
            ) : item.status === 'paused' ? (
              <PauseCircle size={15} />
            ) : isUp ? (
              <ArrowUp size={15} />
            ) : (
              <ArrowDown size={15} />
            )}
          </div>

          <div className="min-w-0 flex-1 md:flex md:items-center md:justify-between md:gap-4">
            <div className="min-w-0 flex-1">
              <div className="text-[13px] font-medium truncate">{item.name}</div>
              {item.status === 'error' && (
                <div className="text-[11px] truncate" style={{ color: 'var(--error)' }}>
                  {item.error || 'Failed'}
                </div>
              )}
            </div>

            <div
              className="mono text-[11px] flex flex-wrap items-center gap-1.5 md:justify-end md:shrink-0 mt-0.5 md:mt-0"
              style={{ color: 'var(--ink-3)' }}
            >
              <span>{isUp ? 'Upload' : 'Download'}</span>
              <span>·</span>
              {item.status === 'waiting' ? (
                <span>Waiting{item.totalBytes > 0 ? ` · ${formatBytes(item.totalBytes)}` : ''}</span>
              ) : item.status === 'done' ? (
                <span>{item.totalBytes > 0 ? formatBytes(item.totalBytes) : 'Complete'}</span>
              ) : item.status === 'skipped' ? (
                <span>
                  Skipped{item.totalBytes > 0 ? ` · ${formatBytes(item.totalBytes)}` : ''}
                </span>
              ) : item.status === 'error' ? (
                <span>{item.totalBytes > 0 ? formatBytes(item.totalBytes) : 'Failed'}</span>
              ) : item.totalBytes > 0 ? (
                <span>
                  {formatBytes(item.transferredBytes)} / {formatBytes(item.totalBytes)}
                </span>
              ) : (
                <span>{formatBytes(item.transferredBytes)}</span>
              )}
              {isRunning && item.speedBps && item.speedBps > 0 && (
                <>
                  <span>·</span>
                  <span>
                    {formatBytes(item.speedBps)}/s{eta ? ` · ~${eta} left` : ''}
                  </span>
                </>
              )}
              {timestamp && (
                <>
                  <span>·</span>
                  <span>{timestamp}</span>
                </>
              )}
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {isRunning && (
            <span className="mono text-xs font-medium w-9 text-right" style={{ color: 'var(--ink-2)' }}>
              {item.totalBytes > 0 ? `${item.progress}%` : '…'}
            </span>
          )}
          {item.status === 'paused' && (
            <button
              type="button"
              onClick={() => onResumePaused(item.id)}
              style={{ background: 'var(--primary-soft)', color: 'var(--primary)' }}
              className="h-7 px-2.5 rounded-full text-[11px] font-medium inline-flex items-center gap-1 cursor-pointer"
            >
              <RotateCw size={11} />
              <span>Resume</span>
            </button>
          )}
          {item.status === 'error' && item.direction === 'upload' && onRetry && (
            <button
              type="button"
              onClick={() => onRetry(item.id)}
              style={{ background: 'var(--primary-soft)', color: 'var(--primary)' }}
              className="h-7 px-2.5 rounded-full text-[11px] font-medium inline-flex items-center gap-1 hover:brightness-95 cursor-pointer"
            >
              <RotateCw size={11} />
              <span>Retry</span>
            </button>
          )}
          <button
            type="button"
            title={isLogEntry ? 'Remove log entry (keeps Drive file)' : 'Cancel'}
            onClick={() => onCancel(item.id)}
            style={{ color: 'var(--ink-3)' }}
            className="w-7 h-7 rounded-full hover:bg-[var(--hover)] flex items-center justify-center cursor-pointer"
          >
            <X size={14} />
          </button>
        </div>
      </div>
    </div>
  );
}

export function TransfersView({
  transfers,
  batchProgress,
  onCancel,
  onCancelAllQueued,
  onResumePaused,
  onResumeAllPaused,
  onRetry,
  onRetryAllFailed,
  onClearLogs,
}: TransfersViewProps) {
  const [filter, setFilter] = useState<ViewFilter>('all');
  const [waitingLimit, setWaitingLimit] = useState(INITIAL_SECTION_ROWS);
  const [pausedLimit, setPausedLimit] = useState(INITIAL_SECTION_ROWS);
  const [historyLimit, setHistoryLimit] = useState(INITIAL_SECTION_ROWS);

  const totalFailed = transfers.filter((t) => t.status === 'error').length;
  const totalHistory = transfers.filter((t) => t.status === 'done' || t.status === 'skipped').length;
  const hasAnyLogs = totalFailed > 0 || totalHistory > 0;

  const filtered =
    filter === 'all'
      ? transfers
      : filter === 'failed'
        ? transfers.filter((t) => t.status === 'error')
        : transfers.filter((t) => t.direction === filter);

  const active = filtered.filter((t) => t.status === 'active' || t.status === 'resuming');
  const waiting = filtered.filter((t) => t.status === 'waiting');
  const paused = filtered.filter((t) => t.status === 'paused');
  const failed = filtered.filter((t) => t.status === 'error');
  const history = filtered.filter((t) => t.status === 'done' || t.status === 'skipped');

  const hasLiveColumn = active.length > 0 || waiting.length > 0 || paused.length > 0;
  const hasLogColumn = failed.length > 0 || history.length > 0;
  const splitDesktop = hasLiveColumn && hasLogColumn;

  const queueItems = [...active, ...waiting];
  const combinedSpeed = batchProgress?.speedBps ?? 0;
  const totalBatchBytes =
    batchProgress?.totalBytes ?? queueItems.reduce((acc, t) => acc + (t.totalBytes || 0), 0);
  const transferredBatchBytes =
    batchProgress?.transferredBytes ??
    queueItems.reduce(
      (acc, t) => acc + Math.min(t.transferredBytes || 0, t.totalBytes || t.transferredBytes || 0),
      0
    );
  const totalEta = formatEtaSeconds(batchProgress?.etaSeconds);

  return (
    <div className="w-full space-y-5 pb-6">
      {/* Top Filter Chips + Batch Summary + Clear Logs (Full Desktop Width) */}
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <div className="flex items-center gap-1.5 flex-wrap">
          {(
            [
              ['all', 'All'],
              ['upload', 'Uploads'],
              ['download', 'Downloads'],
              ['failed', totalFailed > 0 ? `Failed (${totalFailed})` : 'Failed'],
            ] as Array<[ViewFilter, string]>
          ).map(([key, label]) => {
            const selected = filter === key;
            return (
              <button
                key={key}
                type="button"
                onClick={() => setFilter(key)}
                style={
                  selected
                    ? { background: 'var(--primary)', color: 'var(--primary-ink)', borderColor: 'var(--primary)' }
                    : {
                        background: 'var(--card)',
                        color: key === 'failed' && totalFailed > 0 ? 'var(--error)' : 'var(--ink-2)',
                        borderColor: 'var(--border)',
                      }
                }
                className="px-3 py-1 rounded-full text-xs border font-medium transition-colors cursor-pointer"
              >
                {label}
              </button>
            );
          })}
        </div>

        <div className="flex items-center gap-3">
          {active.length > 0 && (combinedSpeed > 0 || totalEta) && (
            <div className="hidden sm:flex items-center gap-1.5 mono text-xs" style={{ color: 'var(--ink-2)' }}>
              {totalBatchBytes > 0 && (
                <span>
                  {formatBytes(transferredBatchBytes)} / {formatBytes(totalBatchBytes)}
                </span>
              )}
              {combinedSpeed > 0 && (
                <>
                  <span>·</span>
                  <span>{formatBytes(combinedSpeed)}/s</span>
                </>
              )}
              {totalEta && (
                <>
                  <span>·</span>
                  <span style={{ color: 'var(--primary)' }}>~{totalEta} left</span>
                </>
              )}
            </div>
          )}

          {hasAnyLogs && (
            <button
              type="button"
              onClick={() => onClearLogs(filter === 'failed' ? 'failed' : 'all')}
              style={{ color: 'var(--ink-2)', background: 'var(--card)', borderColor: 'var(--border)' }}
              className="px-3 py-1 rounded-full border text-xs font-medium inline-flex items-center gap-1.5 hover:opacity-80 cursor-pointer"
            >
              <Trash2 size={11} />
              <span>{filter === 'failed' ? 'Clear Failed Logs' : 'Clear Logs'}</span>
            </button>
          )}
        </div>
      </div>

      {filtered.length === 0 ? (
        <div
          style={{ color: 'var(--ink-3)' }}
          className="py-28 px-6 text-center space-y-1.5"
        >
          <div className="text-[15px] font-semibold tracking-[-0.01em]" style={{ color: 'var(--ink-2)' }}>
            {filter === 'failed' ? 'No Failed Transfers' : 'No Transfers'}
          </div>
          <div className="text-xs max-w-[260px] mx-auto leading-relaxed">
            {filter === 'failed'
              ? 'Interrupted or failed uploads and downloads will appear here.'
              : 'Your uploads and downloads will appear here.'}
          </div>
        </div>
      ) : (
        <div className={splitDesktop ? 'grid grid-cols-1 xl:grid-cols-12 gap-5 items-start' : 'space-y-5'}>
          {hasLiveColumn && (
            <div className={splitDesktop ? 'xl:col-span-7 space-y-5' : 'space-y-5'}>
              {active.length > 0 && (
                <section className="space-y-2">
                  <div className="flex items-center justify-between gap-2 px-1">
                    <div className="text-[11px] font-medium uppercase tracking-wider" style={{ color: 'var(--ink-3)' }}>
                      Active ({active.length})
                    </div>
                    {(combinedSpeed > 0 || totalEta) && (
                      <div className="mono text-[11px] sm:hidden" style={{ color: 'var(--ink-2)' }}>
                        {combinedSpeed > 0 ? `${formatBytes(combinedSpeed)}/s` : ''}
                        {combinedSpeed > 0 && totalEta ? ' · ' : ''}
                        {totalEta ? `~${totalEta} left` : ''}
                      </div>
                    )}
                  </div>
                  <div style={{ background: 'var(--card)' }} className="rounded-2xl b-all divide-y divide-[var(--border)] overflow-hidden">
                    {active.map((item) => (
                      <TransferRow key={item.id} item={item} onCancel={onCancel} onResumePaused={onResumePaused} />
                    ))}
                  </div>
                </section>
              )}

              {waiting.length > 0 && (
                <section className="space-y-2">
                  <div className="flex items-center justify-between px-1 gap-2">
                    <div className="text-[11px] font-medium uppercase tracking-wider" style={{ color: 'var(--ink-3)' }}>
                      Waiting ({waiting.length.toLocaleString()})
                    </div>
                    <button
                      type="button"
                      onClick={onCancelAllQueued}
                      style={{ color: 'var(--ink-3)' }}
                      className="text-[11px] font-medium hover:opacity-80 cursor-pointer"
                    >
                      Cancel Queue
                    </button>
                  </div>
                  <div style={{ background: 'var(--card)' }} className="rounded-2xl b-all divide-y divide-[var(--border)] overflow-hidden">
                    {waiting.slice(0, waitingLimit).map((item) => (
                      <TransferRow key={item.id} item={item} onCancel={onCancel} onResumePaused={onResumePaused} />
                    ))}
                    {waiting.length > waitingLimit && (
                      <button
                        type="button"
                        onClick={() => setWaitingLimit((n) => n + 150)}
                        style={{ color: 'var(--primary)' }}
                        className="w-full py-2.5 text-xs font-medium text-center hover:bg-[var(--hover)] cursor-pointer"
                      >
                        Show more (+{(waiting.length - waitingLimit).toLocaleString()} remaining in queue)
                      </button>
                    )}
                  </div>
                </section>
              )}

              {paused.length > 0 && (
                <section className="space-y-2">
                  <div className="flex items-center justify-between px-1 gap-2">
                    <div className="text-[11px] font-medium uppercase tracking-wider" style={{ color: 'var(--warning)' }}>
                      Paused ({paused.length.toLocaleString()})
                    </div>
                    <div className="flex items-center gap-3">
                      <button
                        type="button"
                        onClick={onResumeAllPaused}
                        style={{ color: 'var(--primary)' }}
                        className="text-[11px] font-medium inline-flex items-center gap-1 hover:opacity-80 cursor-pointer"
                      >
                        <RotateCw size={11} />
                        <span>Resume All</span>
                      </button>
                      <button
                        type="button"
                        onClick={onCancelAllQueued}
                        style={{ color: 'var(--ink-3)' }}
                        className="text-[11px] font-medium hover:opacity-80 cursor-pointer"
                      >
                        Cancel All
                      </button>
                    </div>
                  </div>
                  <div style={{ background: 'var(--card)' }} className="rounded-2xl b-all divide-y divide-[var(--border)] overflow-hidden">
                    {paused.slice(0, pausedLimit).map((item) => (
                      <TransferRow key={item.id} item={item} onCancel={onCancel} onResumePaused={onResumePaused} />
                    ))}
                    {paused.length > pausedLimit && (
                      <button
                        type="button"
                        onClick={() => setPausedLimit((n) => n + 150)}
                        style={{ color: 'var(--primary)' }}
                        className="w-full py-2.5 text-xs font-medium text-center hover:bg-[var(--hover)] cursor-pointer"
                      >
                        Show more (+{(paused.length - pausedLimit).toLocaleString()} remaining)
                      </button>
                    )}
                  </div>
                </section>
              )}
            </div>
          )}

          {hasLogColumn && (
            <div className={splitDesktop ? 'xl:col-span-5 space-y-5' : 'space-y-5'}>
              {failed.length > 0 && (
                <section className="space-y-2">
                  <div className="flex items-center justify-between px-1 gap-2">
                    <div className="text-[11px] font-medium uppercase tracking-wider" style={{ color: 'var(--error)' }}>
                      Failed ({failed.length})
                    </div>
                    <div className="flex items-center gap-3">
                      {failed.some((t) => t.direction === 'upload') && (
                        <button
                          type="button"
                          onClick={onRetryAllFailed}
                          style={{ color: 'var(--primary)' }}
                          className="text-[11px] font-medium inline-flex items-center gap-1 hover:opacity-80 cursor-pointer"
                        >
                          <RotateCw size={11} />
                          <span>Retry All</span>
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => onClearLogs('failed')}
                        style={{ color: 'var(--ink-3)' }}
                        className="text-[11px] font-medium hover:opacity-80 cursor-pointer"
                      >
                        Clear Failed
                      </button>
                    </div>
                  </div>
                  <div style={{ background: 'var(--card)' }} className="rounded-2xl b-all divide-y divide-[var(--border)] overflow-hidden">
                    {failed.map((item) => (
                      <TransferRow
                        key={item.id}
                        item={item}
                        onCancel={onCancel}
                        onResumePaused={onResumePaused}
                        onRetry={onRetry}
                      />
                    ))}
                  </div>
                </section>
              )}

              {history.length > 0 && (
                <section className="space-y-2">
                  <div className="flex items-center justify-between px-1">
                    <div className="text-[11px] font-medium uppercase tracking-wider" style={{ color: 'var(--ink-3)' }}>
                      History ({history.length})
                    </div>
                    <button
                      type="button"
                      onClick={() => onClearLogs('history')}
                      style={{ color: 'var(--ink-3)' }}
                      className="text-[11px] font-medium hover:opacity-80 cursor-pointer"
                    >
                      Clear History
                    </button>
                  </div>
                  <div style={{ background: 'var(--card)' }} className="rounded-2xl b-all divide-y divide-[var(--border)] overflow-hidden">
                    {history.slice(0, historyLimit).map((item) => (
                      <TransferRow key={item.id} item={item} onCancel={onCancel} onResumePaused={onResumePaused} />
                    ))}
                    {history.length > historyLimit && (
                      <button
                        type="button"
                        onClick={() => setHistoryLimit((n) => n + 150)}
                        style={{ color: 'var(--primary)' }}
                        className="w-full py-2.5 text-xs font-medium text-center hover:bg-[var(--hover)] cursor-pointer"
                      >
                        Show more (+{(history.length - historyLimit).toLocaleString()} older entries)
                      </button>
                    )}
                  </div>
                </section>
              )}

              {hasAnyLogs && (
                <p className="px-1 text-[11px]" style={{ color: 'var(--ink-3)' }}>
                  Removing entries clears the transfer log only — files on Google Drive are never deleted.
                </p>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
