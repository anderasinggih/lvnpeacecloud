import { useEffect, useRef, useState } from 'react';
import type { RefObject } from 'react';
import { LiquiGlass } from '@liqui-design/glass';
import {
  ArrowUpDown,
  ChevronLeft,
  ChevronRight,
  Cloud,
  Ellipsis,
  LayoutGrid,
  List,
  PanelRight,
  Search,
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
  const [searchFocused, setSearchFocused] = useState(false);
  const [scrollHidden, setScrollHidden] = useState(false);
  const isIOS =
    typeof navigator !== 'undefined' && /iPad|iPhone|iPod/i.test(navigator.userAgent);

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
    !statusMessage;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        inputRef.current?.focus();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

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

        <div className="relative flex items-center gap-0.5 shrink-0">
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

              <div
                title="Sort by"
                style={{ color: 'var(--ink-2)' }}
                className={`relative ${iconBtn}`}
              >
                <ArrowUpDown size={14.5} className="pointer-events-none" />
                <select
                  aria-label="Sort by"
                  value={`field:${sortBy}`}
                  onChange={(e) => {
                    const val = e.target.value;
                    if (val.startsWith('field:')) {
                      const key = val.slice(6);
                      const def = SORT_FIELDS.find((f) => f.key === key)?.defaultDir || 'asc';
                      onSortChange(key, key === sortBy ? sortDir : def);
                    } else if (val.startsWith('dir:')) {
                      onSortChange(sortBy, val.slice(4));
                    }
                  }}
                  className="absolute inset-0 w-full h-full opacity-0 text-[16px] cursor-pointer"
                >
                  <optgroup label="Sort By">
                    {SORT_FIELDS.map((item) => (
                      <option key={item.key} value={`field:${item.key}`}>
                        {item.label}
                      </option>
                    ))}
                  </optgroup>
                  <optgroup label="Order">
                    <option value="dir:asc">{sortDir === 'asc' ? '✓ Ascending' : 'Ascending'}</option>
                    <option value="dir:desc">{sortDir === 'desc' ? '✓ Descending' : 'Descending'}</option>
                  </optgroup>
                </select>
              </div>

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

              <div
                title="Actions"
                style={{ color: 'var(--ink-2)' }}
                className={`relative ${iconBtn}`}
              >
                <Ellipsis size={15} className="pointer-events-none" />
                <select
                  aria-label="Actions"
                  value=""
                  onChange={(e) => {
                    const act = e.target.value;
                    e.currentTarget.value = '';
                    if (act === 'new_folder') onNewFolder();
                    else if (act === 'scan') onScanDocument?.();
                    else if (act === 'upload_files') onUploadFiles();
                    else if (act === 'upload_folder') onUploadFolder();
                    else if (act === 'select_all') onSelectAll();
                    else if (act === 'sync') onSyncNow();
                  }}
                  className="absolute inset-0 w-full h-full opacity-0 text-[16px] cursor-pointer"
                >
                  <option value="" disabled hidden>
                    Actions
                  </option>
                  {canWrite && (
                    <optgroup label="Create & Upload">
                      <option value="new_folder">New Folder</option>
                      {onScanDocument && <option value="scan">Scan Document</option>}
                      <option value="upload_files">Upload Files</option>
                      {!isIOS && <option value="upload_folder">Upload Folder</option>}
                    </optgroup>
                  )}
                  <optgroup label="Workspace">
                    {!isIOS && <option value="select_all">Select All</option>}
                    {!isMember && <option value="sync">Sync Now</option>}
                  </optgroup>
                </select>
              </div>
            </>
          )}
        </div>
        </LiquiGlass>
      </div>
    </div>
  );
}
