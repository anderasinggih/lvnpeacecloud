import { useEffect, useRef, useState } from 'react';
import type { RefObject } from 'react';
import { LiquiGlass } from '@liqui-design/glass';
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  Check,
  CheckSquare,
  ChevronLeft,
  ChevronRight,
  Cloud,
  Ellipsis,
  FolderPlus,
  FolderUp,
  LayoutGrid,
  List,
  PanelRight,
  RefreshCw,
  ScanLine,
  Search,
  Upload,
  X,
} from 'lucide-react';
import type { Account, ViewMode } from '../../lib/types';
import { hapticTap } from '../../lib/haptics';

interface FloatingHeaderProps {
  activeAccount: Account | null;
  transferCount?: number;
  search: string;
  onSearchChange: (val: string) => void;
  view: ViewMode;
  onViewChange: (v: ViewMode) => void;
  sortBy: string;
  sortDir: string;
  onSortChange: (by: string, dir: string) => void;
  showFileControls: boolean;
  inspectorOpen: boolean;
  onToggleInspector: () => void;
  onBack: () => void;
  onForward: () => void;
  onUploadFiles: () => void;
  onUploadFolder: () => void;
  onNewFolder: () => void;
  onScanDocument?: () => void;
  onSyncNow: () => void;
  onSelectAll: () => void;
  onOpenMobileSheet: () => void;
  isMember?: boolean;
  canWrite?: boolean;
  statusMessage?: string;
  onDismissStatus?: () => void;
  selectMode?: boolean;
  selectedCount?: number;
  totalCount?: number;
  onToggleSelectAll?: () => void;
  onExitSelectMode?: () => void;
  scrollContainerRef?: RefObject<HTMLElement | null>;
  resetScrollKey?: string;
}

const SORT_FIELDS: Array<{ key: 'name' | 'kind' | 'modified' | 'created' | 'size' | 'starred'; label: string; defaultDir: 'asc' | 'desc' }> = [
  { key: 'name', label: 'Name', defaultDir: 'asc' },
  { key: 'kind', label: 'Kind', defaultDir: 'asc' },
  { key: 'modified', label: 'Date Modified', defaultDir: 'desc' },
  { key: 'created', label: 'Date Created', defaultDir: 'desc' },
  { key: 'size', label: 'Size', defaultDir: 'desc' },
  { key: 'starred', label: 'Starred', defaultDir: 'desc' },
];

