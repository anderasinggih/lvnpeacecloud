import { BarChart3, Clock, Folder, Plus, Star } from 'lucide-react';
import type { Section } from '../../lib/types';

interface FloatingDockProps {
  section: Section;
  activeTagId: number | null;
  onSelectSection: (s: Section) => void;
  onUploadClick: () => void;
}

export function FloatingDock({ section, activeTagId, onSelectSection, onUploadClick }: FloatingDockProps) {
  const tabStyle = (active: boolean) =>
    active
      ? { background: 'var(--primary-soft)', color: 'var(--primary)', fontWeight: 600 }
      : { color: 'var(--ink-2)' };

  return (
    <div className="md:hidden fixed inset-x-0 z-20 ios-floating-bottom px-3 pointer-events-none">
      <nav
        aria-label="Mobile Navigation"
        className="ios-glass pointer-events-auto max-w-[376px] mx-auto grid grid-cols-5 items-center h-[58px] px-1.5 rounded-full"
      >
        <button
          type="button"
          onClick={() => onSelectSection('drive')}
          style={tabStyle(!activeTagId && section === 'drive')}
          className="flex flex-col items-center justify-center gap-0.5 h-[44px] rounded-full active:scale-95 transition-all cursor-pointer"
        >
          <Folder size={18} />
          <span className="text-[10.5px] leading-none">Drive</span>
        </button>

        <button
          type="button"
          onClick={() => onSelectSection('recent')}
          style={tabStyle(!activeTagId && section === 'recent')}
          className="flex flex-col items-center justify-center gap-0.5 h-[44px] rounded-full active:scale-95 transition-all cursor-pointer"
        >
          <Clock size={18} />
          <span className="text-[10.5px] leading-none">Recent</span>
        </button>

        <div className="flex items-center justify-center">
          <button
            type="button"
            aria-label="Upload files"
            onClick={onUploadClick}
            style={{
              background: 'var(--primary)',
              color: 'var(--primary-ink)',
              boxShadow: '0 4px 12px -2px rgba(10, 132, 255, 0.45)',
            }}
            className="w-[42px] h-[42px] rounded-full flex items-center justify-center active:scale-90 transition-transform cursor-pointer"
          >
            <Plus size={20} strokeWidth={2.4} />
          </button>
        </div>

        <button
          type="button"
          onClick={() => onSelectSection('starred')}
          style={tabStyle(!activeTagId && section === 'starred')}
          className="flex flex-col items-center justify-center gap-0.5 h-[44px] rounded-full active:scale-95 transition-all cursor-pointer"
        >
          <Star size={18} />
          <span className="text-[10.5px] leading-none">Starred</span>
        </button>

        <button
          type="button"
          onClick={() => onSelectSection('dashboard')}
          style={tabStyle(!activeTagId && section === 'dashboard')}
          className="flex flex-col items-center justify-center gap-0.5 h-[44px] rounded-full active:scale-95 transition-all cursor-pointer"
        >
          <BarChart3 size={18} />
          <span className="text-[10.5px] leading-none">Analytics</span>
        </button>
      </nav>
    </div>
  );
}
