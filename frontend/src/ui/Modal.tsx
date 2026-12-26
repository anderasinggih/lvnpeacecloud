import type { ReactNode } from 'react';
import { useEffect, useState } from 'react';
import { useBodyScrollLock } from '../hooks/useBodyScrollLock';

interface ModalProps {
  open: boolean;
  onClose: () => void;
  children: ReactNode;
  maxWidth?: string;
}

export function Modal({ open, onClose, children, maxWidth = 'sm:max-w-md' }: ModalProps) {
  useBodyScrollLock(open);

  const [vp, setVp] = useState<{ top: number; height: number } | null>(null);

  useEffect(() => {
    if (!open) {
      setVp(null);
      return;
    }
    const vv = window.visualViewport;
    if (!vv) return;
    const sync = () => {
      setVp({ top: Math.round(vv.offsetTop), height: Math.round(vv.height) });
    };
    sync();
    vv.addEventListener('resize', sync);
    vv.addEventListener('scroll', sync);
    return () => {
      vv.removeEventListener('resize', sync);
      vv.removeEventListener('scroll', sync);
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      style={vp ? { top: `${vp.top}px`, height: `${vp.height}px` } : undefined}
      className={`fixed inset-x-0 ${vp ? '' : 'inset-y-0'} z-50 bg-black/55 backdrop-blur-[2px] flex items-center justify-center p-4 ios-backdrop-in`}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        style={{ background: 'var(--card)' }}
        className={`w-full max-w-[340px] ${maxWidth} rounded-2xl b-all shadow-2xl overflow-hidden max-h-full overflow-y-auto overscroll-contain ios-pop-in`}
      >
        {children}
      </div>
    </div>
  );
}
