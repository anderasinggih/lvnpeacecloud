import { useState } from 'react';
import { ArrowDown, ArrowUp, CheckCircle2, Clock, PauseCircle, RotateCw, X, AlertCircle } from 'lucide-react';
import { formatBytes } from '../../lib/format';
import type { TransferItem } from '../../lib/types';

interface TransfersViewProps {
  transfers: TransferItem[];
  onCancel: (id: string) => void;
  onResumePaused: (id: string) => void;
  onClearCompleted: () => void;
}

type DirectionFilter = 'all' | 'upload' | 'download';

function formatEta(remainingBytes: number, speedBps?: number): string {
  if (!speedBps || speedBps <= 0 || remainingBytes <= 0) return '';
  const secs = Math.ceil(remainingBytes / speedBps);
  if (secs < 60) return `${secs}s`;
  const mins = Math.floor(secs / 60);
  const rem = secs % 60;
  return rem > 0 ? `${mins}m ${rem}s` : `${mins}m`;
}

function TransferRow({
  item,
  onCancel,
  onResumePaused,
}: {
  item: TransferItem;
  onCancel: (id: string) => void;
  onResumePaused: (id: string) => void;
}) {
  const isUp = item.direction === 'upload';
  const remaining = Math.max(0, item.totalBytes - item.transferredBytes);
  const eta = item.status === 'active' ? formatEta(remaining, item.speedBps) : '';
  const isRunning = item.status === 'active' || item.status === 'resuming';

  return (
    <div className="px-4 py-3 space-y-2">
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 min-w-0 flex-1">
          <div
            className="w-8 h-8 rounded-full flex items-center justify-center shrink-0"
            style={{
              background:
                item.status === 'error'
                  ? 'rgba(255, 69, 58, 0.14)'
                  : item.status === 'done'
                    ? 'rgba(48, 209, 88, 0.14)'
                    : 'var(--primary-soft)',
              color:
                item.status === 'error'
                  ? 'var(--error)'
                  : item.status === 'done'
                    ? 'var(--success)'
                    : 'var(--primary)',
            }}
          >
            {item.status === 'done' ? (
              <CheckCircle2 size={15} />
            ) : item.status === 'error' ? (
              <AlertCircle size={15} />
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
          <div className="min-w-0 flex-1">
            <div className="text-[13px] font-medium truncate">{item.name}</div>
            <div className="mono text-[11px] flex flex-wrap items-center gap-1.5" style={{ color: 'var(--ink-3)' }}>
              <span>{isUp ? 'Upload' : 'Download'}</span>
              <span>·</span>
              {item.status === 'waiting' ? (
                <span>Waiting{item.totalBytes > 0 ? ` · ${formatBytes(item.totalBytes)}` : ''}</span>
              ) : item.status === 'done' ? (
                <span>{item.totalBytes > 0 ? formatBytes(item.totalBytes) : 'Complete'}</span>
              ) : item.status === 'error' ? (
                <span style={{ color: 'var(--error)' }}>{item.error || 'Failed'}</span>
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
                    {formatBytes(item.speedBps)}/s{eta ? ` · ${eta}` : ''}
                  </span>
                </>
              )}
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {isRunning && (
            <span className="mono text-xs font-medium" style={{ color: 'var(--ink-2)' }}>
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
          <button
            type="button"
            title={item.status === 'done' || item.status === 'error' ? 'Remove' : 'Cancel'}
            onClick={() => onCancel(item.id)}
            style={{ color: 'var(--ink-3)' }}
            className="w-7 h-7 rounded-full hover:bg-[var(--hover)] flex items-center justify-center cursor-pointer"
          >
            <X size={14} />
          </button>
        </div>
      </div>

      {(isRunning || item.status === 'paused') && (
        <div className="w-full h-1.5 rounded-full overflow-hidden" style={{ background: 'var(--surface)' }}>
          <div
            className="h-full rounded-full transition-all duration-150"
            style={{
              width: item.totalBytes > 0 ? `${Math.max(4, item.progress)}%` : '100%',
              background: item.status === 'paused' ? 'var(--warning)' : 'var(--primary)',
              opacity: item.totalBytes > 0 ? 1 : 0.65,
            }}
          />
        </div>
      )}
    </div>
  );
}

export function TransfersView({
  transfers,
  onCancel,
  onResumePaused,
  onClearCompleted,
}: TransfersViewProps) {
  const [filter, setFilter] = useState<DirectionFilter>('all');

  const filtered = filter === 'all' ? transfers : transfers.filter((t) => t.direction === filter);
  const active = filtered.filter((t) => t.status === 'active' || t.status === 'resuming');
  const waiting = filtered.filter((t) => t.status === 'waiting');
  const paused = filtered.filter((t) => t.status === 'paused');
  const finished = filtered.filter((t) => t.status === 'done' || t.status === 'error');
  const hasAnyFinished = transfers.some((t) => t.status === 'done' || t.status === 'error');

  const sectionLabel = 'px-1 text-[11px] font-medium uppercase tracking-wider';

  return (
    <div className="w-full max-w-3xl space-y-5 pb-6">
      {/* Top Filter Chips + Clear Completed */}
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <div className="flex items-center gap-1.5">
          {(
            [
              ['all', 'All'],
              ['upload', 'Uploads'],
              ['download', 'Downloads'],
            ] as Array<[DirectionFilter, string]>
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
                    : { background: 'var(--card)', color: 'var(--ink-2)', borderColor: 'var(--border)' }
                }
                className="px-3 py-1 rounded-full text-xs border font-medium transition-colors cursor-pointer"
              >
                {label}
              </button>
            );
          })}
        </div>

        {hasAnyFinished && (
          <button
            type="button"
            onClick={onClearCompleted}
            style={{ color: 'var(--ink-2)', background: 'var(--card)', borderColor: 'var(--border)' }}
            className="px-3 py-1 rounded-full border text-xs font-medium hover:opacity-80 cursor-pointer"
          >
            Clear Completed
          </button>
        )}
      </div>

      {filtered.length === 0 ? (
        <div
          style={{ background: 'var(--card)', color: 'var(--ink-3)' }}
          className="rounded-2xl b-all p-12 text-center space-y-1.5"
        >
          <div className="text-sm font-medium" style={{ color: 'var(--ink)' }}>
            No transfers
          </div>
          <div className="text-xs">Uploads and downloads will appear here.</div>
        </div>
      ) : (
        <div className="space-y-5">
          {active.length > 0 && (
            <section className="space-y-2">
              <div className={sectionLabel} style={{ color: 'var(--ink-3)' }}>
                Active ({active.length})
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
              <div className={sectionLabel} style={{ color: 'var(--ink-3)' }}>
                Waiting ({waiting.length})
              </div>
              <div style={{ background: 'var(--card)' }} className="rounded-2xl b-all divide-y divide-[var(--border)] overflow-hidden">
                {waiting.map((item) => (
                  <TransferRow key={item.id} item={item} onCancel={onCancel} onResumePaused={onResumePaused} />
                ))}
              </div>
            </section>
          )}

          {paused.length > 0 && (
            <section className="space-y-2">
              <div className={sectionLabel} style={{ color: 'var(--ink-3)' }}>
                Paused ({paused.length})
              </div>
              <div style={{ background: 'var(--card)' }} className="rounded-2xl b-all divide-y divide-[var(--border)] overflow-hidden">
                {paused.map((item) => (
                  <TransferRow key={item.id} item={item} onCancel={onCancel} onResumePaused={onResumePaused} />
                ))}
              </div>
            </section>
          )}

          {finished.length > 0 && (
            <section className="space-y-2">
              <div className={sectionLabel} style={{ color: 'var(--ink-3)' }}>
                Completed ({finished.length})
              </div>
              <div style={{ background: 'var(--card)' }} className="rounded-2xl b-all divide-y divide-[var(--border)] overflow-hidden">
                {finished.map((item) => (
                  <TransferRow key={item.id} item={item} onCancel={onCancel} onResumePaused={onResumePaused} />
                ))}
              </div>
            </section>
          )}
        </div>
      )}
    </div>
  );
}
