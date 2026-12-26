import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { LiquiGlass } from '@liqui-design/glass';
import { BarChart3, Clock, Folder, Images, Plus, Star } from 'lucide-react';
import { hapticMedium, hapticTap } from '../../lib/haptics';
import { createSpring, createSpringLoop, lerp, snapSpring } from '../../lib/spring';
import type { Section } from '../../lib/types';

interface FloatingDockProps {
  section: Section;
  activeTagId: number | null;
  isMember?: boolean;
  canWrite?: boolean;
  onSelectSection: (s: Section) => void;
  onUploadClick: () => void;
}

interface DockItem {
  key: string;
  section?: Section;
  isUpload?: boolean;
  label: string;
  Icon: typeof Folder;
}

const TRACK_PAD = 5;
const BAR_H = 60;
const PRESS_SCALE = 1.18;
const STRETCH_SPEED = 1100;
const STRETCH_MAX = 0.2;
const REST_FILL = 0.85;
const PRESS_FILL = 0.24;

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function rubberBand(val: number, min: number, max: number): number {
  if (val < min) return min - Math.min(10, (min - val) * 0.24);
  if (val > max) return max + Math.min(10, (val - max) * 0.24);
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
  const items: DockItem[] = useMemo(
    () => [
      { key: 'drive', section: 'drive', label: 'Drive', Icon: Folder },
      { key: 'photos', section: 'photos', label: 'Photos', Icon: Images },
      { key: 'upload', isUpload: true, label: 'Add', Icon: Plus },
      { key: 'starred', section: 'starred', label: 'Starred', Icon: Star },
      isMember
        ? { key: 'recent', section: 'recent', label: 'Recent', Icon: Clock }
        : { key: 'dashboard', section: 'dashboard', label: 'Analytics', Icon: BarChart3 },
    ],
    [isMember]
  );

  const activeIdx = useMemo(() => {
    if (activeTagId) return -1;
    return items.findIndex((it) => it.section === section);
  }, [activeTagId, section, items]);

  const navRef = useRef<HTMLDivElement>(null);
  const pillElRef = useRef<HTMLSpanElement>(null);
  const [trackW, setTrackW] = useState(0);
  const [scrubbing, setScrubbing] = useState(false);
  const [hoverIdx, setHoverIdx] = useState(-1);
  const [bounceIdx, setBounceIdx] = useState(-1);

  const holdTimerRef = useRef<number | undefined>(undefined);
  const bounceTimerRef = useRef<number | undefined>(undefined);
  const suppressClickUntilRef = useRef(0);

  const engine = useRef({
    x: createSpring(520, 40, 0, 0.05),
    press: createSpring(900, 46, 0, 0.002),
    visible: createSpring(900, 46, 0, 0.002),
    stretch: createSpring(520, 44, 0, 0.001),
    placed: false,
  }).current;

  const paint = useCallback(() => {
    const el = pillElRef.current;
    if (!el) return;
    const { x, press, visible, stretch } = engine;
    stretch.target = Math.min(Math.abs(x.velocity) / STRETCH_SPEED, STRETCH_MAX);

    const s = Math.max(0, stretch.value);
    const p = clamp(press.value, 0, 1.15);
    const swell = lerp(1, PRESS_SCALE, p);
    const sx = (1 + s) * swell;
    const sy = (1 - s * 0.45) * swell;

    el.style.transform = `translate3d(${x.value}px, 0, 0) scale(${sx}, ${sy})`;
    el.style.opacity = `${clamp(visible.value, 0, 1)}`;

    const fill = clamp(lerp(REST_FILL, PRESS_FILL, p), 0, 1);
    el.style.backgroundColor = `color-mix(in srgb, var(--lq-highlight) ${Math.round(fill * 100)}%, transparent)`;

    const rimAlpha = clamp(lerp(0.18, 0.56, p), 0, 0.7);
    const liftAlpha = clamp(lerp(0.08, 0.34, p), 0, 0.5);
    el.style.borderColor = `color-mix(in srgb, var(--lq-rim-hi) ${Math.round(rimAlpha * 100)}%, transparent)`;
    el.style.boxShadow =
      p > 0.08
        ? `inset 0 1.5px 1px color-mix(in srgb, var(--lq-rim-hi) ${Math.round(clamp(p, 0, 1) * 75)}%, transparent), 0 10px 24px -4px rgba(0, 0, 0, ${liftAlpha.toFixed(2)})`
        : `inset 0 1px 0 color-mix(in srgb, var(--lq-rim-hi) 38%, transparent)`;
  }, [engine]);

  const paintRef = useRef(paint);
  paintRef.current = paint;

  const loopRef = useRef<ReturnType<typeof createSpringLoop> | null>(null);
  if (!loopRef.current) {
    loopRef.current = createSpringLoop(
      [engine.x, engine.press, engine.visible, engine.stretch],
      () => paintRef.current()
    );
  }
  const loop = loopRef.current;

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
    const el = navRef.current;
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
      loop.stop();
    };
  }, [loop]);

  const innerW = Math.max(0, trackW - TRACK_PAD * 2);
  const slotW = innerW / items.length;

  useEffect(() => {
    if (slotW <= 0 || scrubbing) return;
    if (activeIdx < 0) {
      engine.visible.target = 0;
      loop.kick();
      return;
    }
    const targetX = activeIdx * slotW;
    if (!engine.placed) {
      engine.placed = true;
      snapSpring(engine.x, targetX);
      snapSpring(engine.visible, 1);
      paint();
      return;
    }
    engine.x.target = targetX;
    engine.visible.target = 1;
    loop.kick();
  }, [activeIdx, slotW, scrubbing, engine, loop, paint]);

  const triggerBounce = (idx: number) => {
    setBounceIdx(idx);
    window.clearTimeout(bounceTimerRef.current);
    bounceTimerRef.current = window.setTimeout(() => setBounceIdx(-1), 260);
  };

  const commitSlot = (idx: number) => {
    const target = items[idx];
    if (!target) return;
    if (target.isUpload) {
      if (!canWrite) return;
      triggerBounce(idx);
      onUploadClick();
      return;
    }
    if (target.section) {
      triggerBounce(idx);
      if (target.section !== section || activeTagId) {
        onSelectSection(target.section);
      }
    }
  };

  const enterScrub = (clientX: number) => {
    const st = pointerState.current;
    if (!st || st.scrubbing) return;
    st.scrubbing = true;
    try {
      navRef.current?.setPointerCapture(st.id);
    } catch {}
    hapticMedium();
    const relX = clientX - st.rectLeft - TRACK_PAD;
    const idx = clamp(Math.floor(relX / st.slotW), 0, items.length - 1);
    st.hoverIdx = idx;
    const maxOffset = st.innerW - st.slotW;
    engine.x.target = rubberBand(relX - st.slotW / 2, 0, maxOffset);
    engine.press.target = 1;
    engine.visible.target = 1;
    engine.placed = true;
    loop.kick();
    setScrubbing(true);
    setHoverIdx(idx);
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    const el = navRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const w = Math.max(1, rect.width - TRACK_PAD * 2);
    const sw = w / items.length;
    const relX = e.clientX - rect.left - TRACK_PAD;
    const downIdx = clamp(Math.floor(relX / sw), 0, items.length - 1);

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
    }, 180);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const st = pointerState.current;
    if (!st || st.id !== e.pointerId) return;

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
    const idx = clamp(Math.floor(relX / st.slotW), 0, items.length - 1);

    if (idx !== st.hoverIdx) {
      st.hoverIdx = idx;
      setHoverIdx(idx);
      hapticTap();
    }

    engine.x.target = nextX;
    loop.kick();
  };

  const finishPointer = (e: React.PointerEvent<HTMLDivElement>, cancelled: boolean) => {
    const st = pointerState.current;
    if (!st || st.id !== e.pointerId) return;
    window.clearTimeout(holdTimerRef.current);
    pointerState.current = null;

    try {
      navRef.current?.releasePointerCapture(e.pointerId);
    } catch {}

    const wasScrub = st.scrubbing;
    const chosenIdx = wasScrub ? st.hoverIdx : st.downIdx;

    setScrubbing(false);
    setHoverIdx(-1);
    engine.press.target = 0;

    if (cancelled) {
      if (activeIdx >= 0 && slotW > 0) {
        engine.x.target = activeIdx * slotW;
      } else {
        engine.visible.target = 0;
      }
      loop.kick();
      return;
    }

    if (wasScrub) {
      suppressClickUntilRef.current = performance.now() + 320;
    }

    const target = items[chosenIdx];
    if (!wasScrub && target?.isUpload) {
      if (activeIdx >= 0 && slotW > 0) {
        engine.x.target = activeIdx * slotW;
        engine.visible.target = 1;
      } else {
        engine.visible.target = 0;
      }
      loop.kick();
      return;
    }

    if (!wasScrub) hapticTap();
    if (target && !target.isUpload && slotW > 0) {
      engine.x.target = chosenIdx * slotW;
      engine.visible.target = 1;
    } else if (activeIdx >= 0 && slotW > 0) {
      engine.x.target = activeIdx * slotW;
      engine.visible.target = 1;
    } else {
      engine.visible.target = 0;
    }
    loop.kick();
    commitSlot(chosenIdx);
  };

  const highlightedIdx = scrubbing ? hoverIdx : activeIdx;

  return (
    <div className="md:hidden fixed inset-x-0 z-20 ios-floating-bottom px-5 pointer-events-none">
      <div
        className="pointer-events-auto max-w-[366px] mx-auto"
        style={{
          transform: scrubbing ? 'scale(1.02)' : 'scale(1)',
          transition: 'transform 260ms cubic-bezier(0.22, 1.2, 0.36, 1)',
        }}
      >
        <LiquiGlass
          ref={navRef}
          role="navigation"
          aria-label="Mobile Navigation"
          radius={BAR_H / 2}
          corner="round"
          blur={0.2}
          frost={0.16}
          refraction={64}
          bezel={17}
          elevated
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={(e) => finishPointer(e, false)}
          onPointerCancel={(e) => finishPointer(e, true)}
          style={{ touchAction: 'none' }}
          className="h-[60px] select-none"
          contentClassName="relative grid grid-cols-5 items-center h-full p-[5px]"
        >
          {slotW > 0 && (
            <span
              ref={pillElRef}
              aria-hidden="true"
              style={{
                width: `${slotW}px`,
                borderWidth: '1px',
                borderStyle: 'solid',
                backdropFilter: scrubbing ? 'saturate(190%) blur(2px)' : undefined,
                WebkitBackdropFilter: scrubbing ? 'saturate(190%) blur(2px)' : undefined,
              }}
              className="absolute top-[5px] bottom-[5px] left-[5px] rounded-full pointer-events-none will-change-transform"
            />
          )}

          {items.map((item, idx) => {
            const Icon = item.Icon;
            const active = highlightedIdx === idx;
            const isBouncing = bounceIdx === idx;
            const disabled = Boolean(item.isUpload && !canWrite);
            return (
              <button
                key={item.key}
                type="button"
                aria-label={item.isUpload ? 'Upload files' : item.label}
                aria-current={!item.isUpload && activeIdx === idx ? 'page' : undefined}
                disabled={disabled}
                onClick={() => {
                  if (!item.isUpload) return;
                  if (performance.now() < suppressClickUntilRef.current) return;
                  commitSlot(idx);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    hapticTap();
                    commitSlot(idx);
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
                  transition: 'transform 220ms cubic-bezier(0.22, 1.25, 0.36, 1), color 160ms ease',
                }}
                className="relative z-10 flex flex-col items-center justify-center gap-0.5 h-[50px] rounded-full disabled:opacity-35 cursor-pointer"
              >
                <Icon size={item.isUpload ? 21 : 19.5} strokeWidth={active || item.isUpload ? 2.1 : 1.85} />
                <span
                  className="text-[10.5px] leading-none tracking-[-0.01em]"
                  style={{ fontWeight: active ? 600 : 500 }}
                >
                  {item.label}
                </span>
              </button>
            );
          })}
        </LiquiGlass>
      </div>
    </div>
  );
}
