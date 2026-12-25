import { useEffect, useState } from 'react';
import { Fingerprint, Trash2, X } from 'lucide-react';
import { api } from '../../lib/api';
import { formatRelative } from '../../lib/format';
import { createPasskeyCredential, isWebAuthnSupported } from '../../lib/webauthn';
import type { PasskeyRecord } from '../../lib/types';
import { Modal } from '../../ui/Modal';

interface MemberPasskeyModalProps {
  open: boolean;
  displayName?: string;
  onClose: () => void;
  onToast: (msg: string) => void;
}

export function MemberPasskeyModal({ open, displayName, onClose, onToast }: MemberPasskeyModalProps) {
  const [passkeys, setPasskeys] = useState<PasskeyRecord[]>([]);
  const [label, setLabel] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) return;
    api
      .listPasskeys()
      .then((res) => setPasskeys(res.passkeys))
      .catch(() => {});
  }, [open]);

  async function handleAdd() {
    setBusy(true);
    try {
      const { ceremonyId, options } = await api.beginPasskeyRegister();
      const cred = await createPasskeyCredential(options);
      const fallbackName = displayName ? `${displayName} Device` : 'Face ID / Touch ID';
      const created = await api.finishPasskeyRegister(ceremonyId, label.trim() || fallbackName, cred);
      setPasskeys((prev) => [created, ...prev]);
      setLabel('');
      onToast('Passkey added');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Could not add passkey');
    } finally {
      setBusy(false);
    }
  }

  async function handleDelete(id: number) {
    try {
      await api.deletePasskey(id);
      setPasskeys((prev) => prev.filter((p) => p.id !== id));
      onToast('Passkey removed');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Could not remove passkey');
    }
  }

  return (
    <Modal open={open} onClose={onClose} maxWidth="sm:max-w-sm">
      <div className="p-5 space-y-4">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-sm font-semibold m-0">Passkeys</h2>
          <button
            type="button"
            aria-label="Close"
            onClick={onClose}
            style={{ background: 'var(--surface)', color: 'var(--ink-2)' }}
            className="w-7 h-7 rounded-full inline-flex items-center justify-center cursor-pointer"
          >
            <X size={14} />
          </button>
        </div>
        <p className="text-xs m-0 leading-relaxed" style={{ color: 'var(--ink-2)' }}>
          Sign in faster with Face ID or Touch ID on this device instead of typing your passphrase.
        </p>

        {passkeys.length > 0 && (
          <div style={{ background: 'var(--bg)' }} className="rounded-xl b-all divide-y divide-[var(--border)] overflow-hidden">
            {passkeys.map((pk) => (
              <div key={pk.id} className="px-3 py-2.5 flex items-center justify-between gap-2.5">
                <div className="flex items-center gap-2.5 min-w-0">
                  <div
                    className="w-8 h-8 rounded-full flex items-center justify-center shrink-0"
                    style={{ background: 'var(--primary-soft)', color: 'var(--primary)' }}
                  >
                    <Fingerprint size={15} />
                  </div>
                  <div className="min-w-0">
                    <div className="text-xs font-medium truncate">{pk.name}</div>
                    <div className="text-[11px]" style={{ color: 'var(--ink-3)' }}>
                      Last used {formatRelative(pk.lastUsedAt)}
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => void handleDelete(pk.id)}
                  style={{ color: 'var(--error)' }}
                  className="h-7 w-7 rounded-full flex items-center justify-center hover:bg-red-500/10 cursor-pointer shrink-0"
                  title="Remove passkey"
                >
                  <Trash2 size={13} />
                </button>
              </div>
            ))}
          </div>
        )}

        {isWebAuthnSupported() ? (
          <div className="space-y-2">
            <input
              type="text"
              value={label}
              onChange={(e) => setLabel(e.target.value)}
              placeholder="Device name (e.g. iPhone)"
              style={{ background: 'var(--bg)', color: 'var(--ink)' }}
              className="w-full h-9.5 px-3 rounded-xl b-all text-xs focus:outline-none focus:border-[var(--primary)]"
            />
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleAdd()}
              style={{ background: 'var(--primary)', color: 'var(--primary-ink)' }}
              className="w-full h-10 rounded-xl text-xs font-medium inline-flex items-center justify-center gap-2 hover:brightness-95 disabled:opacity-60 cursor-pointer"
            >
              <Fingerprint size={16} />
              <span>{busy ? 'Waiting for Face ID...' : 'Add Face ID / Touch ID'}</span>
            </button>
          </div>
        ) : (
          <div className="text-xs" style={{ color: 'var(--ink-3)' }}>
            Passkeys are not supported in this browser.
          </div>
        )}
      </div>
    </Modal>
  );
}