export function FloatingHeader({
  activeAccount,
  transferCount = 0,
  search,
  onSearchChange,
  view,
  onViewChange,
  sortBy,
  sortDir,
  onSortChange,
  showFileControls,
  inspectorOpen,
  onToggleInspector,
  onBack,
  onForward,
  onUploadFiles,
  onUploadFolder,
  onNewFolder,
  onScanDocument,
  onSyncNow,
  onSelectAll,
  onOpenMobileSheet,
  isMember = false,
  canWrite = true,
  statusMessage = '',
  onDismissStatus,
  selectMode = false,
  selectedCount = 0,
  totalCount = 0,
  onToggleSelectAll,
  onExitSelectMode,
  scrollContainerRef,
  resetScrollKey = '',
}: FloatingHeaderProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const menuWrapRef = useRef<HTMLDivElement>(null);
  const [openMenu, setOpenMenu] = useState<'sort' | 'more' | null>(null);
  const [searchFocused, setSearchFocused] = useState(false);
  const [scrollHidden, setScrollHidden] = useState(false);

  useEffect(() => {
    setScrollHidden(false);
  }, [resetScrollKey]);

  useEffect(() => {
    let lastWinY = window.scrollY || 0;
    let lastElY = scrollContainerRef?.current?.scrollTop || 0;
    let accDelta = 0;
    let raf = 0;

    const handleDelta = (y: number, prev: number) => {
      if (y <= 36) {
        accDelta = 0;
        setScrollHidden(false);
        return;
      }
      const dy = y - prev;
      if (Math.abs(dy) < 1) return;
      if ((dy > 0 && accDelta < 0) || (dy < 0 && accDelta > 0)) {
        accDelta = 0;
      }
      accDelta += dy;
      if (accDelta > 28 && y > 64) {
        accDelta = 0;
        setScrollHidden(true);
      } else if (accDelta < -14) {
        accDelta = 0;
        setScrollHidden(false);
      }
    };

    const onWinScroll = () => {
      if (raf) return;
      raf = requestAnimationFrame(() => {
        raf = 0;
        const y = Math.max(0, window.scrollY || document.documentElement.scrollTop || 0);
        handleDelta(y, lastWinY);
        lastWinY = y;
      });
    };

    const el = scrollContainerRef?.current;
    const onElScroll = () => {
      if (raf || !el) return;
      raf = requestAnimationFrame(() => {
        raf = 0;
        const y = Math.max(0, el.scrollTop || 0);
        handleDelta(y, lastElY);
        lastElY = y;
      });
    };

    window.addEventListener('scroll', onWinScroll, { passive: true });
    el?.addEventListener('scroll', onElScroll, { passive: true });
    return () => {
      if (raf) cancelAnimationFrame(raf);
      window.removeEventListener('scroll', onWinScroll);
      el?.removeEventListener('scroll', onElScroll);
    };
  }, [scrollContainerRef]);

  const isHeaderHidden =
    scrollHidden &&
    !selectMode &&
    !searchFocused &&
    search.length === 0 &&
    !openMenu &&
    !statusMessage;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        inputRef.current?.focus();
      } else if (e.key === 'Escape' && openMenu) {
        setOpenMenu(null);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [openMenu]);

  useEffect(() => {
    if (!openMenu) return;
    const onDown = (e: MouseEvent) => {
      if (menuWrapRef.current && !menuWrapRef.current.contains(e.target as Node)) {
        setOpenMenu(null);
      }
    };
    window.addEventListener('mousedown', onDown);
    return () => window.removeEventListener('mousedown', onDown);
  }, [openMenu]);

  const iconBtn =
    'h-8 w-8 rounded-full flex items-center justify-center hover:bg-[var(--hover)] cursor-pointer transition-colors shrink-0';

  return (
    <div className="fixed md:absolute top-0 inset-x-0 z-20 floating-top-wrap px-2.5 sm:px-5 pointer-events-none">
      {selectMode && (
        <LiquiGlass
          radius={26}
          corner="round"
          blur={0.25}
          frost={0.24}
          refraction={54}
          bezel={15}
          elevated
          className="lg:hidden pointer-events-auto h-[52px] max-w-full ios-pop-in"
          contentClassName="h-full px-3 flex items-center justify-between gap-2"
        >
          <button
            type="button"
            onClick={() => {
              hapticTap();
              onToggleSelectAll?.();
            }}
            style={{ color: 'var(--primary)' }}
            className="text-xs font-semibold px-1.5 py-1.5 rounded-full active:opacity-70 whitespace-nowrap cursor-pointer shrink-0"
          >
            {totalCount > 0 && selectedCount >= totalCount ? 'Deselect All' : 'Select All'}
          </button>

          <span
            key={statusMessage || 'sel-count'}
            className="text-[13px] font-semibold mono truncate text-center ios-status-in"
            style={{ color: statusMessage ? 'var(--primary)' : 'var(--ink)' }}
          >
            {statusMessage || `${selectedCount} selected`}
          </span>

          <button
            type="button"
            onClick={() => {
              hapticTap();
              onExitSelectMode?.();
            }}
            style={{ background: 'var(--primary)', color: 'var(--primary-ink)' }}
            className="h-8 px-3.5 rounded-full text-xs font-semibold active:scale-95 transition-transform whitespace-nowrap cursor-pointer shrink-0"
          >
            Done
          </button>
        </LiquiGlass>
      )}

      <div
        style={{
          transform: isHeaderHidden
            ? 'translate3d(0, calc(-100% - env(safe-area-inset-top, 0px) - 24px), 0)'
            : 'translate3d(0, 0, 0)',
          transition: 'transform 380ms cubic-bezier(0.25, 0.9, 0.3, 1)',
        }}
        className={`${selectMode ? 'hidden lg:block' : 'block'} ${
          isHeaderHidden ? 'pointer-events-none' : 'pointer-events-auto'
        } max-w-full will-change-transform`}
      >
        <LiquiGlass
          role="banner"
          radius={26}
          corner="round"
          blur={0.25}
          frost={0.24}
          refraction={54}
          bezel={15}
          elevated
          className="h-[52px] md:h-11 max-w-full"
          contentClassName="h-full px-2.5 flex items-center justify-between gap-1.5"
        >
        <div className="flex items-center gap-1 flex-1 min-w-0">
          <button
            type="button"
            aria-label="Account & locations"
            onClick={() => {
              hapticTap();
              onOpenMobileSheet();
            }}
            className="md:hidden relative h-8 w-8 rounded-full flex items-center justify-center shrink-0 active:scale-95 transition-transform cursor-pointer"
          >
            {activeAccount?.avatarUrl ? (
              <img
                src={activeAccount.avatarUrl}
                alt=""
                referrerPolicy="no-referrer"
                className="w-7 h-7 rounded-full object-cover b-all"
              />
            ) : (
              <span
                className="w-7 h-7 rounded-full flex items-center justify-center"
                style={{ background: 'var(--primary)', color: 'var(--primary-ink)' }}
              >
                <Cloud size={14} />
              </span>
            )}
            {transferCount > 0 && (
              <span
                className="absolute top-0.5 right-0.5 w-2 h-2 rounded-full ring-2 ring-[var(--card)]"
                style={{ background: 'var(--primary)' }}
              />
            )}
          </button>

          <div className="hidden sm:flex items-center shrink-0">
            <button
              type="button"
              title="Back"
              aria-label="Back"
              onClick={onBack}
              style={{ color: 'var(--ink-2)' }}
              className={iconBtn}
            >
              <ChevronLeft size={16} />
            </button>
            <button
              type="button"
              title="Forward"
              aria-label="Forward"
              onClick={onForward}
              style={{ color: 'var(--ink-2)' }}
              className={iconBtn}
            >
              <ChevronRight size={16} />
            </button>
            <div className="h-4 w-px mx-1" style={{ background: 'var(--border)' }} />
          </div>

          <div className="relative flex-1 min-w-0 flex items-center h-9 overflow-hidden">
            {statusMessage && !searchFocused ? (
              <button
                type="button"
                key={statusMessage}
                onClick={() => {
                  onDismissStatus?.();
                  window.setTimeout(() => inputRef.current?.focus(), 0);
                }}
                style={{ color: 'var(--ink)' }}
                className="ios-status-in w-full h-9 px-2 text-left text-[13px] font-medium truncate cursor-text"
              >
                {statusMessage}
              </button>
            ) : (
              <div className="ios-status-in relative flex-1 min-w-0 flex items-center">
                <Search
                  size={15}
                  className="ml-1.5 mr-2 shrink-0 pointer-events-none"
                  style={{ color: 'var(--ink-3)' }}
                />
                <input
                  ref={inputRef}
                  type="text"
                  value={search}
                  onFocus={() => setSearchFocused(true)}
                  onBlur={() => setSearchFocused(false)}
                  onChange={(e) => onSearchChange(e.target.value)}
                  placeholder="Search..."
                  style={{ background: 'transparent', color: 'var(--ink)' }}
                  className="w-full h-9 pr-7 text-[13px] border-0 bg-transparent focus:outline-none"
                />
                {search && (
                  <button
                    type="button"
                    aria-label="Clear search"
                    onClick={() => onSearchChange('')}
                    className="absolute right-0.5 top-1/2 -translate-y-1/2 p-1.5 rounded-full hover:bg-[var(--hover)] cursor-pointer"
                    style={{ color: 'var(--ink-3)' }}
                  >
                    <X size={13} />
                  </button>
                )}
              </div>
            )}
          </div>
        </div>

        <div ref={menuWrapRef} className="relative flex items-center gap-0.5 shrink-0">
          {showFileControls && (
            <>
              <div className="h-4 w-px mx-1" style={{ background: 'var(--border)' }} />

              <button
                type="button"
                title={view === 'grid' ? 'Switch to List view' : 'Switch to Grid view'}
                aria-label={view === 'grid' ? 'Switch to List view' : 'Switch to Grid view'}
                onClick={() => {
                  hapticTap();
                  onViewChange(view === 'grid' ? 'list' : 'grid');
                }}
                style={{ color: 'var(--ink-2)' }}
                className={iconBtn}
              >
                {view === 'grid' ? <List size={15.5} /> : <LayoutGrid size={15.5} />}
              </button>

              <button
                type="button"
                title="Sort by"
                aria-label="Sort by"
                onClick={() => {
                  hapticTap();
                  setOpenMenu((m) => (m === 'sort' ? null : 'sort'));
                }}
                style={{
                  background: openMenu === 'sort' ? 'var(--primary-soft)' : 'transparent',
                  color: openMenu === 'sort' ? 'var(--primary)' : 'var(--ink-2)',
                }}
                className={iconBtn}
              >
                <ArrowUpDown size={14.5} />
              </button>

              <button
                type="button"
                title={inspectorOpen ? 'Hide Inspector' : 'Show Inspector'}
                aria-label={inspectorOpen ? 'Hide Inspector' : 'Show Inspector'}
                onClick={onToggleInspector}
                style={{
                  background: inspectorOpen ? 'var(--primary-soft)' : 'transparent',
                  color: inspectorOpen ? 'var(--primary)' : 'var(--ink-3)',
                }}
                className="hidden lg:flex h-8 w-8 rounded-full items-center justify-center hover:bg-[var(--hover)] cursor-pointer transition-colors shrink-0"
              >
                <PanelRight size={15} />
              </button>

              <button
                type="button"
                title="Actions"
                aria-label="Actions"
                onClick={() => {
                  hapticTap();
                  setOpenMenu((m) => (m === 'more' ? null : 'more'));
                }}
                style={{
                  background: openMenu === 'more' ? 'var(--primary-soft)' : 'transparent',
                  color: openMenu === 'more' ? 'var(--primary)' : 'var(--ink-2)',
                }}
                className={iconBtn}
              >
                <Ellipsis size={15} />
              </button>
            </>
          )}

          {openMenu === 'sort' && (
            <div className="ios-pop-in absolute right-0 top-12 w-48 z-40">
              <LiquiGlass
                radius={16}
                frost={0.44}
                refraction={40}
                bezel={12}
                elevated
                className="w-full"
                contentClassName="max-h-[70dvh] overflow-y-auto p-1.5 text-xs"
              >
                <div className="px-2.5 py-1 text-[11px] font-medium" style={{ color: 'var(--ink-3)' }}>
                  Sort By
                </div>
                {SORT_FIELDS.map((item) => {
                  const active = sortBy === item.key;
                  return (
                    <button
                      key={item.key}
                      type="button"
                      onClick={() => {
                        hapticTap();
                        onSortChange(item.key, active ? sortDir : item.defaultDir);
                        setOpenMenu(null);
                      }}
                      className="w-full px-2.5 py-1.5 rounded-lg flex items-center justify-between hover:bg-[var(--hover)] cursor-pointer"
                      style={{ color: active ? 'var(--primary)' : 'var(--ink)' }}
                    >
                      <span className={active ? 'font-medium' : ''}>{item.label}</span>
                      {active && <Check size={13} />}
                    </button>
                  );
                })}

                <div className="my-1 b-t" />

                <div className="px-2.5 py-1 text-[11px] font-medium" style={{ color: 'var(--ink-3)' }}>
                  Order
                </div>
                <button
                  type="button"
                  onClick={() => {
                    onSortChange(sortBy, 'asc');
                    setOpenMenu(null);
                  }}
                  className="w-full px-2.5 py-1.5 rounded-lg flex items-center justify-between hover:bg-[var(--hover)] cursor-pointer"
                  style={{ color: sortDir === 'asc' ? 'var(--primary)' : 'var(--ink)' }}
                >
                  <span className="inline-flex items-center gap-2">
                    <ArrowUp size={12.5} />
                    <span>Ascending</span>
                  </span>
                  {sortDir === 'asc' && <Check size={13} />}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    onSortChange(sortBy, 'desc');
                    setOpenMenu(null);
                  }}
                  className="w-full px-2.5 py-1.5 rounded-lg flex items-center justify-between hover:bg-[var(--hover)] cursor-pointer"
                  style={{ color: sortDir === 'desc' ? 'var(--primary)' : 'var(--ink)' }}
                >
                  <span className="inline-flex items-center gap-2">
                    <ArrowDown size={12.5} />
                    <span>Descending</span>
                  </span>
                  {sortDir === 'desc' && <Check size={13} />}
                </button>
              </LiquiGlass>
            </div>
          )}

          {openMenu === 'more' && (
            <div className="ios-pop-in absolute right-0 top-12 w-48 z-40">
              <LiquiGlass
                radius={16}
                frost={0.44}
                refraction={40}
                bezel={12}
                elevated
                className="w-full"
                contentClassName="max-h-[70dvh] overflow-y-auto p-1.5 text-xs"
              >
              {canWrite && (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      setOpenMenu(null);
                      onNewFolder();
                    }}
                    className="w-full px-2.5 py-1.5 rounded-lg flex items-center gap-2.5 hover:bg-[var(--hover)] cursor-pointer"
                  >
                    <FolderPlus size={14} style={{ color: 'var(--ink-2)' }} />
                    <span>New Folder</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setOpenMenu(null);
                      onUploadFiles();
                    }}
                    className="w-full px-2.5 py-1.5 rounded-lg flex items-center gap-2.5 hover:bg-[var(--hover)] cursor-pointer"
                  >
                    <Upload size={14} style={{ color: 'var(--ink-2)' }} />
                    <span>Upload Files</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setOpenMenu(null);
                      onUploadFolder();
                    }}
                    className="w-full px-2.5 py-1.5 rounded-lg flex items-center gap-2.5 hover:bg-[var(--hover)] cursor-pointer"
                  >
                    <FolderUp size={14} style={{ color: 'var(--ink-2)' }} />
                    <span>Upload Folder</span>
                  </button>
                  {onScanDocument && (
                    <button
                      type="button"
                      onClick={() => {
                        setOpenMenu(null);
                        onScanDocument();
                      }}
                      className="w-full px-2.5 py-1.5 rounded-lg flex items-center gap-2.5 hover:bg-[var(--hover)] cursor-pointer"
                    >
                      <ScanLine size={14} style={{ color: 'var(--ink-2)' }} />
                      <span>Scan Document</span>
                    </button>
                  )}

                  <div className="my-1 b-t" />
                </>
              )}

              <button
                type="button"
                onClick={() => {
                  setOpenMenu(null);
                  onSelectAll();
                }}
                className="hidden md:flex w-full px-2.5 py-1.5 rounded-lg items-center gap-2.5 hover:bg-[var(--hover)] cursor-pointer"
              >
                <CheckSquare size={14} style={{ color: 'var(--ink-2)' }} />
                <span>Select All</span>
              </button>
              {!isMember && (
                <button
                  type="button"
                  onClick={() => {
                    setOpenMenu(null);
                    onSyncNow();
                  }}
                  className="w-full px-2.5 py-1.5 rounded-lg flex items-center gap-2.5 hover:bg-[var(--hover)] cursor-pointer"
                >
                  <RefreshCw size={14} style={{ color: 'var(--ink-2)' }} />
                  <span>Sync Now</span>
                </button>
              )}
              </LiquiGlass>
            </div>
          )}
        </div>
        </LiquiGlass>
      </div>
    </div>
  );
}
