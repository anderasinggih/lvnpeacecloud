import { useEffect, useRef } from 'react';
import { ChevronRight, HardDrive, Lock, Minus, Plus } from 'lucide-react';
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
  onLockVault: () => void;
}

export function FinderPathBar({
  items,
  totalCount,
  selectedCount,
  view,
  gridScale,
  vaultUnlocked,
  onGridScaleChange,
  onNavigateFolder,
  onLockVault,
}: FinderPathBarProps) {
  const scrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = scrollRef.current;
    if (el) {
      el.scrollLeft = el.scrollWidth;
    }
  }, [items]);

  if (items.length === 0) return null;

  return (
    <div
      style={{ background: 'var(--sidebar)', color: 'var(--ink-2)' }}
      className="shrink-0 b-t h-8 px-2.5 sm:px-4 flex items-center justify-between gap-2 text-[11px] select-none mb-[calc(env(safe-area-inset-bottom,0px)+4.1rem)] md:mb-0"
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
                style={{ color: isLast ? 'var(--ink)' : 'var(--ink-2)' }}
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
                <span className="max-w-[150px] sm:max-w-[200px] truncate">{seg.name}</span>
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
              className="finder-slider hidden sm:block w-16 cursor-pointer"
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
            <span className="hidden sm:inline">Lock</span>
          </button>
        )}
      </div>
    </div>
  );
}
