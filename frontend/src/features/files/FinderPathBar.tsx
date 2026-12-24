import { useEffect, useRef } from 'react';
import { ChevronRight, HardDrive, Lock } from 'lucide-react';
import type { Breadcrumb } from '../../lib/types';
import { FileIcon, MacFolderIcon } from '../../ui/FileIcon';

interface FinderPathBarProps {
  items: Breadcrumb[];
  vaultUnlocked: boolean;
  onNavigateFolder: (folderId: string) => void;
  onLockVault: () => void;
}

export function FinderPathBar({
  items,
  vaultUnlocked,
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
      className="shrink-0 b-t h-8 px-3 sm:px-4 flex items-center justify-between gap-2 text-[11px] select-none mb-[calc(env(safe-area-inset-bottom,0px)+4.5rem)] md:mb-0"
    >
      <div
        ref={scrollRef}
        className="flex items-center gap-0.5 overflow-x-auto no-scrollbar whitespace-nowrap min-w-0"
      >
        {items.map((seg, idx) => {
          const isFirst = idx === 0;
          const isLast = idx === items.length - 1;
          const clickable = seg.isFolder && (!isLast || items.length > 1);

          return (
            <span key={`${seg.id}-${idx}`} className="inline-flex items-center gap-0.5 shrink-0">
              {idx > 0 && (
                <ChevronRight size={12} className="shrink-0 opacity-45" style={{ color: 'var(--ink-3)' }} />
              )}
              <button
                type="button"
                disabled={!clickable}
                onClick={() => clickable && onNavigateFolder(seg.id || 'root')}
                style={{ color: isLast ? 'var(--ink)' : 'var(--ink-2)' }}
                className={`inline-flex items-center gap-1.5 px-1.5 py-0.5 rounded transition-colors ${
                  isLast ? 'font-medium' : ''
                } ${clickable ? 'hover:bg-[var(--hover)] cursor-pointer' : 'cursor-default'}`}
              >
                {isFirst && seg.isFolder ? (
                  <HardDrive size={12} className="shrink-0 opacity-75" />
                ) : seg.isFolder ? (
                  <MacFolderIcon size={13} />
                ) : (
                  <FileIcon fileType={seg.fileType || 'other'} size={13} />
                )}
                <span className="max-w-[200px] truncate">{seg.name}</span>
              </button>
            </span>
          );
        })}
      </div>

      {vaultUnlocked && (
        <button
          type="button"
          onClick={onLockVault}
          title="Lock Trash & Protected Folders"
          style={{ color: 'var(--primary)' }}
          className="shrink-0 inline-flex items-center gap-1 px-2 py-0.5 rounded-md hover:bg-[var(--primary-soft)] font-medium transition-colors cursor-pointer"
        >
          <Lock size={11} />
          <span>Lock Vault</span>
        </button>
      )}
    </div>
  );
}
