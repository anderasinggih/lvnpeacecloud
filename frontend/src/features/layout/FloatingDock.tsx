import { useEffect, useMemo, useRef, useState } from 'react';
import { BarChart3, Clock, Folder, Images, Plus, Star } from 'lucide-react';
import { hapticMedium, hapticTap } from '../../lib/haptics';
import type { Section } from '../../lib/types';

interface FloatingDockProps {
  section: Section;
  activeTagId: number | null;
  isMember?: boolean;
  canWrite?: boolean;
  onSelectSection: (s: Section) => void;
  onUploadClick: () => void;
}

interface DockTab {
  id: Section;
  label: string;
  Icon: typeof Folder;
}

const TRACK_PAD = 5;

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function rubberBand(val: number, min: number, max: number): number {
  if (val < min) return min - Math.min(10, (min - val) * 0.25);
  if (val > max) return max + Math.min(10, (val - max) * 0.25);
  return val;
}

export function FloatingDock({
  section,
  activeTagId,
  isMember = false,
  canWrite = true,
  onSelectSection,
  onUploadClick,
}: FloatingDockProps) {
  const tabs: DockTab[] = useMemo(
    () => [
      { id: 'drive', label: 'Drive', Icon: Folder },
      { id: 'photos', label: 'Photos', Icon: Images },
      { id: 'starred', label: 'Starred', Icon: Star },
      isMember
        ? { id: 'recent', label: 'Recent', Icon: Clock }
        : { id: 'dashboard', label: 'Analytics', Icon: BarChart3 },
    ],
    [isMember]
  );

  const activeIdx = useMemo(() => {
    if (activeTagId) return -1;
    return tabs.findIndex((t) => t.id === section);
  }, [activeTagId, section, tabs]);

  const pillRef = useRef<HTMLElement>(null);
  const [trackW, setTrackW] = useState(0);
  const [scrubbing, setScrubbing] = useState(false);
  const [lensX, setLensX] = useState<number | null>(null);
  const [stretch, setStretch] = useState(0);
  const [hoverIdx, setHoverIdx] = useState<number>(-1);
  const [bounceIdx, setBounceIdx] = useState<number>(-1);

  const holdTimerRef = useRef<number | undefined>(undefined);
  const bounceTimerRef = useRef<number | undefined>(undefined);
  const pointerState = useRef<{
    id: number;
    startX: number;
    lastX: number;
    rectLeft: number;
    slotW: number;
    innerW: number;
    scrubbing: boolean;
    hoverIdx: number;
    downIdx: number;
  } | null>(null);

  useEffect(() => {
    const el = pillRef.current;
    if (!el) return;
    const measure = () => setTrackW(el.clientWidth);
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    return () => {
      window.clearTimeout(holdTimerRef.current);
      window.clearTimeout(bounceTimerRef.current);
    };
  }, []);

  const innerW = Math.max(0, trackW - TRACK_PAD * 2);
  const slotW = innerW / tabs.length;

  const triggerBounce = (idx: number) => {
    setBounceIdx(idx);
    window.clearTimeout(bounceTimerRef.current);
    bounceTimerRef.current = window.setTimeout(() => setBounceIdx(-1), 280);
  };

  const commitTab = (idx: number) => {
    const target = tabs[idx];
    if (!target) return;
    triggerBounce(idx);
    if (target.id !== section || activeTagId) {
      onSelectSection(target.id);
    }
  };

  const enterScrub = (clientX: number) => {
    const st = pointerState.current;
    if (!st || st.scrubbing) return;
    st.scrubbing = true;
    hapticMedium();
    const relX = clientX - st.rectLeft - TRACK_PAD;
    const idx = clamp(Math.floor(relX / st.slotW), 0, tabs.length - 1);
    st.hoverIdx = idx;
    const maxOffset = st.innerW - st.slotW;
    const targetX = rubberBand(relX - st.slotW / 2, 0, maxOffset);
    setScrubbing(true);
    setHoverIdx(idx);
    setLensX(targetX);
    setStretch(0);
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLElement>) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    const el = pillRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const w = Math.max(1, rect.width - TRACK_PAD * 2);
    const sw = w / tabs.length;
    const relX = e.clientX - rect.left - TRACK_PAD;
    const downIdx = clamp(Math.floor(relX / sw), 0, tabs.length - 1);

    try {
      el.setPointerCapture(e.pointerId);
    } catch {}

    pointerState.current = {
      id: e.pointerId,
      startX: e.clientX,
      lastX: e.clientX,
      rectLeft: rect.left,
      slotW: sw,
      innerW: w,
      scrubbing: false,
      hoverIdx: downIdx,
      downIdx,
    };

    window.clearTimeout(holdTimerRef.current);
    holdTimerRef.current = window.setTimeout(() => {
      const cur = pointerState.current;
      if (cur) enterScrub(cur.lastX);
    }, 115);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLElement>) => {
    const st = pointerState.current;
    if (!st || st.id !== e.pointerId) return;

    const dx = e.clientX - st.lastX;
    st.lastX = e.clientX;

    if (!st.scrubbing) {
      if (Math.abs(e.clientX - st.startX) >= 7) {
        window.clearTimeout(holdTimerRef.current);
        enterScrub(e.clientX);
      } else {
        return;
      }
    }

    const relX = e.clientX - st.rectLeft - TRACK_PAD;
    const maxOffset = st.innerW - st.slotW;
    const nextX = rubberBand(relX - st.slotW / 2, 0, maxOffset);
    const idx = clamp(Math.floor(relX / st.slotW), 0, tabs.length - 1);

    if (idx !== st.hoverIdx) {
      st.hoverIdx = idx;
      setHoverIdx(idx);
      hapticTap();
    }

    setLensX(nextX);
    setStretch(clamp(Math.abs(dx) * 0.006, 0, 0.14));
  };

  const finishPointer = (e: React.PointerEvent<HTMLElement>, cancelled: boolean) => {
    const st = pointerState.current;
    if (!st || st.id !== e.pointerId) return;
    window.clearTimeout(holdTimerRef.current);
    pointerState.current = null;

    try {
      pillRef.current?.releasePointerCapture(e.pointerId);
    } catch {}

    const wasScrub = st.scrubbing;
    const chosenIdx = wasScrub ? st.hoverIdx : st.downIdx;

    setScrubbing(false);
    setLensX(null);
    setStretch(0);
    setHoverIdx(-1);

    if (cancelled) return;
    if (!wasScrub) hapticTap();
    commitTab(chosenIdx);
  };

  const highlightedIdx = scrubbing ? hoverIdx : activeIdx;
  const showIndicator = scrubbing || (activeIdx >= 0 && slotW > 0);
  const restX = activeIdx >= 0 ? activeIdx * slotW : 0;
  const indicatorX = scrubbing && lensX !== null ? lensX : restX;

  const scaleX = scrubbing ? 1.1 + stretch : 1;
  const scaleY = scrubbing ? 1.18 - stretch * 0.35 : 1;

  return (
    <div className="md:hidden fixed inset-x-0 z-20 ios-floating-bottom px-5 pointer-events-none">
      <div className="pointer-events-auto max-w-[356px] mx-auto flex items-center gap-2.5">
        <nav
          ref={pillRef}
          aria-label="Mobile Navigation"
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={(e) => finishPointer(e, false)}
          onPointerCancel={(e) => finishPointer(e, true)}
          style={{
            transform: scrubbing ? 'scale(1.022)' : 'scale(1)',
            transition: 'transform 280ms cubic-bezier(0.22, 1.2, 0.36, 1)',
            touchAction: 'none',
          }}
          className="ios-dock-glass relative flex-1 grid grid-cols-4 items-center h-[60px] p-[5px] rounded-full select-none"
        >
          {slotW > 0 && (
            <div
              aria-hidden="true"
              style={{
                width: `${slotW}px`,
                transform: `translate3d(${indicatorX}px, 0, 0)`,
                opacity: showIndicator ? 1 : 0,
                transition: scrubbing
                  ? 'transform 32ms linear, opacity 160ms ease'
                  : 'transform 420ms cubic-bezier(0.22, 1.16, 0.36, 1), opacity 180ms ease',
              }}
              className="absolute top-[5px] bottom-[5px] left-[5px] pointer-events-none will-change-transform"
            >
              <div
                data-scrubbing={scrubbing ? 'true' : 'false'}
                style={{
                  transform: `scale(${scaleX}, ${scaleY})`,
                  transition:
                    'transform 240ms cubic-bezier(0.22, 1.28, 0.36, 1), background 180ms ease, box-shadow 220ms ease, border-color 180ms ease',
                }}
                className="ios-liquid-pill w-full h-full rounded-full will-change-transform"
              />
            </div>
          )}

          {tabs.map((tab, idx) => {
            const Icon = tab.Icon;
            const active = highlightedIdx === idx;
            const isBouncing = bounceIdx === idx;
            return (
              <button
                key={tab.id}
                type="button"
                aria-current={activeIdx === idx ? 'page' : undefined}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    hapticTap();
                    commitTab(idx);
                  }
                }}
                style={{
                  color: active ? 'var(--primary)' : 'var(--ink-2)',
                  transform:
                    scrubbing && active
                      ? 'scale(1.1) translate3d(0, -1px, 0)'
                      : isBouncing
                        ? 'scale(1.06)'
                        : 'scale(1)',
                  transition: 'transform 240ms cubic-bezier(0.22, 1.25, 0.36, 1), color 180ms ease',
                }}
                className="relative z-10 flex flex-col items-center justify-center gap-0.5 h-[50px] rounded-full cursor-pointer"
              >
                <Icon size={19.5} strokeWidth={active ? 2.2 : 1.85} />
                <span
                  className="text-[10.5px] leading-none tracking-[-0.01em]"
                  style={{ fontWeight: active ? 600 : 500 }}
                >
                  {tab.label}
                </span>
              </button>
            );
          })}
        </nav>

        <button
          type="button"
          aria-label="Upload files"
          disabled={!canWrite}
          onClick={() => {
            hapticTap();
            onUploadClick();
          }}
          style={{ color: 'var(--ink)' }}
          className="ios-dock-glass w-[60px] h-[60px] shrink-0 rounded-full flex items-center justify-center active:scale-92 disabled:opacity-35 transition-transform duration-200 cursor-pointer"
        >
          <Plus size={22} strokeWidth={1.9} />
        </button>
      </div>
    </div>
  );
}
