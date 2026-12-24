import { useEffect } from 'react';

interface UseMobileEdgeSwipeArgs {
  enabled: boolean;
  onBack: () => void;
  onForward: () => void;
}

const EDGE_PX = 26;
const TRIGGER_DX = 56;

/**
 * Intercepts iOS Safari / PWA left & right screen-edge swipes so iOS doesn't slide
 * a full-page WebView snapshot (keeping FloatingDock & FloatingHeader 100% stationary),
 * while still supporting smooth swipe-back and swipe-forward navigation.
 */
export function useMobileEdgeSwipe({ enabled, onBack, onForward }: UseMobileEdgeSwipeArgs) {
  useEffect(() => {
    if (!enabled) return;

    let edge: 'left' | 'right' | null = null;
    let startX = 0;
    let startY = 0;
    let lockedHorizontal = false;
    let triggered = false;

    const onStart = (e: TouchEvent) => {
      if (window.innerWidth >= 768 || e.touches.length !== 1) return;
      const t = e.touches[0];
      if (t.clientX <= EDGE_PX) {
        edge = 'left';
      } else if (t.clientX >= window.innerWidth - EDGE_PX) {
        edge = 'right';
      } else {
        edge = null;
        return;
      }
      startX = t.clientX;
      startY = t.clientY;
      lockedHorizontal = false;
      triggered = false;
    };

    const onMove = (e: TouchEvent) => {
      if (!edge || e.touches.length !== 1) return;
      const t = e.touches[0];
      const dx = t.clientX - startX;
      const dy = Math.abs(t.clientY - startY);

      if (!lockedHorizontal) {
        if (Math.abs(dx) < 8 && dy < 8) return;
        if (dy > Math.abs(dx)) {
          edge = null;
          return;
        }
        lockedHorizontal = true;
      }

      // Block iOS WebView snapshot transition so bottom dock stays rock-solid
      if (e.cancelable) e.preventDefault();

      if (!triggered) {
        if (edge === 'left' && dx >= TRIGGER_DX) {
          triggered = true;
          onBack();
        } else if (edge === 'right' && dx <= -TRIGGER_DX) {
          triggered = true;
          onForward();
        }
      }
    };

    const onEnd = () => {
      edge = null;
      lockedHorizontal = false;
      triggered = false;
    };

    window.addEventListener('touchstart', onStart, { passive: true });
    window.addEventListener('touchmove', onMove, { passive: false });
    window.addEventListener('touchend', onEnd, { passive: true });
    window.addEventListener('touchcancel', onEnd, { passive: true });
    return () => {
      window.removeEventListener('touchstart', onStart);
      window.removeEventListener('touchmove', onMove);
      window.removeEventListener('touchend', onEnd);
      window.removeEventListener('touchcancel', onEnd);
    };
  }, [enabled, onBack, onForward]);
}
