import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowDown, ArrowUp, Check, CheckCircle2, MoreVertical, Play, Star } from 'lucide-react';
import { api } from '../../lib/api';
import { getDraggedFileIds, isInternalDrag, LVN_DRAG_MIME } from '../../lib/folderUpload';
import { formatBytes, formatDate, getExt } from '../../lib/format';
import { hapticMedium, hapticTap } from '../../lib/haptics';
import { listOfflineItems, subscribeOfflineVault } from '../../lib/offlineVault';
import type { FileRecord, ViewMode } from '../../lib/types';
import { FileIcon, MacFolderIcon } from '../../ui/FileIcon';
import { MediaThumb } from '../../ui/MediaThumb';
import { VirtualMediaGrid } from '../../ui/VirtualMediaGrid';

interface FileBrowserProps {
  accountId: number;
  files: FileRecord[];
  view: ViewMode;
  gridScale: number;
  photoTimeline?: boolean;
  sortBy: string;
  sortDir: string;
  onSortChange: (by: string, dir: string) => void;
  loading: boolean;
  selectMode?: boolean;
  selectedIds: Set<string>;
  onSelect: (file: FileRecord, e: React.MouseEvent | null, openSheet: boolean) => void;
  onToggleSelect?: (file: FileRecord) => void;
  onLongPressSelect?: (file: FileRecord) => void;
  onBatchSelectChange?: (ids: Set<string>) => void;
  onOpenFolder: (folderId: string) => void;
  onPreview: (file: FileRecord) => void;
  onToggleStar: (file: FileRecord) => void;
  onMoveFilesToFolder: (fileIds: string[], targetFolderId: string, targetFolderName: string) => void;
  onHoverFolder?: (folderId: string) => void;
  onContextMenu: (e: React.MouseEvent, file: FileRecord) => void;
}

const SCALE_PRESETS: Record<
  number,
  { folderIcon: number; folderCol: number; mediaCol: number; mediaVw: number; docCol: number }
> = {
  1: { folderIcon: 48, folderCol: 88, mediaCol: 96, mediaVw: 22, docCol: 124 },
  2: { folderIcon: 58, folderCol: 102, mediaCol: 124, mediaVw: 29, docCol: 148 },
  3: { folderIcon: 68, folderCol: 112, mediaCol: 156, mediaVw: 30, docCol: 168 },
  4: { folderIcon: 78, folderCol: 132, mediaCol: 204, mediaVw: 44, docCol: 204 },
  5: { folderIcon: 90, folderCol: 156, mediaCol: 256, mediaVw: 46, docCol: 240 },
};

function displayDateIso(f: FileRecord): string | null | undefined {
  if (f.fileType === 'image' || f.fileType === 'video') {
    return f.createdTime || f.modifiedTime;
  }
  return f.modifiedTime || f.createdTime;
}

function monthGroupKey(f: FileRecord): { key: string; label: string; sortTs: number } {
  const iso = f.createdTime || f.modifiedTime;
  if (!iso) return { key: '0000-00', label: 'Undated', sortTs: 0 };
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return { key: '0000-00', label: 'Undated', sortTs: 0 };
  const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
  const label = d.toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
  return { key, label, sortTs: d.getTime() };
}

function SelectBadge({ checked, overlay = false }: { checked: boolean; overlay?: boolean }) {
  return (
    <span
      style={
        checked
          ? { background: 'var(--primary)', borderColor: 'var(--primary)', color: '#ffffff' }
          : overlay
            ? { background: 'rgba(0,0,0,0.35)', borderColor: 'rgba(255,255,255,0.85)' }
            : { background: 'var(--card)', borderColor: 'var(--ink-3)' }
      }
      className="w-5 h-5 rounded-full border-[1.5px] inline-flex items-center justify-center shrink-0 transition-colors shadow-xs"
    >
      {checked && <Check size={12} strokeWidth={3} />}
    </span>
  );
}

const INITIAL_FILE_RENDER = 100;
const LOAD_MORE_FILES = 100;

