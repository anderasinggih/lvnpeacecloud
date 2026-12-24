import { ChevronRight, FolderTree, Lock, Minus, Plus, Trash2 } from 'lucide-react';
import { hapticTap } from '../../lib/haptics';
import type { Breadcrumb, FileRecord, FileTypeFilter, Section, Tag, ViewMode } from '../../lib/types';

const TYPE_CHIPS: Array<[FileTypeFilter, string]> = [
  ['all', 'All'],
  ['image', 'Photos'],
  ['video', 'Videos'],
  ['audio', 'Audio'],
  ['pdf', 'PDF'],
  ['code', 'Code'],
  ['doc', 'Docs'],
];

interface WorkspaceHeaderProps {
  section: Section;
  folderId: string;
  activeTagId: number | null;
  fileType: FileTypeFilter;
  trimmedSearch: string;
  view: ViewMode;
  gridScale: number;
  files: FileRecord[];
  tags: Tag[];
  crumbs: Breadcrumb[];
  finderPathItems: Breadcrumb[];
  selectMode: boolean;
  selectedIds: Set<string>;
  isViewLocked: boolean;
  vaultUnlocked: boolean;
  organizerConfigured: boolean;
  onEnterSelectMode: () => void;
  onToggleSelectAll: () => void;
  onClearSelection: () => void;
  onOpenFolder: (id: string) => void;
  onGridScaleChange: (scale: number) => void;
  onLockVault: () => void;
  onEmptyTrash: () => void;
  onFilterTypeChange: (key: FileTypeFilter) => void;
  onOpenOrganize: (folderId: string, folderName: string) => void;
}

