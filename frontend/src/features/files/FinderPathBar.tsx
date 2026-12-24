import { useEffect, useRef, useState } from 'react';
import { ChevronRight, HardDrive, Lock, Minus, Plus } from 'lucide-react';
import { getDraggedFileIds, isInternalDrag } from '../../lib/folderUpload';
import type { Breadcrumb, ViewMode } from '../../lib/types';
import { FileIcon, MacFolderIcon } from '../../ui/FileIcon';

interface FinderPathBarProps {
  items: Breadcrumb[];
  totalCount: number;
  selectedCount: number;
  view: ViewMode;
  gridScale: number;
  vaultUnlocked: boolean;
  onGridScaleChange: (scale: number) => void;
  onNavigateFolder: (folderId: string) => void;
  onDropToFolder?: (fileIds: string[], targetFolderId: string, targetFolderName: string) => void;
  onLockVault: () => void;
}

/**
 * Desktop macOS Finder bottom Path + Status + Zoom Bar (hidden on mobile so phone stays 100% fullscreen).
 */
export function FinderPathBar({
  items,
  totalCount,
  selectedCount,
  view,
  gridScale,
  vaultUnlocked,
  onGridScaleChange,
  onNavigateFolder,
  onDropToFolder,
  onLockVault,
}: FinderPathBarProps) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const [dropId, setDropId] = useState<string | null>(null);

  useEffect(() => {
    const el = scrollRef.current;
    if (el) el.scrollLeft = el.scrollWidth;
  }, [items]);

  if (items.length === 0) return null;

  return (
    <div
      style={{ background: 'var(--sidebar)', color: 'var(--ink-2)' }}
      className="hidden md:flex shrink-0 b-t h-8 px-4 items-center justify-between gap-2 text-[11px] select-none"
    >
      {/* Left: Clickable macOS Finder Path Trail */}
      <div
        ref={scrollRef}
        className="flex items-center gap-0.5 overflow-x-auto no-scrollbar whitespace-nowrap min-w-0 flex-1"
      >
        {items.map((seg, idx) => {
          const isFirst = idx === 0;
          const isLast = idx === items.length - 1;
          const clickable = seg.isFolder && (!isLast || items.length > 1);

          return (
            <span key={`${seg.id}-${idx}`} className="inline-flex items-center gap-0.5 shrink-0">
              {idx > 0 && (
                <ChevronRight size={11} className="shrink-0 opacity-45" style={{ color: 'var(--ink-3)' }} />
              )}
              <button
                type="button"
                disabled={!clickable}
                onClick={() => clickable && onNavigateFolder(seg.id || 'root')}
                onDragOver={(e) => {
                  if (!seg.isFolder || !onDropToFolder || !isInternalDrag(e.dataTransfer)) return;
                  e.preventDefault();
                  e.stopPropagation();
                  e.dataTransfer.dropEffect = 'move';
                  setDropId(seg.id || 'root');
                }}
                onDragLeave={() => setDropId(null)}
                onDrop={(e) => {
                  if (!seg.isFolder || !onDropToFolder || !isInternalDrag(e.dataTransfer)) return;
                  e.preventDefault();
                  e.stopPropagation();
                  setDropId(null);
                  const targetId = seg.id || 'root';
                  const ids = getDraggedFileIds(e.dataTransfer).filter((id) => id !== targetId);
                  if (ids.length > 0) onDropToFolder(ids, targetId, seg.name);
                }}
                style={{
                  color: dropId === (seg.id || 'root') ? 'var(--primary)' : isLast ? 'var(--ink)' : 'var(--ink-2)',
                  background: dropId === (seg.id || 'root') ? 'var(--primary-soft)' : undefined,
                }}
                className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded transition-colors ${
                  isLast ? 'font-medium' : ''
                } ${clickable ? 'hover:bg-[var(--hover)] cursor-pointer' : 'cursor-default'}`}
              >
                {isFirst && seg.isFolder ? (
                  <HardDrive size={11} className="shrink-0" style={{ color: 'var(--primary)' }} />
                ) : seg.isFolder ? (
                  <MacFolderIcon size={13} />
                ) : (
                  <FileIcon fileType={seg.fileType || 'other'} size={12} />
                )}
                <span className="max-w-[200px] truncate">{seg.name}</span>
              </button>
            </span>
          );
        })}
      </div>

      {/* Right: Finder Status Count + Zoom Slider + Lock Vault */}
      <div className="flex items-center gap-2 shrink-0">
        {totalCount > 0 && (
          <span className="hidden lg:inline mono text-[10px]" style={{ color: 'var(--ink-3)' }}>
            {selectedCount > 0 ? `${selectedCount} of ${totalCount} selected` : `${totalCount} items`}
          </span>
        )}

        {view === 'grid' && (
          <div className="flex items-center gap-1 pl-1">
            <button
              type="button"
              title="Zoom out"
              aria-label="Zoom out"
              disabled={gridScale <= 1}
              onClick={() => onGridScaleChange(Math.max(1, gridScale - 1))}
              className="p-0.5 rounded hover:bg-[var(--hover)] disabled:opacity-30 cursor-pointer"
              style={{ color: 'var(--ink-2)' }}
            >
              <Minus size={11} />
            </button>
            <input
              type="range"
              aria-label="Icon zoom size"
              min={1}
              max={5}
              step={1}
              value={gridScale}
              onChange={(e) => onGridScaleChange(Number(e.target.value))}
              className="finder-slider w-16 cursor-pointer"
            />
            <button
              type="button"
              title="Zoom in"
              aria-label="Zoom in"
              disabled={gridScale >= 5}
              onClick={() => onGridScaleChange(Math.min(5, gridScale + 1))}
              className="p-0.5 rounded hover:bg-[var(--hover)] disabled:opacity-30 cursor-pointer"
              style={{ color: 'var(--ink-2)' }}
            >
              <Plus size={11} />
            </button>
          </div>
        )}

        {vaultUnlocked && (
          <button
            type="button"
            onClick={onLockVault}
            title="Lock Trash & Protected Folders"
            style={{ color: 'var(--primary)' }}
            className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded hover:bg-[var(--primary-soft)] font-medium transition-colors cursor-pointer"
          >
            <Lock size={11} />
            <span>Lock</span>
          </button>
        )}
      </div>
    </div>
  );
}

/**
 * Mobile-only compact floating pill directly below the search header — keeps the bottom edge 100% fullscreen!
 */
export function MobileFloatingPathPill({
  items,
  view,
  gridScale,
  vaultUnlocked,
  onGridScaleChange,
  onNavigateFolder,
  onLockVault,
}: Omit<FinderPathBarProps, 'totalCount' | 'selectedCount'>) {
  const scrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = scrollRef.current;
    if (el) el.scrollLeft = el.scrollWidth;
  }, [items]);

  const showPath = items.length > 1;
  if (!showPath && !vaultUnlocked && view !== 'grid') return null;

  return (
    <div className="md:hidden mb-3 flex items-center justify-between gap-2">
      {showPath ? (
        <div
          ref={scrollRef}
          className="ios-glass rounded-full h-7 px-2.5 flex items-center gap-0.5 overflow-x-auto no-scrollbar whitespace-nowrap min-w-0 text-[11px]"
        >
          {items.map((seg, idx) => {
            const isFirst = idx === 0;
            const isLast = idx === items.length - 1;
            const clickable = seg.isFolder && (!isLast || items.length > 1);
            return (
              <span key={`${seg.id}-${idx}`} className="inline-flex items-center gap-0.5 shrink-0">
                {idx > 0 && (
                  <ChevronRight size={10} className="shrink-0 opacity-45" style={{ color: 'var(--ink-3)' }} />
                )}
                <button
                  type="button"
                  disabled={!clickable}
                  onClick={() => clickable && onNavigateFolder(seg.id || 'root')}
                  style={{ color: isLast ? 'var(--ink)' : 'var(--ink-2)' }}
                  className={`inline-flex items-center gap-1 px-1 py-0.5 rounded ${
                    isLast ? 'font-medium' : ''
                  } ${clickable ? 'cursor-pointer' : 'cursor-default'}`}
                >
                  {isFirst && seg.isFolder ? (
                    <HardDrive size={10} style={{ color: 'var(--primary)' }} />
                  ) : seg.isFolder ? (
                    <MacFolderIcon size={12} />
                  ) : (
                    <FileIcon fileType={seg.fileType || 'other'} size={11} />
                  )}
                  <span className="max-w-[120px] truncate">{seg.name}</span>
                </button>
              </span>
            );
          })}
        </div>
      ) : (
        <div />
      )}

      <div className="flex items-center gap-1.5 shrink-0">
        {view === 'grid' && (
          <div className="ios-glass rounded-full h-7 px-1.5 inline-flex items-center gap-0.5">
            <button
              type="button"
              aria-label="Zoom out"
              disabled={gridScale <= 1}
              onClick={() => onGridScaleChange(Math.max(1, gridScale - 1))}
              className="w-5 h-5 rounded-full flex items-center justify-center disabled:opacity-30 cursor-pointer"
              style={{ color: 'var(--ink-2)' }}
            >
              <Minus size={11} />
            </button>
            <button
              type="button"
              aria-label="Zoom in"
              disabled={gridScale >= 5}
              onClick={() => onGridScaleChange(Math.min(5, gridScale + 1))}
              className="w-5 h-5 rounded-full flex items-center justify-center disabled:opacity-30 cursor-pointer"
              style={{ color: 'var(--ink-2)' }}
            >
              <Plus size={11} />
            </button>
          </div>
        )}
        {vaultUnlocked && (
          <button
            type="button"
            onClick={onLockVault}
            style={{ color: 'var(--primary)' }}
            className="ios-glass rounded-full h-7 px-2.5 inline-flex items-center gap-1 text-[11px] font-medium cursor-pointer"
          >
            <Lock size={11} />
            <span>Lock</span>
          </button>
        )}
      </div>
    </div>
  );
}
