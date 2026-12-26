import { useCallback, useEffect, useState } from 'react';
import {
  Copy,
  Download,
  Fingerprint,
  History,
  KeyRound,
  LogOut,
  MonitorSmartphone,
  RefreshCw,
  Trash2,
} from 'lucide-react';
import { api } from '../../lib/api';
import { formatRelative } from '../../lib/format';
import { hapticTap } from '../../lib/haptics';
import { createPasskeyCredential, isWebAuthnSupported } from '../../lib/webauthn';
import type { ActiveSessionRecord, PasskeyRecord, SecurityAuditLog } from '../../lib/types';
import { ConfirmDialog } from '../../ui/ConfirmDialog';
import { RecoveryPhraseGrid } from '../auth/AuthScreens';

interface SecuritySettingsTabProps {
  autoLockMins: number;
  onAutoLockChange: (mins: number) => void;
  onLogout: () => void;
  onToast: (msg: string) => void;
}

function downloadPhraseTxt(phrase: string) {
  const blob = new Blob(
    [
      'LVN Cloud — 12-Word Recovery Phrase\n====================================\n\n',
      phrase,
      '\n\nKeep this in a safe place. Only needed if you lose Face ID / Touch ID access.\n',
    ],
    { type: 'text/plain;charset=utf-8' }
  );
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'lvn-drive-recovery-phrase.txt';
  a.click();
  URL.revokeObjectURL(url);
}

