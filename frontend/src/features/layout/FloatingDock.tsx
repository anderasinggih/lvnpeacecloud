import { BarChart3, Clock, Folder, Images, Plus, Star } from 'lucide-react';
import { hapticTap } from '../../lib/haptics';
import type { Section } from '../../lib/types';

interface FloatingDockProps {
  section: Section;
  activeTagId: number | null;
  isMember?: boolean;
  canWrite?: boolean;
  onSelectSection: (s: Section) => void;
  onUploadClick: () => void;
}

export function FloatingDock({
  section,
  activeTagId,
  isMember = false,
  canWrite = true,
  onSelectSection,
  onUploadClick,
}: FloatingDockProps) {
  const tabStyle = (active: boolean) =>
    active
      ? { background: 'var(--primary-soft)', color: 'var(--primary)', fontWeight: 600 }
      : { color: 'var(--ink-2)' };

  return (
    <div className="md:hidden fixed inset-x-0 z-20 ios-floating-bottom px-2.5 pointer-events-none">
      <nav
        aria-label="Mobile Navigation"
        className="ios-glass pointer-events-auto max-w-[420px] mx-auto grid grid-cols-5 items-center h-[66px] px-1.5 rounded-full"
      >
        <button
          type="button"
          onClick={() => {
            hapticTap();
            onSelectSection('drive');
          }}
          style={tabStyle(!activeTagId && section === 'drive')}
          className="flex flex-col items-center justify-center gap-1 h-[50px] rounded-full active:scale-95 transition-all cursor-pointer"
        >
          <Folder size={20} />
          <span className="text-[11px] leading-none">Drive</span>
        </button>

        <button
          type="button"
          onClick={() => {
            hapticTap();
            onSelectSection('photos');
          }}
          style={tabStyle(!activeTagId && section === 'photos')}
          className="flex flex-col items-center justify-center gap-1 h-[50px] rounded-full active:scale-95 transition-all cursor-pointer"
        >
          <Images size={20} />
          <span className="text-[11px] leading-none">Photos</span>
        </button>

        <div className="flex items-center justify-center">
          <button
            type="button"
            aria-label="Upload files"
            disabled={!canWrite}
            onClick={() => {
              hapticTap();
              onUploadClick();
            }}
            style={{
              background: 'var(--primary)',
              color: 'var(--primary-ink)',
              boxShadow: '0 4px 14px -2px rgba(10, 132, 255, 0.45)',
            }}
            className="w-[46px] h-[46px] rounded-full flex items-center justify-center active:scale-90 disabled:opacity-35 transition-transform cursor-pointer"
          >
            <Plus size={22} strokeWidth={2.4} />
          </button>
        </div>

        <button
          type="button"
          onClick={() => {
            hapticTap();
            onSelectSection('starred');
          }}
          style={tabStyle(!activeTagId && section === 'starred')}
          className="flex flex-col items-center justify-center gap-1 h-[50px] rounded-full active:scale-95 transition-all cursor-pointer"
        >
          <Star size={20} />
          <span className="text-[11px] leading-none">Starred</span>
        </button>

        {isMember ? (
          <button
            type="button"
            onClick={() => {
              hapticTap();
              onSelectSection('recent');
            }}
            style={tabStyle(!activeTagId && section === 'recent')}
            className="flex flex-col items-center justify-center gap-1 h-[50px] rounded-full active:scale-95 transition-all cursor-pointer"
          >
            <Clock size={20} />
            <span className="text-[11px] leading-none">Recent</span>
          </button>
        ) : (
          <button
            type="button"
            onClick={() => {
              hapticTap();
              onSelectSection('dashboard');
            }}
            style={tabStyle(!activeTagId && section === 'dashboard')}
            className="flex flex-col items-center justify-center gap-1 h-[50px] rounded-full active:scale-95 transition-all cursor-pointer"
          >
            <BarChart3 size={20} />
            <span className="text-[11px] leading-none">Analytics</span>
          </button>
        )}
      </nav>
    </div>
  );
}
