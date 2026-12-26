import { useEffect, useRef, useState } from 'react';
import { hapticMedium } from '../lib/haptics';

interface UsePullToRefreshArgs {
  enabled: boolean;
  containerRef: React.RefObject<HTMLElement | null>;
  onRefresh: () => Promise<void>;
}

const THRESHOLD = 58;

export function usePullToRefresh({ enabled, containerRef, onRefresh }: UsePullToRefreshArgs) {
  const [pullPx, setPullPx] = useState(0);
  const [pulling, setPulling] = useState(false);
  const [refreshing, setRefreshing] = useState(false);

  const startY = useRef<number | null>(null);
  const startX = useRef<number | null>(null);
  const pullingRef = useRef(false);
  const pullRef = useRef(0);
  const snappedRef = useRef(false);
  const refreshingRef = useRef(false);
  const rafRef = useRef(0);
  const onRefreshRef = useRef(onRefresh);
  onRefreshRef.current = onRefresh;

  useEffect(() => {
    const el = containerRef.current;
    if (!enabled || !el) return;

    const getScrollTop = () => Math.max(window.scrollY || 0, el.scrollTop || 0);

    const schedulePullUpdate = (val: number) => {
      pullRef.current = val;
      if (rafRef.current) return;
      rafRef.current = requestAnimationFrame(() => {
        rafRef.current = 0;
        setPullPx(pullRef.current);
      });
    };

    const onStart = (e: TouchEvent) => {
      if (window.innerWidth >= 768 || refreshingRef.current || e.touches.length !== 1) return;
      if (document.body.style.overflow === 'hidden') return;
      if (getScrollTop() > 2) return;
      startY.current = e.touches[0].clientY;
      startX.current = e.touches[0].clientX;
      pullingRef.current = false;
      snappedRef.current = false;
    };

    const onMove = (e: TouchEvent) => {
      if (startY.current === null || startX.current === null || e.touches.length !== 1) return;
      if (getScrollTop() > 2 && !pullingRef.current) {
        startY.current = null;
        return;
      }
      const dy = e.touches[0].clientY - startY.current;
      const dx = Math.abs(e.touches[0].clientX - startX.current);

      if (!pullingRef.current) {
        if (dy < 10) return;
        if (dx > dy) {
          startY.current = null;
          return;
        }
        pullingRef.current = true;
        setPulling(true);
      }

      if (dy <= 0) {
        schedulePullUpdate(0);
        return;
      }

      if (e.cancelable) e.preventDefault();

      const damped = Math.min(78, Math.round(dy * 0.44));
      if (damped >= THRESHOLD && !snappedRef.current) {
        snappedRef.current = true;
        hapticMedium();
      } else if (damped < THRESHOLD - 6) {
        snappedRef.current = false;
      }
      schedulePullUpdate(damped);
    };

    const onEnd = () => {
      startY.current = null;
      startX.current = null;
      if (rafRef.current) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = 0;
      }
      if (!pullingRef.current) return;
      pullingRef.current = false;
      setPulling(false);

      if (pullRef.current >= THRESHOLD && !refreshingRef.current) {
        refreshingRef.current = true;
        setRefreshing(true);
        pullRef.current = 40;
        setPullPx(40);
        void Promise.resolve(onRefreshRef.current()).finally(() => {
          refreshingRef.current = false;
          setRefreshing(false);
          pullRef.current = 0;
          setPullPx(0);
        });
      } else {
        pullRef.current = 0;
        setPullPx(0);
      }
    };

    el.addEventListener('touchstart', onStart, { passive: true });
    el.addEventListener('touchmove', onMove, { passive: false });
    el.addEventListener('touchend', onEnd, { passive: true });
    el.addEventListener('touchcancel', onEnd, { passive: true });
    return () => {
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
      el.removeEventListener('touchstart', onStart);
      el.removeEventListener('touchmove', onMove);
      el.removeEventListener('touchend', onEnd);
      el.removeEventListener('touchcancel', onEnd);
    };
  }, [enabled, containerRef]);

  return {
    pullPx,
    pulling,
    refreshing,
    readyToRelease: pullPx >= THRESHOLD,
  };
}
