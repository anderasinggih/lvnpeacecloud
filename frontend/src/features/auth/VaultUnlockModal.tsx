import { useEffect, useState } from 'react';
import { Fingerprint, KeyRound, X } from 'lucide-react';
import { api } from '../../lib/api';
import { getPasskeyAssertion, isWebAuthnSupported } from '../../lib/webauthn';
import { Modal } from '../../ui/Modal';

interface VaultUnlockModalProps {
  open: boolean;
  title: string;
  subtitle: string;
  passkeyCount: number;
  initialShowPhrase?: boolean;
  initialError?: string;
  onClose: () => void;
  onUnlocked: () => void;
}

export function VaultUnlockModal({
  open,
  title,
  subtitle,
  passkeyCount,
  initialShowPhrase = false,
  initialError = '',
  onClose,
  onUnlocked,
}: VaultUnlockModalProps) {
  const canPasskey = passkeyCount > 0 && isWebAuthnSupported();
  const [showPhrase, setShowPhrase] = useState(!canPasskey || initialShowPhrase);
  const [phrase, setPhrase] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(initialError);

  useEffect(() => {
    if (open) {
      setShowPhrase(!canPasskey || initialShowPhrase);
      setPhrase('');
      setErr(initialError);
      setBusy(false);
    }
  }, [open, canPasskey, initialShowPhrase, initialError]);

  const handlePasskey = async () => {
    setBusy(true);
    setErr('');
    try {
      const { ceremonyId, options } = await api.beginVaultPasskey();
      const assertion = await getPasskeyAssertion(options);
      await api.finishVaultPasskey(ceremonyId, assertion);
      onUnlocked();
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Face ID / Touch ID verification failed');
    } finally {
      setBusy(false);
    }
  };

  const handlePhrase = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!phrase.trim()) return;
    setBusy(true);
    setErr('');
    try {
      await api.unlockVaultPassphrase(phrase);
      onUnlocked();
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Invalid recovery phrase');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal open={open} onClose={onClose} maxWidth="sm:max-w-sm">
      <div className="p-5 space-y-4">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0 space-y-0.5">
            <h2 className="text-[15px] font-semibold truncate m-0">{title}</h2>
            <p className="text-xs truncate m-0" style={{ color: 'var(--ink-3)' }}>
              {subtitle}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            style={{ background: 'var(--surface)', color: 'var(--ink-2)' }}
            className="w-7 h-7 rounded-full inline-flex items-center justify-center cursor-pointer shrink-0"
          >
            <X size={14} />
          </button>
        </div>

        {err && (
          <div className="text-xs px-3 py-2 rounded-lg bg-red-500/10 text-red-500">{err}</div>
        )}

        {canPasskey && (
          <button
            type="button"
            disabled={busy}
            onClick={() => void handlePasskey()}
            style={{ background: 'var(--primary)', color: 'var(--primary-ink)' }}
            className="w-full py-2.5 px-4 rounded-xl text-xs font-medium flex items-center justify-center gap-2 hover:brightness-95 active:scale-[0.98] disabled:opacity-60 transition-all cursor-pointer"
          >
            <Fingerprint size={16} />
            <span>{busy && !showPhrase ? 'Verifying...' : showPhrase ? 'Try Face ID Again' : 'Unlock with Face ID'}</span>
          </button>
        )}

        {!showPhrase ? (
          <button
            type="button"
            onClick={() => setShowPhrase(true)}
            style={{ color: 'var(--ink-2)' }}
            className="w-full py-1.5 text-xs inline-flex items-center justify-center gap-1.5 hover:opacity-80 cursor-pointer"
          >
            <KeyRound size={13} />
            <span>Use 12-word recovery phrase</span>
          </button>
        ) : (
          <form onSubmit={(e) => void handlePhrase(e)} className="space-y-3">
            <div className="space-y-1">
              <label className="text-xs" style={{ color: 'var(--ink-2)' }}>
                12-Word Recovery Phrase
              </label>
              <input
                type="password"
                autoFocus
                required
                value={phrase}
                onChange={(e) => setPhrase(e.target.value)}
                placeholder="Enter your 12-word recovery phrase"
                style={{ background: 'var(--bg)' }}
                className="w-full px-3 py-2.5 rounded-xl b-all text-xs focus:outline-none focus:border-[var(--primary)]"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={onClose}
                style={{ background: 'var(--surface)', color: 'var(--ink)' }}
                className="h-9 px-3.5 rounded-xl text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={busy}
                style={{ background: 'var(--primary)', color: 'var(--primary-ink)' }}
                className="h-9 px-4 rounded-xl text-xs font-medium whitespace-nowrap shrink-0 disabled:opacity-60 cursor-pointer"
              >
                {busy ? 'Verifying...' : 'Unlock'}
              </button>
            </div>
          </form>
        )}

        <p className="text-[11px] text-center" style={{ color: 'var(--ink-3)' }}>
          Unlocks for 15 minutes.
        </p>
      </div>
    </Modal>
  );
}
