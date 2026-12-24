import { useState } from 'react';
import { Check, Cloud, Copy, Download, Fingerprint, KeyRound, ShieldCheck } from 'lucide-react';
import { api } from '../../lib/api';
import { createPasskeyCredential, getPasskeyAssertion, isWebAuthnSupported } from '../../lib/webauthn';
import type { AuthStatus } from '../../lib/types';

function downloadRecoveryTxt(phrase: string) {
  const content = [
    'LVN Drive — 12-Word BIP-39 Recovery Phrase',
    '==========================================',
    '',
    phrase,
    '',
    'Keep this phrase in a safe place (e.g. Apple Passwords / offline backup).',
    'You only need it if you lose access to your Face ID / Touch ID devices.',
  ].join('\n');
  const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'lvn-drive-recovery-phrase.txt';
  a.click();
  URL.revokeObjectURL(url);
}

export function RecoveryPhraseGrid({ phrase }: { phrase: string }) {
  const words = phrase.trim().split(/\s+/);
  return (
    <div className="grid grid-cols-3 gap-1.5">
      {words.map((word, idx) => (
        <div
          key={`${idx}-${word}`}
          style={{ background: 'var(--bg)' }}
          className="px-2 py-1.5 rounded-lg b-all flex items-center gap-1.5 text-xs mono"
        >
          <span style={{ color: 'var(--ink-3)' }} className="text-[10px] w-4 text-right shrink-0">
            {idx + 1}.
          </span>
          <span className="font-medium truncate">{word}</span>
        </div>
      ))}
    </div>
  );
}

interface SetupScreenProps {
  onComplete: () => void;
}