export function WorkspaceHeader({
  section,
  folderId,
  activeTagId,
  fileType,
  trimmedSearch,
  view,
  gridScale,
  files,
  tags,
  crumbs,
  finderPathItems,
  selectMode,
  selectedIds,
  isViewLocked,
  vaultUnlocked,
  organizerConfigured,
  onEnterSelectMode,
  onToggleSelectAll,
  onClearSelection,
  onOpenFolder,
  onGridScaleChange,
  onLockVault,
  onEmptyTrash,
  onFilterTypeChange,
  onOpenOrganize,
}: WorkspaceHeaderProps) {
  const isBrowserSection = section !== 'dashboard' && section !== 'shares' && section !== 'transfers';
  const showMobileBreadcrumb = isBrowserSection && finderPathItems.length > 1;
  const currentFolderName = crumbs[crumbs.length - 1]?.name || 'My Drive';

  return (
    <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5 mb-3.5">
      {selectMode && (
        <div className="lg:hidden flex items-center justify-between gap-2 w-full">
          <div className="flex items-center gap-2.5 text-xs">
            <button
              type="button"
              onClick={() => {
                hapticTap();
                onToggleSelectAll();
              }}
              style={{ color: 'var(--primary)' }}
              className="font-medium cursor-pointer"
            >
              {selectedIds.size >= files.length ? 'Deselect All' : 'Select All'}
            </button>
            <span className="mono" style={{ color: 'var(--ink-3)' }}>
              {selectedIds.size} selected
            </span>
          </div>
          <button
            type="button"
            onClick={() => {
              hapticTap();
              onClearSelection();
            }}
            style={{ background: 'var(--primary)', color: 'var(--primary-ink)' }}
            className="h-8 px-3.5 rounded-full text-xs font-medium cursor-pointer"
          >
            Done
          </button>
        </div>
      )}

      <div className={`${selectMode ? 'hidden lg:flex' : 'flex'} items-center justify-between gap-2 min-w-0`}>
        {showMobileBreadcrumb && (
          <div className="md:hidden flex items-center gap-0.5 overflow-x-auto no-scrollbar whitespace-nowrap min-w-0 text-sm">
            {finderPathItems.map((seg, idx) => {
              const isLast = idx === finderPathItems.length - 1;
              const clickable = seg.isFolder && (!isLast || finderPathItems.length > 1);
              return (
                <span key={`${seg.id}-${idx}`} className="inline-flex items-center gap-0.5 shrink-0">
                  {idx > 0 && (
                    <ChevronRight size={13} className="shrink-0 opacity-45" style={{ color: 'var(--ink-3)' }} />
                  )}
                  <button
                    type="button"
                    disabled={!clickable}
                    onClick={() => clickable && onOpenFolder(seg.id || 'root')}
                    style={{ color: isLast ? 'var(--ink)' : 'var(--ink-2)' }}
                    className={`max-w-[155px] truncate ${isLast ? 'font-semibold' : 'font-normal'} ${
                      clickable ? 'cursor-pointer' : 'cursor-default'
                    }`}
                  >
                    {seg.name}
                  </button>
                </span>
              );
            })}
          </div>
        )}

        <div
          className={`${
            showMobileBreadcrumb ? 'hidden md:flex' : 'flex'
          } items-center gap-2 min-w-0 text-[15px] md:text-sm font-semibold tracking-[-0.01em] truncate`}
        >
          {trimmedSearch ? (
            <span className="truncate">Search: &ldquo;{trimmedSearch}&rdquo;</span>
          ) : activeTagId ? (
            <span className="truncate">#{tags.find((t) => t.id === activeTagId)?.name}</span>
          ) : section !== 'drive' ? (
            <span className="capitalize">
              {section === 'shares'
                ? 'Shared Links'
                : section === 'dashboard'
                  ? 'Storage Analytics'
                  : section === 'transfers'
                    ? 'Transfers'
                    : section}
            </span>
          ) : (
            <span className="truncate">{currentFolderName}</span>
          )}
        </div>

        {isBrowserSection && (
          <div className="lg:hidden flex items-center gap-1.5 shrink-0">
            {files.length > 0 && !isViewLocked && (
              <button
                type="button"
                onClick={() => {
                  hapticTap();
                  onEnterSelectMode();
                }}
                style={{ color: 'var(--primary)', background: 'var(--card)', borderColor: 'var(--border)' }}
                className="rounded-full h-8 md:h-7 px-3 md:px-2.5 border text-xs md:text-[11px] font-medium cursor-pointer"
              >
                Select
              </button>
            )}
            {view === 'grid' && (
              <div
                style={{ background: 'var(--card)', borderColor: 'var(--border)' }}
                className="md:hidden rounded-full h-8 px-1 border inline-flex items-center gap-0.5"
              >
                <button
                  type="button"
                  aria-label="Zoom out"
                  disabled={gridScale <= 1}
                  onClick={() => {
                    hapticTap();
                    onGridScaleChange(Math.max(1, gridScale - 1));
                  }}
                  className="w-6.5 h-6.5 rounded-full flex items-center justify-center disabled:opacity-30 cursor-pointer"
                  style={{ color: 'var(--ink-2)' }}
                >
                  <Minus size={12} />
                </button>
                <button
                  type="button"
                  aria-label="Zoom in"
                  disabled={gridScale >= 5}
                  onClick={() => {
                    hapticTap();
                    onGridScaleChange(Math.min(5, gridScale + 1));
                  }}
                  className="w-6.5 h-6.5 rounded-full flex items-center justify-center disabled:opacity-30 cursor-pointer"
                  style={{ color: 'var(--ink-2)' }}
                >
                  <Plus size={12} />
                </button>
              </div>
            )}
            {vaultUnlocked && (
              <button
                type="button"
                onClick={() => {
                  hapticTap();
                  onLockVault();
                }}
                style={{ color: 'var(--primary)', background: 'var(--card)', borderColor: 'var(--border)' }}
                className="md:hidden rounded-full h-8 px-3 border inline-flex items-center gap-1 text-xs font-medium cursor-pointer"
              >
                <Lock size={12} />
                <span>Lock</span>
              </button>
            )}
          </div>
        )}
      </div>

      {section === 'trash' && !isViewLocked && files.length > 0 && (
        <button
          type="button"
          onClick={onEmptyTrash}
          style={{ color: 'var(--error)', background: 'var(--card)' }}
          className="self-start sm:self-auto px-3.5 py-1.5 rounded-full b-all text-xs font-medium inline-flex items-center gap-1.5 hover:bg-red-500/10 whitespace-nowrap cursor-pointer"
        >
          <Trash2 size={13} />
          <span>Empty Trash</span>
        </button>
      )}

      {isBrowserSection && section !== 'trash' && (
        <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar shrink-0 -mx-2.5 px-2.5 sm:mx-0 sm:px-0">
          {TYPE_CHIPS.map(([key, label]) => {
            const active = fileType === key;
            return (
              <button
                key={key}
                type="button"
                onClick={() => {
                  hapticTap();
                  onFilterTypeChange(key);
                }}
                style={
                  active
                    ? { background: 'var(--primary)', color: 'var(--primary-ink)', borderColor: 'var(--primary)' }
                    : { background: 'var(--card)', color: 'var(--ink-2)', borderColor: 'var(--border)' }
                }
                className="px-3 py-1.5 md:px-2.5 md:py-1 rounded-full text-xs md:text-[11px] border font-medium transition-colors cursor-pointer whitespace-nowrap"
              >
                {label}
              </button>
            );
          })}

          {organizerConfigured && section === 'drive' && !activeTagId && !trimmedSearch && !isViewLocked && (
            <button
              type="button"
              onClick={() => onOpenOrganize(folderId, currentFolderName)}
              style={{ background: 'var(--card)', color: 'var(--primary)', borderColor: 'var(--border)' }}
              className="px-3 py-1.5 md:px-2.5 md:py-1 rounded-full text-xs md:text-[11px] border font-medium inline-flex items-center gap-1 hover:opacity-85 cursor-pointer whitespace-nowrap"
            >
              <FolderTree size={12} />
              <span>Organize</span>
            </button>
          )}
        </div>
      )}
    </div>
  );
}
