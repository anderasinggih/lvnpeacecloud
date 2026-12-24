import { useEffect, useRef } from 'react';
import { LayoutGrid, List, Menu, Search, Settings, X } from 'lucide-react';
import type { ViewMode } from '../../lib/types';

interface FloatingHeaderProps {
  search: string;
  onSearchChange: (val: string) => void;
  view: ViewMode;
  onViewChange: (v: ViewMode) => void;
  onOpenSidebar: () => void;
  onOpenSettings: () => void;
}

export function FloatingHeader({
  search,
  onSearchChange,
  view,
  onViewChange,
  onOpenSidebar,
  onOpenSettings,
}: FloatingHeaderProps) {
  const inputRef = useRef<HTMLInputElement>(null);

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

  return (
    <div className="absolute top-0 inset-x-0 z-20 floating-top-wrap px-3 sm:px-5 pointer-events-none">
      <header className="ios-glass pointer-events-auto h-[52px] rounded-[20px] px-2 sm:px-2.5 flex items-center justify-between gap-2 max-w-full">
        {/* Left: Menu (mobile) + Search */}
        <div className="flex items-center gap-1.5 flex-1 min-w-0">
          <button
            type="button"
            aria-label="Open menu"
            onClick={onOpenSidebar}
            className="md:hidden h-9 w-9 rounded-full flex items-center justify-center shrink-0 hover:opacity-75 cursor-pointer"
            style={{ color: 'var(--ink-2)' }}
          >
            <Menu size={17} />
          </button>

          <div className="relative flex-1 min-w-0 max-w-md">
            <Search
              size={15}
              className="absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
              style={{ color: 'var(--ink-3)' }}
            />
            <input
              ref={inputRef}
              type="text"
              value={search}
              onChange={(e) => onSearchChange(e.target.value)}
              placeholder="Search Drive..."
              style={{ background: 'transparent', color: 'var(--ink)' }}
              className="w-full h-9 pl-9 pr-11 text-[13px] rounded-full focus:outline-none"
            />
            <div className="absolute right-2 top-1/2 -translate-y-1/2 flex items-center">
              {search ? (
                <button
                  type="button"
                  aria-label="Clear search"
                  onClick={() => onSearchChange('')}
                  className="p-1 rounded-full cursor-pointer"
                  style={{ color: 'var(--ink-3)' }}
                >
                  <X size={13} />
                </button>
              ) : (
                <kbd
                  className="hidden sm:inline-block mono text-[10px] px-1.5 py-0.5 rounded-md b-all"
                  style={{ color: 'var(--ink-3)', background: 'var(--card)' }}
                >
                  ⌘K
                </kbd>
              )}
            </div>
          </div>
        </div>

        {/* Right: Quick View Switch + Settings */}
        <div className="flex items-center gap-1.5 shrink-0">
          <div className="inline-flex h-8 p-0.5 rounded-full b-all" style={{ background: 'var(--bg)' }}>
            <button
              type="button"
              title="List view"
              onClick={() => onViewChange('list')}
              style={{
                background: view === 'list' ? 'var(--card)' : 'transparent',
                color: view === 'list' ? 'var(--ink)' : 'var(--ink-3)',
              }}
              className="px-2 rounded-full flex items-center cursor-pointer transition-colors"
            >
              <List size={14} />
            </button>
            <button
              type="button"
              title="Grid view"
              onClick={() => onViewChange('grid')}
              style={{
                background: view === 'grid' ? 'var(--card)' : 'transparent',
                color: view === 'grid' ? 'var(--ink)' : 'var(--ink-3)',
              }}
              className="px-2 rounded-full flex items-center cursor-pointer transition-colors"
            >
              <LayoutGrid size={14} />
            </button>
          </div>

          <button
            type="button"
            title="Settings"
            aria-label="Settings"
            onClick={onOpenSettings}
            style={{ color: 'var(--ink-2)' }}
            className="h-8 w-8 rounded-full flex items-center justify-center hover:opacity-75 cursor-pointer"
          >
            <Settings size={16} />
          </button>
        </div>
      </header>
    </div>
  );
}