export function FileBrowser({
  accountId,
  files,
  view,
  gridScale,
  photoTimeline = false,
  sortBy,
  sortDir,
  onSortChange,
  loading,
  selectMode = false,
  selectedIds,
  onSelect,
  onToggleSelect,
  onLongPressSelect,
  onBatchSelectChange,
  onOpenFolder,
  onPreview,
  onToggleStar,
  onMoveFilesToFolder,
  onHoverFolder,
  onContextMenu,
}: FileBrowserProps) {
  const [dropTargetId, setDropTargetId] = useState<string | null>(null);
  const [renderLimit, setRenderLimit] = useState(INITIAL_FILE_RENDER);
  const [offlineIds, setOfflineIds] = useState<Set<string>>(
    () => new Set(listOfflineItems().map((x) => x.id))
  );

  useEffect(() => {
    return subscribeOfflineVault(() =>
      setOfflineIds(new Set(listOfflineItems().map((x) => x.id)))
    );
  }, []);
  const longPressTimer = useRef<number | undefined>(undefined);
  const longPressTriggered = useRef(false);
  const touchStartPos = useRef<{ x: number; y: number } | null>(null);
  const browserRef = useRef<HTMLDivElement>(null);
  const loadMoreRef = useRef<HTMLDivElement>(null);
  const dragSelectJustEnded = useRef(false);
  const selectedIdsRef = useRef(selectedIds);
  selectedIdsRef.current = selectedIds;
  const onBatchSelectRef = useRef(onBatchSelectChange);
  onBatchSelectRef.current = onBatchSelectChange;

  const touchLongPressProps = (f: FileRecord) => ({
    onTouchStart: (e: React.TouchEvent) => {
      if (selectMode || window.innerWidth >= 1024 || e.touches.length !== 1) return;
      longPressTriggered.current = false;
      const t = e.touches[0];
      touchStartPos.current = { x: t.clientX, y: t.clientY };
      window.clearTimeout(longPressTimer.current);
      longPressTimer.current = window.setTimeout(() => {
        longPressTriggered.current = true;
        hapticMedium();
        onLongPressSelect?.(f);
      }, 400);
    },
    onTouchMove: (e: React.TouchEvent) => {
      if (!touchStartPos.current || e.touches.length !== 1) return;
      const t = e.touches[0];
      if (
        Math.abs(t.clientX - touchStartPos.current.x) > 8 ||
        Math.abs(t.clientY - touchStartPos.current.y) > 8
      ) {
        window.clearTimeout(longPressTimer.current);
      }
    },
    onTouchEnd: () => {
      window.clearTimeout(longPressTimer.current);
      touchStartPos.current = null;
    },
    onTouchCancel: () => {
      window.clearTimeout(longPressTimer.current);
      touchStartPos.current = null;
    },
  });

  const toggleSortColumn = (col: 'name' | 'modified' | 'size') => {
    if (sortBy === col) {
      onSortChange(col, sortDir === 'asc' ? 'desc' : 'asc');
    } else {
      onSortChange(col, col === 'name' ? 'asc' : 'desc');
    }
  };

  const handleDragStart = (e: React.DragEvent, f: FileRecord) => {
    if (f.trashed) {
      e.preventDefault();
      return;
    }

    if (f.canMove) {
      const ids =
        selectedIds.has(f.id) && selectedIds.size > 1
          ? files.filter((x) => selectedIds.has(x.id) && x.canMove).map((x) => x.id)
          : [f.id];
      if (ids.length > 0) {
        e.dataTransfer.setData(LVN_DRAG_MIME, JSON.stringify(ids));
      }
    }

    const safeBase = f.name.replace(/[:/\\]/g, '-').trim() || 'download';
    const isGoogleDoc = f.mimeType.startsWith('application/vnd.google-apps.') && !f.isFolder;
    const dlMime = f.isFolder
      ? 'application/zip'
      : isGoogleDoc
        ? 'application/pdf'
        : f.mimeType || 'application/octet-stream';
    const dlName = f.isFolder
      ? `${safeBase}.zip`
      : isGoogleDoc && !safeBase.toLowerCase().endsWith('.pdf')
        ? `${safeBase}.pdf`
        : safeBase;
    const absUrl = `${window.location.origin}${api.downloadUrl(accountId, f.id)}`;
    e.dataTransfer.setData('DownloadURL', `${dlMime}:${dlName}:${absUrl}`);
    e.dataTransfer.effectAllowed = 'copyMove';
  };

  const folderDropProps = (folder: FileRecord) => {
    if (!folder.isFolder || folder.trashed) return {};
    return {
      onDragOver: (e: React.DragEvent) => {
        if (!isInternalDrag(e.dataTransfer)) return;
        e.preventDefault();
        e.stopPropagation();
        e.dataTransfer.dropEffect = 'move';
        if (dropTargetId !== folder.id) setDropTargetId(folder.id);
      },
      onDragLeave: (e: React.DragEvent) => {
        if (dropTargetId === folder.id && !e.currentTarget.contains(e.relatedTarget as Node)) {
          setDropTargetId(null);
        }
      },
      onDrop: (e: React.DragEvent) => {
        if (!isInternalDrag(e.dataTransfer)) return;
        e.preventDefault();
        e.stopPropagation();
        setDropTargetId(null);
        const ids = getDraggedFileIds(e.dataTransfer).filter((id) => id !== folder.id);
        if (ids.length > 0) {
          onMoveFilesToFolder(ids, folder.id, folder.name);
        }
      },
    };
  };

  useEffect(() => {
    setRenderLimit(INITIAL_FILE_RENDER);
  }, [files.length, view, photoTimeline]);

  const visibleFiles = useMemo(() => files.slice(0, renderLimit), [files, renderLimit]);
  const hasMoreFiles = files.length > renderLimit;

  useEffect(() => {
    const sentinel = loadMoreRef.current;
    if (!hasMoreFiles || !sentinel) return;
    const obs = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setRenderLimit((n) => n + LOAD_MORE_FILES);
        }
      },
      { rootMargin: '800px 0px' }
    );
    obs.observe(sentinel);
    return () => obs.disconnect();
  }, [hasMoreFiles, renderLimit]);

  const timelineGroups = useMemo(() => {
    if (!photoTimeline) return [];
    const sorted = [...files]
      .filter((f) => !f.isFolder && (f.fileType === 'image' || f.fileType === 'video'))
      .sort((a, b) => monthGroupKey(b).sortTs - monthGroupKey(a).sortTs);
    const map = new Map<string, { label: string; items: FileRecord[] }>();
    for (const f of sorted) {
      const g = monthGroupKey(f);
      const bucket = map.get(g.key);
      if (bucket) bucket.items.push(f);
      else map.set(g.key, { label: g.label, items: [f] });
    }
    return Array.from(map.entries()).map(([key, val]) => ({ key, ...val }));
  }, [photoTimeline, files]);

  const orderedIds = useMemo(() => {
    if (view === 'list') return visibleFiles.map((f) => f.id);
    if (photoTimeline && timelineGroups.length > 0) {
      return timelineGroups.flatMap((g) => g.items.map((f) => f.id));
    }
    const flds = files.filter((f) => f.isFolder);
    const med = files.filter((f) => !f.isFolder && (f.fileType === 'image' || f.fileType === 'video'));
    const oth = visibleFiles.filter((f) => !f.isFolder && f.fileType !== 'image' && f.fileType !== 'video');
    return [...flds, ...med, ...oth].map((f) => f.id);
  }, [view, photoTimeline, timelineGroups, files, visibleFiles]);

  const orderedIdsRef = useRef<string[]>(orderedIds);
  orderedIdsRef.current = orderedIds;

  useEffect(() => {
    const container = browserRef.current;
    if (!selectMode || !container) return;

    let active = false;
    let axis: 'select' | 'scroll' | null = null;
    let startX = 0;
    let startY = 0;
    let anchorIdx = -1;
    let lastEndIdx = -1;
    let targetSelected = true;
    let baseIds = new Set<string>();
    let lastClientX = 0;
    let lastClientY = 0;
    let scrollRaf = 0;

    const findItemIdxAt = (x: number, y: number): number => {
      const el = document.elementFromPoint(x, y)?.closest<HTMLElement>('[data-file-id]');
      const id = el?.dataset.fileId;
      if (!id) return -1;
      return orderedIdsRef.current.indexOf(id);
    };

    const applyRange = (endIdx: number) => {
      if (anchorIdx < 0 || endIdx < 0 || endIdx === lastEndIdx) return;
      lastEndIdx = endIdx;
      const ids = orderedIdsRef.current;
      const next = new Set(baseIds);
      const from = Math.min(anchorIdx, endIdx);
      const to = Math.max(anchorIdx, endIdx);
      for (let i = from; i <= to; i++) {
        if (targetSelected) next.add(ids[i]);
        else next.delete(ids[i]);
      }
      onBatchSelectRef.current?.(next);
      hapticTap();
    };

    const stopAutoScroll = () => {
      if (scrollRaf) {
        cancelAnimationFrame(scrollRaf);
        scrollRaf = 0;
      }
    };

    const tickAutoScroll = () => {
      if (axis !== 'select') {
        scrollRaf = 0;
        return;
      }
      const vh = window.innerHeight;
      let delta = 0;
      if (lastClientY < 88) delta = -Math.max(4, Math.round((88 - lastClientY) * 0.24));
      else if (lastClientY > vh - 120) delta = Math.max(4, Math.round((lastClientY - (vh - 120)) * 0.24));
      if (delta !== 0) {
        window.scrollBy(0, delta);
        const idx = findItemIdxAt(lastClientX, lastClientY);
        if (idx !== -1) applyRange(idx);
      }
      scrollRaf = requestAnimationFrame(tickAutoScroll);
    };

    const onStart = (e: TouchEvent) => {
      if (e.touches.length !== 1) return;
      const t = e.touches[0];
      const idx = findItemIdxAt(t.clientX, t.clientY);
      if (idx === -1) return;
      active = true;
      axis = null;
      startX = t.clientX;
      startY = t.clientY;
      lastClientX = t.clientX;
      lastClientY = t.clientY;
      anchorIdx = idx;
      lastEndIdx = -1;
      baseIds = new Set(selectedIdsRef.current);
      targetSelected = !baseIds.has(orderedIdsRef.current[idx]);
    };

    const onMove = (e: TouchEvent) => {
      if (!active || e.touches.length !== 1) return;
      const t = e.touches[0];
      lastClientX = t.clientX;
      lastClientY = t.clientY;
      const dx = t.clientX - startX;
      const dy = t.clientY - startY;

      if (!axis) {
        if (Math.abs(dx) < 10 && Math.abs(dy) < 10) return;
        if (Math.abs(dy) > Math.abs(dx) * 1.15) {
          axis = 'scroll';
          active = false;
          return;
        }
        axis = 'select';
        applyRange(anchorIdx);
        scrollRaf = requestAnimationFrame(tickAutoScroll);
      }

      if (axis === 'select') {
        if (e.cancelable) e.preventDefault();
        const idx = findItemIdxAt(t.clientX, t.clientY);
        if (idx !== -1) applyRange(idx);
      }
    };

    const onEnd = () => {
      if (axis === 'select') {
        dragSelectJustEnded.current = true;
        window.setTimeout(() => {
          dragSelectJustEnded.current = false;
        }, 320);
      }
      active = false;
      axis = null;
      anchorIdx = -1;
      lastEndIdx = -1;
      stopAutoScroll();
    };

    container.addEventListener('touchstart', onStart, { passive: true });
    container.addEventListener('touchmove', onMove, { passive: false });
    container.addEventListener('touchend', onEnd, { passive: true });
    container.addEventListener('touchcancel', onEnd, { passive: true });
    return () => {
      stopAutoScroll();
      container.removeEventListener('touchstart', onStart);
      container.removeEventListener('touchmove', onMove);
      container.removeEventListener('touchend', onEnd);
      container.removeEventListener('touchcancel', onEnd);
    };
  }, [selectMode, view, photoTimeline]);

  if (loading && files.length === 0) {
    if (view === 'list') {
      return (
        <div style={{ background: 'var(--card)' }} className="rounded-xl b-all overflow-hidden divide-y divide-[var(--border)]">
          {Array.from({ length: 8 }).map((_, i) => (
            <div key={i} className="px-3.5 py-3 flex items-center justify-between gap-3">
              <div className="flex items-center gap-3 flex-1 min-w-0">
                <div className="w-8 h-8 rounded-lg skeleton-shimmer shrink-0" />
                <div className="flex-1 space-y-1.5 min-w-0">
                  <div className="h-3.5 rounded-md skeleton-shimmer" style={{ width: `${42 + ((i * 19) % 38)}%` }} />
                  <div className="h-2.5 w-24 rounded-md skeleton-shimmer sm:hidden" />
                </div>
              </div>
              <div className="hidden sm:block h-3 w-20 rounded-md skeleton-shimmer shrink-0" />
              <div className="hidden sm:block h-3 w-12 rounded-md skeleton-shimmer shrink-0" />
            </div>
          ))}
        </div>
      );
    }

    const skScale = SCALE_PRESETS[gridScale] || SCALE_PRESETS[3];
    return (
      <div className="space-y-5">
        <div
          className="grid gap-2"
          style={{ gridTemplateColumns: `repeat(auto-fill, minmax(min(${skScale.folderCol}px, 28vw), 1fr))` }}
        >
          {Array.from({ length: 4 }).map((_, i) => (
            <div key={i} className="flex flex-col items-center gap-2 p-2">
              <div className="w-16 h-13 rounded-xl skeleton-shimmer" />
              <div className="h-3 w-14 rounded-md skeleton-shimmer" />
            </div>
          ))}
        </div>
        <div
          className="grid gap-2"
          style={{ gridTemplateColumns: `repeat(auto-fill, minmax(min(${skScale.mediaCol}px, ${skScale.mediaVw}vw), 1fr))` }}
        >
          {Array.from({ length: 9 }).map((_, i) => (
            <div key={i} className="aspect-square rounded-xl skeleton-shimmer" />
          ))}
        </div>
      </div>
    );
  }

  if (files.length === 0) {
    return (
      <div
        style={{ color: 'var(--ink-3)' }}
        className="flex flex-col items-center justify-center py-28 px-6 text-center space-y-1.5"
      >
        <div className="text-[15px] font-semibold tracking-[-0.01em]" style={{ color: 'var(--ink-2)' }}>
          No Items
        </div>
        <div className="text-xs max-w-[260px] leading-relaxed">
          Drop files or folders here, or tap + to upload.
        </div>
      </div>
    );
  }

  const handleClick = (f: FileRecord, e: React.MouseEvent) => {
    e.stopPropagation();
    if (longPressTriggered.current || dragSelectJustEnded.current) {
      longPressTriggered.current = false;
      return;
    }
    if (selectMode) {
      hapticTap();
      onToggleSelect?.(f);
      return;
    }
    if (window.innerWidth < 1024) {
      hapticTap();
      if (f.isFolder && !f.trashed) {
        onOpenFolder(f.id);
        return;
      }
      onSelect(f, e, true);
      return;
    }
    onSelect(f, e, false);
  };

  const handleDoubleClick = (f: FileRecord) => {
    if (f.isFolder && !f.trashed) onOpenFolder(f.id);
    else if (!f.isFolder) onPreview(f);
  };

  const SortArrow = ({ col }: { col: string }) =>
    sortBy === col ? (
      sortDir === 'asc' ? (
        <ArrowUp size={11} className="inline ml-1" />
      ) : (
        <ArrowDown size={11} className="inline ml-1" />
      )
    ) : null;

  if (view === 'list') {
    return (
      <div ref={browserRef} style={{ background: 'var(--card)' }} className="rounded-xl b-all overflow-hidden select-none">
        <table className="w-full table-fixed text-left border-collapse text-[13px]">
          <thead className="hidden sm:table-header-group">
            <tr className="b-b text-xs" style={{ background: 'var(--bg)', color: 'var(--ink-3)' }}>
              <th className="py-2.5 px-3.5 font-medium">
                <button
                  type="button"
                  onClick={() => toggleSortColumn('name')}
                  style={{ color: sortBy === 'name' ? 'var(--ink)' : 'var(--ink-3)' }}
                  className="inline-flex items-center hover:opacity-80 cursor-pointer"
                >
                  Name
                  <SortArrow col="name" />
                </button>
              </th>
              <th className="py-2.5 px-3 font-medium w-36">
                <button
                  type="button"
                  onClick={() => toggleSortColumn('modified')}
                  style={{ color: sortBy === 'modified' ? 'var(--ink)' : 'var(--ink-3)' }}
                  className="inline-flex items-center hover:opacity-80 cursor-pointer"
                >
                  Modified
                  <SortArrow col="modified" />
                </button>
              </th>
              <th className="py-2.5 px-3 font-medium text-right w-24">
                <button
                  type="button"
                  onClick={() => toggleSortColumn('size')}
                  style={{ color: sortBy === 'size' ? 'var(--ink)' : 'var(--ink-3)' }}
                  className="inline-flex items-center justify-end hover:opacity-80 cursor-pointer"
                >
                  Size
                  <SortArrow col="size" />
                </button>
              </th>
              <th className="py-2.5 px-2 w-10 sm:w-14 text-right" />
            </tr>
          </thead>
          <tbody>
            {visibleFiles.map((f, idx) => {
              const isDrop = dropTargetId === f.id;
              return (
                <tr
                  key={f.id}
                  data-file-id={f.id}
                  draggable={!f.trashed}
                  onDragStart={(e) => handleDragStart(e, f)}
                  {...folderDropProps(f)}
                  {...touchLongPressProps(f)}
                  onClick={(e) => handleClick(f, e)}
                  onDoubleClick={() => handleDoubleClick(f)}
                  onContextMenu={(e) => {
                    if (window.innerWidth < 1024) {
                      e.preventDefault();
                      return;
                    }
                    onContextMenu(e, f);
                  }}
                  onMouseEnter={() => f.isFolder && onHoverFolder?.(f.id)}
                  style={{
                    background: isDrop ? 'var(--primary-soft)' : selectedIds.has(f.id) ? 'var(--selected)' : undefined,
                    outline: isDrop ? '2px solid var(--primary)' : undefined,
                  }}
                  className={`${idx < files.length - 1 ? 'b-b' : ''} hover:bg-[var(--hover)] transition-colors cursor-pointer group`}
                >
                  <td className="py-2.5 px-3.5 min-w-0">
                    <div className="flex items-center gap-2.5 min-w-0">
                      {selectMode && <SelectBadge checked={selectedIds.has(f.id)} />}
                      {!f.isFolder && (f.thumbnailLink || f.fileType === 'image' || f.fileType === 'video') ? (
                        <div className="relative w-8 h-8 rounded-md overflow-hidden shrink-0 bg-zinc-900">
                          <MediaThumb accountId={accountId} file={f} iconSize={16} />
                          {f.fileType === 'video' && (
                            <span className="absolute inset-0 flex items-center justify-center bg-black/25 text-white pointer-events-none">
                              <Play size={10} fill="currentColor" />
                            </span>
                          )}
                        </div>
                      ) : (
                        <FileIcon
                          fileType={f.fileType}
                          size={18}
                          locked={f.isFolder && f.protected}
                          color={f.isFolder ? f.tags?.[0]?.color : undefined}
                        />
                      )}
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5 min-w-0">
                          <span className="truncate font-medium">{f.name}</span>
                          {offlineIds.has(f.id) && (
                            <span title="Available offline" className="shrink-0 inline-flex" style={{ color: 'var(--success)' }}>
                              <CheckCircle2 size={12.5} />
                            </span>
                          )}
                          {f.tags && f.tags.length > 0 && (
                            <span className="inline-flex items-center gap-1 shrink-0">
                              {f.tags.map((t) => (
                                <span
                                  key={t.id}
                                  title={`#${t.name}`}
                                  className="w-2 h-2 rounded-full"
                                  style={{ background: t.color }}
                                />
                              ))}
                            </span>
                          )}
                        </div>
                        <div className="text-xs truncate sm:hidden mt-0.5 mono" style={{ color: 'var(--ink-3)' }}>
                          {f.isFolder && f.size === 0 ? 'Empty' : formatBytes(f.size)}
                          {f.isFolder && typeof f.itemCount === 'number' && f.itemCount > 0 ? ` · ${f.itemCount} items` : ''}
                          {' · '}
                          {formatDate(displayDateIso(f))}
                        </div>
                      </div>
                    </div>
                  </td>
                  <td className="py-2.5 px-3 mono text-xs hidden sm:table-cell whitespace-nowrap" style={{ color: 'var(--ink-2)' }}>
                    {formatDate(displayDateIso(f))}
                  </td>
                  <td className="py-2.5 px-3 mono text-xs text-right hidden sm:table-cell whitespace-nowrap" style={{ color: 'var(--ink-2)' }}>
                    {f.isFolder && f.size === 0 ? 'Empty' : formatBytes(f.size)}
                  </td>
                  <td className="py-2.5 px-2 sm:px-3 w-10 sm:w-14 text-right whitespace-nowrap">
                    <div className="inline-flex items-center gap-1">
                      <button
                        type="button"
                        title="Star"
                        onClick={(e) => {
                          e.stopPropagation();
                          onToggleStar(f);
                        }}
                        style={{ color: f.starred ? 'var(--warning)' : 'var(--ink-3)' }}
                        className={`hidden sm:inline-flex p-1 rounded cursor-pointer ${
                          f.starred ? 'opacity-100' : 'opacity-0 group-hover:opacity-100'
                        } transition-opacity`}
                      >
                        <Star size={14} fill={f.starred ? 'currentColor' : 'none'} />
                      </button>
                      {f.isFolder && !selectMode && (
                        <button
                          type="button"
                          aria-label="Details"
                          onClick={(e) => {
                            e.stopPropagation();
                            hapticTap();
                            onSelect(f, null, true);
                          }}
                          style={{ color: 'var(--ink-3)' }}
                          className="p-1.5 rounded-md lg:hidden cursor-pointer"
                        >
                          <MoreVertical size={15} />
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        {hasMoreFiles && <div ref={loadMoreRef} className="h-8" />}
      </div>
    );
  }

  const scale = SCALE_PRESETS[gridScale] || SCALE_PRESETS[3];

  const renderPhotoTile = (f: FileRecord) => {
    return (
      <div
        key={f.id}
        data-file-id={f.id}
        draggable={!f.trashed}
        onDragStart={(e) => handleDragStart(e, f)}
        {...touchLongPressProps(f)}
        data-selected={selectedIds.has(f.id)}
        onClick={(e) => handleClick(f, e)}
        onDoubleClick={() => handleDoubleClick(f)}
        onContextMenu={(e) => {
          if (window.innerWidth < 1024) {
            e.preventDefault();
            return;
          }
          onContextMenu(e, f);
        }}
        className="photo-tile group bg-zinc-900"
      >
        <MediaThumb accountId={accountId} file={f} className="photo-img" iconSize={32} />

        {f.fileType === 'video' && (
          <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
            <span className="w-10 h-10 rounded-full bg-black/50 text-white flex items-center justify-center pl-0.5">
              <Play size={16} fill="currentColor" />
            </span>
          </div>
        )}

        {selectMode && (
          <div className="absolute top-2 left-2 z-10 pointer-events-none">
            <SelectBadge checked={selectedIds.has(f.id)} overlay />
          </div>
        )}

        {f.starred && (
          <div className="absolute top-2 right-2">
            <span className="w-6 h-6 rounded-full bg-black/45 text-amber-400 flex items-center justify-center text-xs">
              ★
            </span>
          </div>
        )}

        <div className="photo-scrim absolute inset-x-0 bottom-0 px-2.5 pt-8 pb-2 text-white opacity-0 group-hover:opacity-100 transition-opacity duration-150 pointer-events-none">
          <div className="text-xs font-medium truncate">{f.name}</div>
          <div className="mono text-[10px] text-white/75">{formatBytes(f.size)}</div>
        </div>
      </div>
    );
  };

  if (photoTimeline && timelineGroups.length > 0) {
    return (
      <div ref={browserRef} className="select-none">
        <VirtualMediaGrid
          sections={timelineGroups.map((g) => ({
            key: g.key,
            label: g.label,
            count: g.items.length,
            items: g.items,
          }))}
          colPx={scale.mediaCol}
          vwPct={scale.mediaVw}
          renderTile={renderPhotoTile}
        />
      </div>
    );
  }

  const folders = files.filter((f) => f.isFolder);
  const media = files.filter((f) => !f.isFolder && (f.fileType === 'image' || f.fileType === 'video'));
  const others = visibleFiles.filter((f) => !f.isFolder && f.fileType !== 'image' && f.fileType !== 'video');
  const multiSection = [folders.length > 0, media.length > 0, others.length > 0].filter(Boolean).length > 1;

  return (
    <div ref={browserRef} className="space-y-5 select-none">
      {folders.length > 0 && (
        <section className="space-y-2">
          {multiSection && (
            <div className="text-[11px] font-medium" style={{ color: 'var(--ink-3)' }}>
              Folders
            </div>
          )}
          <div
            className="grid gap-1 sm:gap-2.5"
            style={{ gridTemplateColumns: `repeat(auto-fill, minmax(min(${scale.folderCol}px, 28vw), 1fr))` }}
          >
            {folders.map((f) => {
              const selected = selectedIds.has(f.id);
              const isDrop = dropTargetId === f.id;
              return (
                <div
                  key={f.id}
                  data-file-id={f.id}
                  draggable={!f.trashed}
                  onDragStart={(e) => handleDragStart(e, f)}
                  {...folderDropProps(f)}
                  {...touchLongPressProps(f)}
                  onClick={(e) => handleClick(f, e)}
                  onDoubleClick={() => handleDoubleClick(f)}
                  onContextMenu={(e) => {
                    if (window.innerWidth < 1024) {
                      e.preventDefault();
                      onSelect(f, null, true);
                      return;
                    }
                    onContextMenu(e, f);
                  }}
                  onMouseEnter={() => onHoverFolder?.(f.id)}
                  style={{
                    background: isDrop ? 'var(--primary-soft)' : undefined,
                    outline: isDrop ? '2px solid var(--primary)' : undefined,
                  }}
                  className="group flex flex-col items-center gap-1 px-1 py-1.5 sm:p-2 rounded-xl cursor-pointer transition-colors hover:bg-[var(--hover)]"
                >
                  <div
                    className="relative p-0.5 sm:p-1 rounded-xl transition-transform duration-150 group-active:scale-95"
                    style={{
                      background: selected ? 'var(--selected)' : 'transparent',
                    }}
                  >
                    <MacFolderIcon
                      size={scale.folderIcon}
                      locked={f.protected}
                      color={f.tags?.[0]?.color}
                    />
                    {selectMode && (
                      <div className="absolute -top-0.5 -right-0.5 pointer-events-none">
                        <SelectBadge checked={selected} />
                      </div>
                    )}
                  </div>

                  <span
                    title={
                      f.size > 0
                        ? `${f.name} · ${formatBytes(f.size)}${f.itemCount ? ` (${f.itemCount} items)` : ''}`
                        : f.name
                    }
                    style={
                      selected || isDrop
                        ? { background: 'var(--primary)', color: 'var(--primary-ink)' }
                        : { color: 'var(--ink)' }
                    }
                    className="text-[12px] font-medium text-center leading-tight px-1.5 py-0.5 rounded-md max-w-full line-clamp-2 break-words"
                  >
                    {f.name}
                  </span>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {media.length > 0 && (
        <section className="space-y-2">
          {multiSection && (
            <div className="text-[11px] font-medium" style={{ color: 'var(--ink-3)' }}>
              Photos &amp; Videos
            </div>
          )}
          <VirtualMediaGrid
            sections={[{ key: 'drive-media', items: media }]}
            colPx={scale.mediaCol}
            vwPct={scale.mediaVw}
            renderTile={renderPhotoTile}
          />
        </section>
      )}

      {others.length > 0 && (
        <section className="space-y-2">
          {multiSection && (
            <div className="text-[11px] font-medium" style={{ color: 'var(--ink-3)' }}>
              Files
            </div>
          )}
          <div
            className="grid gap-2.5"
            style={{ gridTemplateColumns: `repeat(auto-fill, minmax(min(${scale.docCol}px, 44vw), 1fr))` }}
          >
            {others.map((f) => (
              <div
                key={f.id}
                data-file-id={f.id}
                draggable={!f.trashed}
                onDragStart={(e) => handleDragStart(e, f)}
                {...touchLongPressProps(f)}
                onClick={(e) => handleClick(f, e)}
                onDoubleClick={() => handleDoubleClick(f)}
                onContextMenu={(e) => {
                  if (window.innerWidth < 1024) {
                    e.preventDefault();
                    onSelect(f, null, true);
                    return;
                  }
                  onContextMenu(e, f);
                }}
                style={{
                  background: selectedIds.has(f.id) ? 'var(--selected)' : 'var(--card)',
                  borderColor: selectedIds.has(f.id) ? 'var(--primary)' : 'var(--border)',
                }}
                className="rounded-xl border overflow-hidden flex flex-col cursor-pointer transition-colors"
              >
                <div
                  style={{ background: 'var(--bg)' }}
                  className="aspect-square b-b flex flex-col items-center justify-center gap-1.5 relative overflow-hidden"
                >
                  {f.thumbnailLink ? (
                    <img
                      src={api.thumbnailUrl(accountId, f.id)}
                      alt={f.name}
                      loading="lazy"
                      className="w-full h-full object-cover object-top"
                    />
                  ) : (
                    <>
                      <FileIcon fileType={f.fileType} size={28} />
                      <span className="mono text-[10px] font-medium" style={{ color: 'var(--ink-3)' }}>
                        {getExt(f.name)}
                      </span>
                    </>
                  )}
                  {selectMode && (
                    <div className="absolute top-2 left-2 z-10 pointer-events-none">
                      <SelectBadge checked={selectedIds.has(f.id)} />
                    </div>
                  )}
                  {f.starred && (
                    <span className="absolute top-2 right-2.5 text-xs" style={{ color: 'var(--warning)' }}>
                      ★
                    </span>
                  )}
                  {offlineIds.has(f.id) && (
                    <span
                      title="Available offline"
                      className="absolute bottom-1.5 right-1.5 w-5 h-5 rounded-full bg-black/55 backdrop-blur-xs flex items-center justify-center"
                      style={{ color: 'var(--success)' }}
                    >
                      <CheckCircle2 size={11.5} />
                    </span>
                  )}
                </div>
                <div className="p-2.5 space-y-1 min-w-0">
                  <div className="text-xs font-medium truncate">{f.name}</div>
                  <div className="flex items-center justify-between text-[11px] mono" style={{ color: 'var(--ink-3)' }}>
                    <span>{formatBytes(f.size)}</span>
                    <span>{formatDate(f.modifiedTime).slice(0, 6)}</span>
                  </div>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}
      {hasMoreFiles && <div ref={loadMoreRef} className="h-8" />}
    </div>
  );
}