export function SetupScreen({ onComplete }: SetupScreenProps) {
  const [email, setEmail] = useState('');
  const [phrase, setPhrase] = useState('');
  const [passkeyAdded, setPasskeyAdded] = useState(false);
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function handleStartSetup() {
    setError('');
    setBusy(true);
    try {
      const res = await api.setupOwner(email.trim());
      setPhrase(res.recoveryPhrase);

      if (isWebAuthnSupported() && res.ceremonyId && res.passkeyOptions) {
        try {
          const cred = await createPasskeyCredential(res.passkeyOptions);
          await api.finishPasskeyRegister(res.ceremonyId, 'Primary Device', cred);
          setPasskeyAdded(true);
        } catch {
          // User can retry passkey enrollment or continue with recovery phrase
        }
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Setup failed');
    } finally {
      setBusy(false);
    }
  }

  async function handleRetryPasskey() {
    setError('');
    setBusy(true);
    try {
      const { ceremonyId, options } = await api.beginPasskeyRegister();
      const cred = await createPasskeyCredential(options);
      await api.finishPasskeyRegister(ceremonyId, 'Primary Device', cred);
      setPasskeyAdded(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Passkey registration cancelled');
    } finally {
      setBusy(false);
    }
  }

  if (phrase) {
    return (
      <div className="min-h-[100svh] md:h-full md:overflow-y-auto flex items-center justify-center p-4 pt-safe-sidebar pb-safe" style={{ background: 'var(--bg)' }}>
        <div style={{ background: 'var(--card)' }} className="w-full max-w-md rounded-2xl b-all p-6 shadow-sm space-y-5">
          <div className="text-center space-y-1.5">
            <div
              className="w-11 h-11 mx-auto rounded-2xl flex items-center justify-center"
              style={{ background: 'var(--primary-soft)', color: 'var(--primary)' }}
            >
              <ShieldCheck size={22} />
            </div>
            <h1 className="text-base font-semibold m-0">Recovery Phrase</h1>
            <p className="text-xs m-0 leading-relaxed" style={{ color: 'var(--ink-2)' }}>
              {passkeyAdded
                ? 'Face ID is enabled. Save these 12 words as a backup — shown once.'
                : 'Save these 12 words as your backup — shown once.'}
            </p>
          </div>

          {error && (
            <div className="text-xs px-3 py-2 rounded-lg text-center" style={{ background: 'rgba(220,38,38,0.1)', color: 'var(--error)' }}>
              {error}
            </div>
          )}

          <RecoveryPhraseGrid phrase={phrase} />

          <div className="grid grid-cols-2 gap-2 text-xs">
            <button
              type="button"
              onClick={() => {
                navigator.clipboard?.writeText(phrase).catch(() => {});
                setCopied(true);
                setTimeout(() => setCopied(false), 2000);
              }}
              style={{ background: 'var(--surface)', color: 'var(--ink)' }}
              className="h-9 rounded-xl font-medium inline-flex items-center justify-center gap-1.5 hover:opacity-85 cursor-pointer"
            >
              {copied ? <Check size={14} /> : <Copy size={14} />}
              <span>{copied ? 'Copied' : 'Copy Phrase'}</span>
            </button>
            <button
              type="button"
              onClick={() => downloadRecoveryTxt(phrase)}
              style={{ background: 'var(--surface)', color: 'var(--ink)' }}
              className="h-9 rounded-xl font-medium inline-flex items-center justify-center gap-1.5 hover:opacity-85 cursor-pointer"
            >
              <Download size={14} />
              <span>Download .txt</span>
            </button>
          </div>

          {!passkeyAdded && isWebAuthnSupported() && (
            <button
              type="button"
              disabled={busy}
              onClick={handleRetryPasskey}
              style={{ background: 'var(--card)', color: 'var(--primary)' }}
              className="w-full h-9 rounded-xl b-all text-xs font-medium inline-flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <Fingerprint size={15} />
              <span>Enable Face ID / Touch ID</span>
            </button>
          )}

          <button
            type="button"
            onClick={onComplete}
            style={{ background: 'var(--primary)', color: 'var(--primary-ink)' }}
            className="w-full h-10 rounded-xl text-xs font-medium hover:brightness-95 cursor-pointer"
          >
            Continue
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-[100svh] md:h-full md:overflow-y-auto flex items-center justify-center p-4 pt-safe-sidebar pb-safe" style={{ background: 'var(--bg)' }}>
      <div style={{ background: 'var(--card)' }} className="w-full max-w-sm rounded-2xl b-all p-6 shadow-sm space-y-5">
        <div className="text-center space-y-2">
          <div
            className="w-12 h-12 mx-auto rounded-2xl flex items-center justify-center"
            style={{ background: 'var(--primary)', color: 'var(--primary-ink)' }}
          >
            <Cloud size={24} />
          </div>
          <h1 className="text-base font-semibold m-0">LVN Drive</h1>
          <p className="text-xs m-0 leading-relaxed" style={{ color: 'var(--ink-2)' }}>
            Sign in with Face ID or Touch ID.
          </p>
        </div>

        {error && (
          <div className="text-xs px-3 py-2 rounded-lg text-center" style={{ background: 'rgba(220,38,38,0.1)', color: 'var(--error)' }}>
            {error}
          </div>
        )}

        <div className="space-y-3 text-xs">
          <div className="space-y-1">
            <label style={{ color: 'var(--ink-3)' }}>Recovery Google Email (optional)</label>
            <input
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="you@gmail.com"
              style={{ background: 'var(--bg)', color: 'var(--ink)' }}
              className="w-full h-10 px-3 rounded-xl b-all text-sm focus:outline-none focus:border-[var(--primary)]"
            />
          </div>

          <button
            type="button"
            disabled={busy}
            onClick={handleStartSetup}
            style={{ background: 'var(--primary)', color: 'var(--primary-ink)' }}
            className="w-full h-11 rounded-xl text-xs font-medium flex items-center justify-center gap-2 hover:brightness-95 active:scale-[0.99] transition-all disabled:opacity-60 cursor-pointer"
          >
            <Fingerprint size={18} />
            <span>{busy ? 'Setting up...' : 'Set up with Face ID / Touch ID'}</span>
          </button>
        </div>
      </div>
    </div>
  );
}

interface UnlockScreenProps {
  status: AuthStatus;
  onUnlocked: () => void;
}

export function UnlockScreen({ status, onUnlocked }: UnlockScreenProps) {
  const [showPhrase, setShowPhrase] = useState(status.passkeyCount === 0);
  const [phrase, setPhrase] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function handleFaceID() {
    setError('');
    setBusy(true);
    try {
      const { ceremonyId, options } = await api.beginPasskeyLogin();
      const assertion = await getPasskeyAssertion(options);
      await api.finishPasskeyLogin(ceremonyId, assertion);
      onUnlocked();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Biometric unlock failed');
    } finally {
      setBusy(false);
    }
  }

  async function handlePhraseSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    setBusy(true);
    try {
      await api.loginPassphrase(phrase);
      const check = await api.authStatus();
      if (!check.authenticated) {
        setError('Session cookie blocked — open this page over https://');
        return;
      }
      onUnlocked();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Invalid recovery phrase');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="min-h-[100svh] md:h-full md:overflow-y-auto flex items-center justify-center p-4 pt-safe-sidebar pb-safe" style={{ background: 'var(--bg)' }}>
      <div style={{ background: 'var(--card)' }} className="w-full max-w-sm rounded-2xl b-all p-6 shadow-sm space-y-5">
        <div className="text-center space-y-2">
          <div
            className="w-12 h-12 mx-auto rounded-2xl flex items-center justify-center"
            style={{ background: 'var(--primary)', color: 'var(--primary-ink)' }}
          >
            <ShieldCheck size={24} />
          </div>
          <h1 className="text-base font-semibold m-0">LVN Drive</h1>
          <p className="text-xs m-0" style={{ color: 'var(--ink-2)' }}>
            Sign in to continue
          </p>
        </div>

        {error && (
          <div className="text-xs px-3 py-2 rounded-lg text-center" style={{ background: 'rgba(220,38,38,0.1)', color: 'var(--error)' }}>
            {error}
          </div>
        )}

        {status.passkeyCount > 0 && isWebAuthnSupported() && (
          <button
            type="button"
            disabled={busy}
            onClick={handleFaceID}
            style={{ background: 'var(--primary)', color: 'var(--primary-ink)' }}
            className="w-full h-11 rounded-xl text-xs font-medium flex items-center justify-center gap-2 hover:brightness-95 active:scale-[0.99] transition-all disabled:opacity-60 cursor-pointer"
          >
            <Fingerprint size={18} />
            <span>{busy ? 'Authenticating...' : 'Unlock with Face ID / Touch ID'}</span>
          </button>
        )}

        {showPhrase ? (
          <form onSubmit={handlePhraseSubmit} className="space-y-2.5">
            <textarea
              rows={2}
              required
              autoFocus={status.passkeyCount === 0}
              value={phrase}
              onChange={(e) => setPhrase(e.target.value)}
              placeholder="Paste your 12-word recovery phrase..."
              style={{ background: 'var(--bg)', color: 'var(--ink)' }}
              className="w-full p-3 rounded-xl b-all text-xs mono focus:outline-none focus:border-[var(--primary)] resize-none"
            />
            <button
              type="submit"
              disabled={busy}
              style={{
                background: status.passkeyCount === 0 ? 'var(--primary)' : 'var(--surface)',
                color: status.passkeyCount === 0 ? 'var(--primary-ink)' : 'var(--ink)',
              }}
              className="w-full h-10 rounded-xl text-xs font-medium cursor-pointer hover:opacity-90"
            >
              Unlock with Recovery Phrase
            </button>
          </form>
        ) : (
          <button
            type="button"
            onClick={() => setShowPhrase(true)}
            style={{ background: 'var(--surface)', color: 'var(--ink)' }}
            className="w-full h-10 rounded-xl text-xs font-medium flex items-center justify-center gap-2 hover:opacity-85 cursor-pointer"
          >
            <KeyRound size={15} />
            <span>Use 12-Word Recovery Phrase</span>
          </button>
        )}

        {status.googleOAuthConfigured && (
          <div className="pt-2 b-t text-center">
            <a href="/auth/google/login" style={{ color: 'var(--ink-2)' }} className="text-xs hover:underline inline-block py-1">
              Or sign in with Google
            </a>
          </div>
        )}

        <div className="pt-1 flex items-center justify-center gap-3 text-[11px]" style={{ color: 'var(--ink-3)' }}>
          <a href="/privacy" className="hover:underline">
            Privacy Policy
          </a>
          <span>·</span>
          <a href="/terms" className="hover:underline">
            Terms
          </a>
        </div>
      </div>
    </div>
  );
}
