import type { ReactNode } from 'react';
import { useEffect } from 'react';
import { useBodyScrollLock } from '../hooks/useBodyScrollLock';

interface ModalProps {
  open: boolean;
  onClose: () => void;
  children: ReactNode;
  maxWidth?: string;
}

export function Modal({ open, onClose, children, maxWidth = 'sm:max-w-md' }: ModalProps) {
  useBodyScrollLock(open);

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
      className="fixed inset-0 z-50 bg-black/50 flex items-end sm:items-center justify-center p-0 sm:p-4 ios-backdrop-in"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        style={{ background: 'var(--card)' }}
        className={`w-full ${maxWidth} rounded-t-[24px] sm:rounded-2xl b-all shadow-xl overflow-hidden max-h-[85dvh] overflow-y-auto overscroll-contain max-sm:pb-[env(safe-area-inset-bottom,0px)] ios-sheet-up sm:animate-none`}
      >
        {children}
      </div>
    </div>
  );
}