export function SecuritySettingsTab({
  autoLockMins,
  onAutoLockChange,
  onLogout,
  onToast,
}: SecuritySettingsTabProps) {
  const [passkeys, setPasskeys] = useState<PasskeyRecord[]>([]);
  const [pkName, setPkName] = useState('');
  const [newPhrase, setNewPhrase] = useState('');
  const [sessions, setSessions] = useState<ActiveSessionRecord[]>([]);
  const [currentSessionId, setCurrentSessionId] = useState('');
  const [auditLogs, setAuditLogs] = useState<SecurityAuditLog[]>([]);
  const [busy, setBusy] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [confirmAction, setConfirmAction] = useState<{
    title: string;
    message: string;
    confirmLabel: string;
    run: () => Promise<void>;
  } | null>(null);

  const loadSecurityState = useCallback(async () => {
    setRefreshing(true);
    try {
      const [pkRes, sessRes, logRes] = await Promise.allSettled([
        api.listPasskeys(),
        api.listSessions(),
        api.listAuditLogs(),
      ]);
      if (pkRes.status === 'fulfilled') setPasskeys(pkRes.value.passkeys);
      if (sessRes.status === 'fulfilled') {
        setSessions(sessRes.value.sessions);
        setCurrentSessionId(sessRes.value.currentSessionId || '');
      }
      if (logRes.status === 'fulfilled') setAuditLogs(logRes.value.logs);
    } finally {
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    void loadSecurityState();
  }, [loadSecurityState]);

  async function handleAddPasskey() {
    setBusy(true);
    try {
      const { ceremonyId, options } = await api.beginPasskeyRegister();
      const cred = await createPasskeyCredential(options);
      const created = await api.finishPasskeyRegister(ceremonyId, pkName.trim() || 'Face ID / Touch ID', cred);
      setPasskeys((prev) => [created, ...prev]);
      setPkName('');
      onToast('Passkey added');
      void loadSecurityState();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to register passkey');
    } finally {
      setBusy(false);
    }
  }

  async function handleDeletePasskey(id: number) {
    try {
      await api.deletePasskey(id);
      setPasskeys((prev) => prev.filter((p) => p.id !== id));
      onToast('Passkey removed');
      void loadSecurityState();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to remove passkey');
    }
  }

  async function handleRegeneratePhrase() {
    setBusy(true);
    try {
      const { recoveryPhrase } = await api.regenerateRecoveryPhrase();
      setNewPhrase(recoveryPhrase);
      onToast('New 12-word recovery phrase generated');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to regenerate phrase');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-5">
      <div className="space-y-2">
        <div className="px-1 text-xs font-medium" style={{ color: 'var(--ink-3)' }}>
          Face ID &amp; Touch ID
        </div>
        <div style={{ background: 'var(--card)' }} className="rounded-2xl b-all overflow-hidden divide-y divide-[var(--border)]">
          {passkeys.map((pk) => (
            <div key={pk.id} className="p-4 flex items-center justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0">
                <div
                  className="w-9 h-9 rounded-full flex items-center justify-center shrink-0"
                  style={{ background: 'var(--primary-soft)', color: 'var(--primary)' }}
                >
                  <Fingerprint size={17} />
                </div>
                <div className="min-w-0">
                  <div className="text-[13px] font-medium truncate">{pk.name}</div>
                  <div className="text-xs" style={{ color: 'var(--ink-3)' }}>
                    Last used {formatRelative(pk.lastUsedAt)}
                  </div>
                </div>
              </div>
              <button
                type="button"
                title="Remove passkey"
                onClick={() =>
                  setConfirmAction({
                    title: 'Remove passkey?',
                    message: `Remove "${pk.name}" from sign-in?`,
                    confirmLabel: 'Remove',
                    run: () => handleDeletePasskey(pk.id),
                  })
                }
                style={{ color: 'var(--error)' }}
                className="h-8 w-8 rounded-full flex items-center justify-center hover:bg-red-500/10 cursor-pointer shrink-0"
              >
                <Trash2 size={14} />
              </button>
            </div>
          ))}

          {isWebAuthnSupported() && (
            <div className="p-4 flex flex-col sm:flex-row gap-2">
              <input
                type="text"
                value={pkName}
                onChange={(e) => setPkName(e.target.value)}
                placeholder="Device label (e.g. iPhone 16 Pro, MacBook)"
                style={{ background: 'var(--bg)', color: 'var(--ink)' }}
                className="flex-1 h-9 px-3 rounded-xl b-all text-xs focus:outline-none focus:border-[var(--primary)]"
              />
              <button
                type="button"
                disabled={busy}
                onClick={handleAddPasskey}
                style={{ background: 'var(--primary)', color: 'var(--primary-ink)' }}
                className="h-9 px-3.5 rounded-xl text-xs font-medium whitespace-nowrap inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-60"
              >
                <Fingerprint size={14} />
                <span>Add Passkey</span>
              </button>
            </div>
          )}
        </div>
      </div>

      <div className="space-y-2">
        <div className="px-1 text-xs font-medium" style={{ color: 'var(--ink-3)' }}>
          Recovery Phrase
        </div>
        <div style={{ background: 'var(--card)' }} className="rounded-2xl b-all overflow-hidden divide-y divide-[var(--border)]">
          <div className="p-4 flex items-center justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0">
              <div
                className="w-9 h-9 rounded-full flex items-center justify-center shrink-0"
                style={{ background: 'var(--surface)', color: 'var(--ink-2)' }}
              >
                <KeyRound size={16} />
              </div>
              <div className="min-w-0">
                <div className="text-[13px] font-medium">12-Word Phrase</div>
                <div className="text-xs" style={{ color: 'var(--ink-3)' }}>
                  Backup key if you lose Face ID
                </div>
              </div>
            </div>
            <button
              type="button"
              disabled={busy}
              onClick={() =>
                setConfirmAction({
                  title: 'New recovery phrase?',
                  message: 'Your old phrase will stop working.',
                  confirmLabel: 'Regenerate',
                  run: handleRegeneratePhrase,
                })
              }
              style={{ background: 'var(--surface)', color: 'var(--ink)' }}
              className="px-3 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap hover:opacity-80 cursor-pointer shrink-0"
            >
              Regenerate
            </button>
          </div>

          {newPhrase && (
            <div className="p-4 space-y-3" style={{ background: 'var(--bg)' }}>
              <div className="flex items-center justify-between text-xs">
                <span className="font-medium">Save your new recovery phrase (shown once):</span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      navigator.clipboard?.writeText(newPhrase).catch(() => {});
                      onToast('Recovery phrase copied');
                    }}
                    style={{ color: 'var(--primary)' }}
                    className="inline-flex items-center gap-1 hover:underline cursor-pointer"
                  >
                    <Copy size={12} />
                    <span>Copy</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => downloadPhraseTxt(newPhrase)}
                    style={{ color: 'var(--primary)' }}
                    className="inline-flex items-center gap-1 hover:underline cursor-pointer"
                  >
                    <Download size={12} />
                    <span>.txt</span>
                  </button>
                </div>
              </div>
              <RecoveryPhraseGrid phrase={newPhrase} />
            </div>
          )}
        </div>
      </div>

      <div className="space-y-2">
        <div className="px-1 text-xs font-medium" style={{ color: 'var(--ink-3)' }}>
          Session
        </div>
        <div style={{ background: 'var(--card)' }} className="rounded-2xl b-all overflow-hidden divide-y divide-[var(--border)]">
          <div className="p-4 flex items-center justify-between gap-3">
            <div>
              <div className="text-[13px] font-medium">Auto-Lock</div>
              <div className="text-xs" style={{ color: 'var(--ink-3)' }}>
                Lock after inactivity
              </div>
            </div>
            <select
              value={autoLockMins}
              onChange={(e) => onAutoLockChange(Number(e.target.value))}
              style={{ background: 'var(--bg)', color: 'var(--ink)' }}
              className="h-9 px-3 rounded-xl b-all text-xs focus:outline-none cursor-pointer"
            >
              <option value={0}>Off</option>
              <option value={15}>15 minutes</option>
              <option value={30}>30 minutes</option>
              <option value={60}>1 hour</option>
            </select>
          </div>
          <button
            type="button"
            onClick={onLogout}
            style={{ color: 'var(--error)' }}
            className="w-full p-4 flex items-center gap-2.5 text-[13px] font-medium hover:bg-red-500/5 transition-colors cursor-pointer"
          >
            <LogOut size={16} />
            <span>Sign Out</span>
          </button>
        </div>
      </div>

      <div className="space-y-2">
        <div className="px-1 flex items-center justify-between">
          <span className="text-xs font-medium" style={{ color: 'var(--ink-3)' }}>
            Active Devices
          </span>
          <button
            type="button"
            disabled={refreshing}
            onClick={() => void loadSecurityState()}
            style={{ color: 'var(--ink-3)' }}
            className="inline-flex items-center gap-1 text-[11px] hover:opacity-80 cursor-pointer"
          >
            <RefreshCw size={11.5} className={refreshing ? 'animate-spin' : ''} />
            <span>Refresh</span>
          </button>
        </div>
        <div style={{ background: 'var(--card)' }} className="rounded-2xl b-all overflow-hidden divide-y divide-[var(--border)]">
          {sessions.length === 0 ? (
            <div className="p-4 text-xs" style={{ color: 'var(--ink-3)' }}>
              Active sessions appear here after your next sign-in.
            </div>
          ) : (
            sessions.map((sess) => {
              const isCurrent = Boolean(currentSessionId && sess.id === currentSessionId);
              return (
                <div key={sess.id} className="p-3.5 px-4 flex items-center justify-between gap-3">
                  <div className="flex items-center gap-3 min-w-0">
                    <div
                      className="w-8 h-8 rounded-full flex items-center justify-center shrink-0"
                      style={{
                        background: isCurrent ? 'var(--primary-soft)' : 'var(--surface)',
                        color: isCurrent ? 'var(--primary)' : 'var(--ink-2)',
                      }}
                    >
                      <MonitorSmartphone size={15} />
                    </div>
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <span className="text-[13px] font-medium truncate">{sess.deviceLabel}</span>
                        {isCurrent && (
                          <span
                            className="text-[10px] px-1.5 py-0.5 rounded-full font-medium shrink-0"
                            style={{ background: 'var(--primary-soft)', color: 'var(--primary)' }}
                          >
                            This device
                          </span>
                        )}
                      </div>
                      <div className="text-[11px] mono truncate" style={{ color: 'var(--ink-3)' }}>
                        {sess.actorLabel} · {sess.ipAddress || 'local'} · {formatRelative(sess.lastSeenAt)}
                      </div>
                    </div>
                  </div>
                  {!isCurrent && (
                    <button
                      type="button"
                      onClick={async () => {
                        hapticTap();
                        try {
                          await api.revokeSession(sess.id);
                          setSessions((prev) => prev.filter((x) => x.id !== sess.id));
                          onToast('Device signed out');
                        } catch (err) {
                          onToast(err instanceof Error ? err.message : 'Failed to revoke session');
                        }
                      }}
                      style={{ color: 'var(--error)' }}
                      className="px-2.5 py-1 rounded-lg text-xs font-medium hover:bg-red-500/10 cursor-pointer shrink-0"
                    >
                      Sign Out
                    </button>
                  )}
                </div>
              );
            })
          )}
        </div>
      </div>

      {auditLogs.length > 0 && (
        <div className="space-y-2">
          <div className="px-1 flex items-center gap-1.5 text-xs font-medium" style={{ color: 'var(--ink-3)' }}>
            <History size={12.5} />
            <span>Recent Security Activity</span>
          </div>
          <div style={{ background: 'var(--card)' }} className="rounded-2xl b-all overflow-hidden divide-y divide-[var(--border)]">
            {auditLogs.slice(0, 15).map((log) => (
              <div key={log.id} className="px-4 py-2.5 flex items-center justify-between gap-3 text-xs">
                <div className="min-w-0">
                  <div className="font-medium truncate">
                    {log.actor} · {log.action.replace(/_/g, ' ')}
                  </div>
                  {log.target && (
                    <div className="text-[11px] truncate" style={{ color: 'var(--ink-3)' }}>
                      {log.target}
                    </div>
                  )}
                </div>
                <div className="text-right shrink-0 mono text-[10.5px]" style={{ color: 'var(--ink-3)' }}>
                  <div>{formatRelative(log.createdAt)}</div>
                  {log.ipAddress && <div>{log.ipAddress}</div>}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      <ConfirmDialog
        open={Boolean(confirmAction)}
        title={confirmAction?.title || ''}
        message={confirmAction?.message || ''}
        confirmLabel={confirmAction?.confirmLabel || 'Confirm'}
        onClose={() => setConfirmAction(null)}
        onConfirm={async () => {
          if (confirmAction) await confirmAction.run();
        }}
      />
    </div>
  );
}
