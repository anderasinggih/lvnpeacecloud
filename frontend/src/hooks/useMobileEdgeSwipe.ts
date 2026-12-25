import { useEffect, useState } from 'react';
import { hapticTap } from '../lib/haptics';

interface UseMobileEdgeSwipeArgs {
  enabled: boolean;
  onBack: () => void;
  onForward: () => void;
}

export interface EdgeSwipeState {
  edge: 'left' | 'right' | null;
  progress: number;
  ready: boolean;
}

const EDGE_PX = 26;
const TRIGGER_DX = 64;

export function useMobileEdgeSwipe({ enabled, onBack, onForward }: UseMobileEdgeSwipeArgs): EdgeSwipeState {
  const [state, setState] = useState<EdgeSwipeState>({ edge: null, progress: 0, ready: false });

  useEffect(() => {
    if (!enabled) {
      setState({ edge: null, progress: 0, ready: false });
      return;
    }

    let edge: 'left' | 'right' | null = null;
    let startX = 0;
    let startY = 0;
    let lockedHorizontal = false;
    let isReady = false;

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
      isReady = false;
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

      if (e.cancelable) e.preventDefault();

      const signed = edge === 'left' ? Math.max(0, dx) : Math.max(0, -dx);
      const progress = Math.min(1, signed / TRIGGER_DX);
      const nextReady = signed >= TRIGGER_DX;
      if (nextReady && !isReady) {
        hapticTap();
      }
      isReady = nextReady;
      setState({ edge, progress, ready: nextReady });
    };

    const onEnd = () => {
      if (edge && lockedHorizontal && isReady) {
        if (edge === 'left') onBack();
        else onForward();
      }
      edge = null;
      lockedHorizontal = false;
      isReady = false;
      setState({ edge: null, progress: 0, ready: false });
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

  return state;
}
