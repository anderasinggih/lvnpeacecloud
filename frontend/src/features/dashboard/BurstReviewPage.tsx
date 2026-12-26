import { useEffect, useState } from 'react';
import { ArrowLeft, Check, Maximize2 } from 'lucide-react';
import { api } from '../../lib/api';
import { formatBytes, formatDateFull } from '../../lib/format';
import { hapticTap } from '../../lib/haptics';
import { playTrash } from '../../lib/sounds';
import type { BurstGroup, FileRecord } from '../../lib/types';
import { MediaThumb } from '../../ui/MediaThumb';

interface BurstReviewPageProps {
  accountId: number;
  burstKey: string;
  group: BurstGroup | null;
  loading: boolean;
  onBack: () => void;
  onPreviewFile: (f: FileRecord) => void;
  onCompleted: () => void;
  onToast: (msg: string) => void;
}

export function BurstReviewPage({
  accountId,
  burstKey,
  group,
  loading,
  onBack,
  onPreviewFile,
  onCompleted,
  onToast,
}: BurstReviewPageProps) {
  const [keepIds, setKeepIds] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState<'trash' | 'keep' | null>(null);

  useEffect(() => {
    if (!group || group.files.length === 0) {
      setKeepIds(new Set());
      return;
    }
    setKeepIds(new Set([group.files[0].id]));
  }, [group?.key]);

  const toggleKeep = (id: string) => {
    if (busy) return;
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

  const discardFiles = group ? group.files.filter((f) => !keepIds.has(f.id)) : [];
  const savedBytes = discardFiles.reduce((s, f) => s + (f.size || 0), 0);

  const handleTrashUnselected = async () => {
    if (!group || discardFiles.length === 0 || busy) return;
    hapticTap();
    setBusy('trash');
    try {
      const res = await api.batchTrashFiles(
        accountId,
        discardFiles.map((f) => f.id),
        true
      );
      if (res.updated > 0) {
        playTrash();
        onToast(`Moved ${res.updated} to Trash · Saved ${formatBytes(savedBytes)}`);
        onCompleted();
        onBack();
      } else {
        onToast(res.lastError || 'Failed to move photos to Trash');
      }
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to move photos to Trash');
    } finally {
      setBusy(null);
    }
  };

  const handleKeepAll = async () => {
    if (busy) return;
    hapticTap();
    setBusy('keep');
    try {
      await api.dismissBurst(accountId, group?.key || burstKey);
      onToast('Kept all photos');
      onCompleted();
      onBack();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to save choice');
    } finally {
      setBusy(null);
    }
  };

  return (
    <div
      className="min-h-[100svh] md:h-full flex flex-col md:overflow-hidden"
      style={{ background: 'var(--bg)' }}
    >
      <header
        style={{ background: 'var(--bg)' }}
        className="sticky top-0 z-20 md:static shrink-0 b-b px-4 sm:px-6 pt-safe-sidebar pb-3 flex items-center justify-between gap-3"
      >
        <button
          type="button"
          disabled={Boolean(busy)}
          onClick={() => {
            hapticTap();
            onBack();
          }}
          style={{ background: 'var(--surface)', color: 'var(--ink)' }}
          className="h-8 px-3 rounded-full text-xs font-medium inline-flex items-center gap-1.5 hover:opacity-80 whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-40"
        >
          <ArrowLeft size={14} />
          <span>Back</span>
        </button>

        <div className="min-w-0 flex-1 text-center">
          <h1 className="text-[14px] font-semibold m-0 truncate">Select Best Shot</h1>
          {group && (
            <div className="text-[11px] truncate" style={{ color: 'var(--ink-3)' }}>
              {formatDateFull(group.startTime)} · {group.count} photos
            </div>
          )}
        </div>

        <button
          type="button"
          disabled={Boolean(busy) || !group}
          onClick={() => void handleKeepAll()}
          style={{ color: 'var(--primary)' }}
          className="h-8 px-2 text-xs font-semibold whitespace-nowrap shrink-0 hover:opacity-80 cursor-pointer disabled:opacity-35"
        >
          {busy === 'keep' ? 'Saving...' : 'Keep All'}
        </button>
      </header>

      <main className="flex-1 md:overflow-y-auto">
        {loading && !group ? (
          <div className="max-w-5xl mx-auto p-3 sm:p-6 grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-2">
            {Array.from({ length: 6 }).map((_, i) => (
              <div key={i} className="aspect-square rounded-xl skeleton-shimmer" />
            ))}
          </div>
        ) : !group ? (
          <div className="py-24 px-6 text-center space-y-3">
            <div className="text-sm font-semibold" style={{ color: 'var(--ink-2)' }}>
              Burst already reviewed
            </div>
            <button
              type="button"
              onClick={onBack}
              style={{ background: 'var(--primary)', color: 'var(--primary-ink)' }}
              className="h-9 px-4 rounded-xl text-xs font-medium whitespace-nowrap cursor-pointer"
            >
              Back to Analytics
            </button>
          </div>
        ) : (
          <div className="max-w-5xl mx-auto p-2.5 sm:p-6 pb-24">
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-1.5 sm:gap-2.5">
              {group.files.map((f) => {
                const kept = keepIds.has(f.id);
                return (
                  <div
                    key={f.id}
                    onClick={() => toggleKeep(f.id)}
                    className="relative aspect-square rounded-xl overflow-hidden bg-zinc-900 cursor-pointer select-none"
                  >
                    <MediaThumb
                      accountId={accountId}
                      file={f}
                      thumbSize="lg"
                      deferMs={0}
                      className={`w-full h-full object-cover transition-opacity duration-150 ${
                        kept ? 'opacity-100' : 'opacity-45'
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
        )}
      </main>

      {group && (
        <footer
          style={{ background: 'var(--card)' }}
          className="fixed md:static bottom-0 inset-x-0 z-20 b-t px-4 sm:px-6 pt-2.5 pb-safe sm:pb-3 flex items-center justify-between gap-3"
        >
          <div className="min-w-0">
            <div className="text-xs font-medium truncate">
              Keep {keepIds.size} of {group.count}
            </div>
            <div className="text-[11px] mono truncate" style={{ color: 'var(--ink-3)' }}>
              {discardFiles.length > 0 ? `Save ${formatBytes(savedBytes)}` : 'All selected'}
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              disabled={Boolean(busy)}
              onClick={() => void handleKeepAll()}
              style={{ background: 'var(--surface)', color: 'var(--ink)' }}
              className="h-9 px-3.5 rounded-xl text-xs font-medium whitespace-nowrap shrink-0 hover:opacity-85 cursor-pointer disabled:opacity-45"
            >
              {busy === 'keep' ? 'Saving...' : 'Keep All'}
            </button>
            <button
              type="button"
              disabled={Boolean(busy) || discardFiles.length === 0}
              onClick={() => void handleTrashUnselected()}
              style={{ background: 'var(--error)', color: '#ffffff' }}
              className="h-9 px-4 rounded-xl text-xs font-semibold whitespace-nowrap shrink-0 hover:brightness-95 cursor-pointer disabled:opacity-35"
            >
              {busy === 'trash' ? 'Moving...' : `Trash ${discardFiles.length}`}
            </button>
          </div>
        </footer>
      )}
    </div>
  );
}
