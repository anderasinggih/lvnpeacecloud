import { useEffect, useState } from 'react';
import { AlertTriangle } from 'lucide-react';
import { Modal } from './Modal';

interface ConfirmDialogProps {
  open: boolean;
  title: string;
  message: string;
  confirmLabel: string;
  danger?: boolean;
  onClose: () => void;
  onConfirm: () => Promise<void> | void;
}

export function ConfirmDialog({
  open,
  title,
  message,
  confirmLabel,
  danger = true,
  onClose,
  onConfirm,
}: ConfirmDialogProps) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  useEffect(() => {
    if (open) {
      setBusy(false);
      setErr('');
    }
  }, [open]);

  return (
    <Modal open={open} onClose={() => !busy && onClose()} maxWidth="sm:max-w-xs">
      <div className="p-5 space-y-4">
        <div className="flex items-start gap-3">
          {danger && (
            <div
              className="w-9 h-9 rounded-xl flex items-center justify-center shrink-0"
              style={{ background: 'rgba(255, 69, 58, 0.14)', color: 'var(--error)' }}
            >
              <AlertTriangle size={17} />
            </div>
          )}
          <div className="min-w-0 space-y-1">
            <div className="text-sm font-semibold">{title}</div>
            <p className="text-xs leading-relaxed break-words m-0" style={{ color: 'var(--ink-2)' }}>
              {message}
            </p>
          </div>
        </div>

        {err && <div className="text-xs px-3 py-2 rounded-lg bg-red-500/10 text-red-500">{err}</div>}

        <div className="grid grid-cols-2 gap-2 text-xs pt-0.5">
          <button
            type="button"
            disabled={busy}
            onClick={onClose}
            style={{ background: 'var(--surface)', color: 'var(--ink)' }}
            className="h-9 rounded-xl font-medium disabled:opacity-50 cursor-pointer hover:opacity-85"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              setErr('');
              try {
                await onConfirm();
                onClose();
              } catch (e) {
                setErr(e instanceof Error ? e.message : 'Action failed');
                setBusy(false);
              }
            }}
            style={{
              background: danger ? 'var(--error)' : 'var(--primary)',
              color: '#ffffff',
            }}
            className="h-9 rounded-xl font-medium whitespace-nowrap disabled:opacity-60 cursor-pointer hover:brightness-95"
          >
            {busy ? 'Working...' : confirmLabel}
          </button>
        </div>
      </div>
    </Modal>
  );
}
