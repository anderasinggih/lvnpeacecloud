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
      <header className="ios-glass pointer-events-auto h-11 rounded-full px-2 sm:px-3 flex items-center justify-between gap-2 max-w-full">
        {/* Left: Menu (mobile) + Seamless Search (zero nested boxes) */}
        <div className="flex items-center gap-1 flex-1 min-w-0">
          <button
            type="button"
            aria-label="Open menu"
            onClick={onOpenSidebar}
            className="md:hidden h-8 w-8 rounded-full flex items-center justify-center shrink-0 hover:bg-[var(--hover)] cursor-pointer"
            style={{ color: 'var(--ink-2)' }}
          >
            <Menu size={16} />
          </button>

          <div className="relative flex-1 min-w-0 flex items-center">
            <Search
              size={15}
              className="ml-1.5 mr-2 shrink-0 pointer-events-none"
              style={{ color: 'var(--ink-3)' }}
            />
            <input
              ref={inputRef}
              type="text"
              value={search}
              onChange={(e) => onSearchChange(e.target.value)}
              placeholder="Search Drive..."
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
        </div>

        {/* Right: Clean View Switch + Settings (no nested pill borders) */}
        <div className="flex items-center gap-0.5 shrink-0">
          <div className="h-4 w-px mx-1" style={{ background: 'var(--border)' }} />
          <button
            type="button"
            title="List view"
            aria-label="List view"
            onClick={() => onViewChange('list')}
            style={{
              background: view === 'list' ? 'var(--primary-soft)' : 'transparent',
              color: view === 'list' ? 'var(--primary)' : 'var(--ink-3)',
            }}
            className="h-8 w-8 rounded-full flex items-center justify-center hover:bg-[var(--hover)] cursor-pointer transition-colors"
          >
            <List size={15} />
          </button>
          <button
            type="button"
            title="Grid view"
            aria-label="Grid view"
            onClick={() => onViewChange('grid')}
            style={{
              background: view === 'grid' ? 'var(--primary-soft)' : 'transparent',
              color: view === 'grid' ? 'var(--primary)' : 'var(--ink-3)',
            }}
            className="h-8 w-8 rounded-full flex items-center justify-center hover:bg-[var(--hover)] cursor-pointer transition-colors"
          >
            <LayoutGrid size={15} />
          </button>
          <button
            type="button"
            title="Settings"
            aria-label="Settings"
            onClick={onOpenSettings}
            style={{ color: 'var(--ink-2)' }}
            className="h-8 w-8 rounded-full flex items-center justify-center hover:bg-[var(--hover)] cursor-pointer transition-colors"
          >
            <Settings size={15} />
          </button>
        </div>
      </header>
    </div>
  );
}
