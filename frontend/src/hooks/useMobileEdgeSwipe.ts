import { useEffect, useState } from 'react';
import { hapticTap } from '../lib/haptics';

interface UseMobileEdgeSwipeArgs {
  enabled: boolean;
  onBack: () => void;
  onForward: () => void;
}

export interface SwipeNavState {
  offsetX: number;
  dragging: boolean;
}

function isScrollableOrInteractive(target: EventTarget | null): boolean {
  let el = target instanceof HTMLElement ? target : null;
  while (el && el !== document.body) {
    const tag = el.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
    const style = window.getComputedStyle(el);
    if (
      (style.overflowX === 'auto' || style.overflowX === 'scroll') &&
      el.scrollWidth > el.clientWidth + 2
    ) {
      return true;
    }
    el = el.parentElement;
  }
  return false;
}

const TRIGGER_DX = 64;

export function useMobileEdgeSwipe({ enabled, onBack, onForward }: UseMobileEdgeSwipeArgs): SwipeNavState {
  const [state, setState] = useState<SwipeNavState>({ offsetX: 0, dragging: false });

  useEffect(() => {
    if (!enabled) {
      setState({ offsetX: 0, dragging: false });
      return;
    }

    let tracking = false;
    let axis: 'x' | 'y' | null = null;
    let startX = 0;
    let startY = 0;
    let lastDx = 0;
    let startTime = 0;
    let crossed = false;

    const onStart = (e: TouchEvent) => {
      if (window.innerWidth >= 768 || e.touches.length !== 1) return;
      if (isScrollableOrInteractive(e.target)) return;
      const t = e.touches[0];
      tracking = true;
      axis = null;
      startX = t.clientX;
      startY = t.clientY;
      lastDx = 0;
      startTime = Date.now();
      crossed = false;
    };

    const onMove = (e: TouchEvent) => {
      if (!tracking || e.touches.length !== 1) return;
      const t = e.touches[0];
      const dx = t.clientX - startX;
      const dy = t.clientY - startY;

      if (!axis) {
        if (Math.abs(dx) < 10 && Math.abs(dy) < 10) return;
        if (Math.abs(dy) >= Math.abs(dx) * 0.85) {
          axis = 'y';
          tracking = false;
          return;
        }
        axis = 'x';
      }

      if (e.cancelable) e.preventDefault();
      lastDx = dx;

      const absDx = Math.abs(dx);
      if (absDx >= TRIGGER_DX && !crossed) {
        crossed = true;
        hapticTap();
      } else if (absDx < TRIGGER_DX && crossed) {
        crossed = false;
      }

      const resisted = Math.sign(dx) * Math.min(96, absDx * 0.45);
      setState({ offsetX: resisted, dragging: true });
    };

    const onEnd = () => {
      if (tracking && axis === 'x') {
        const dt = Math.max(1, Date.now() - startTime);
        const absDx = Math.abs(lastDx);
        const fastFlick = absDx >= 36 && absDx / dt >= 0.35;
        if (absDx >= TRIGGER_DX || fastFlick) {
          if (lastDx > 0) onBack();
          else onForward();
        }
      }
      tracking = false;
      axis = null;
      lastDx = 0;
      crossed = false;
      setState({ offsetX: 0, dragging: false });
    };

    const onCancel = () => {
      tracking = false;
      axis = null;
      lastDx = 0;
      crossed = false;
      setState({ offsetX: 0, dragging: false });
    };

    window.addEventListener('touchstart', onStart, { passive: true });
    window.addEventListener('touchmove', onMove, { passive: false });
    window.addEventListener('touchend', onEnd, { passive: true });
    window.addEventListener('touchcancel', onCancel, { passive: true });
    return () => {
      window.removeEventListener('touchstart', onStart);
      window.removeEventListener('touchmove', onMove);
      window.removeEventListener('touchend', onEnd);
      window.removeEventListener('touchcancel', onCancel);
    };
  }, [enabled, onBack, onForward]);

  return state;
}
