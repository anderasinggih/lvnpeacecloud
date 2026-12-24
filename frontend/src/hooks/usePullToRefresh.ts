import { useEffect, useRef, useState } from 'react';
import { hapticMedium } from '../lib/haptics';

interface UsePullToRefreshArgs {
  enabled: boolean;
  containerRef: React.RefObject<HTMLElement | null>;
  onRefresh: () => Promise<void>;
}

const THRESHOLD = 62;

/**
 * Native iOS PWA pull-to-refresh gesture for scrollable <main> container.
 */
export function usePullToRefresh({ enabled, containerRef, onRefresh }: UsePullToRefreshArgs) {
  const [pullPx, setPullPx] = useState(0);
  const [refreshing, setRefreshing] = useState(false);

  const startY = useRef<number | null>(null);
  const startX = useRef<number | null>(null);
  const pulling = useRef(false);
  const pullRef = useRef(0);
  const snappedRef = useRef(false);
  const refreshingRef = useRef(false);
  const onRefreshRef = useRef(onRefresh);
  onRefreshRef.current = onRefresh;

  useEffect(() => {
    const el = containerRef.current;
    if (!enabled || !el) return;

    const getScrollTop = () => Math.max(window.scrollY || 0, el.scrollTop || 0);

    const onStart = (e: TouchEvent) => {
      if (window.innerWidth >= 768 || refreshingRef.current || e.touches.length !== 1) return;
      if (getScrollTop() > 2) return;
      startY.current = e.touches[0].clientY;
      startX.current = e.touches[0].clientX;
      pulling.current = false;
      snappedRef.current = false;
    };

    const onMove = (e: TouchEvent) => {
      if (startY.current === null || startX.current === null || e.touches.length !== 1) return;
      if (getScrollTop() > 2) {
        startY.current = null;
        return;
      }
      const dy = e.touches[0].clientY - startY.current;
      const dx = Math.abs(e.touches[0].clientX - startX.current);

      if (!pulling.current) {
        if (dy < 8) return;
        if (dx > dy) {
          startY.current = null;
          return;
        }
        pulling.current = true;
      }

      if (dy <= 0) {
        pullRef.current = 0;
        setPullPx(0);
        return;
      }

      // Rubber-band damping (Apple scroll physics feel + Taptic snap on threshold)
      const damped = Math.min(82, Math.round(dy * 0.48));
      if (damped >= THRESHOLD && !snappedRef.current) {
        snappedRef.current = true;
        hapticMedium();
      } else if (damped < THRESHOLD - 6) {
        snappedRef.current = false;
      }
      pullRef.current = damped;
      setPullPx(damped);
    };

    const onEnd = () => {
      startY.current = null;
      startX.current = null;
      if (!pulling.current) return;
      pulling.current = false;

      if (pullRef.current >= THRESHOLD && !refreshingRef.current) {
        refreshingRef.current = true;
        setRefreshing(true);
        setPullPx(44);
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
    el.addEventListener('touchmove', onMove, { passive: true });
    el.addEventListener('touchend', onEnd, { passive: true });
    el.addEventListener('touchcancel', onEnd, { passive: true });
    return () => {
      el.removeEventListener('touchstart', onStart);
      el.removeEventListener('touchmove', onMove);
      el.removeEventListener('touchend', onEnd);
      el.removeEventListener('touchcancel', onEnd);
    };
  }, [enabled, containerRef]);

  return {
    pullPx,
    refreshing,
    readyToRelease: pullPx >= THRESHOLD,
  };
}
