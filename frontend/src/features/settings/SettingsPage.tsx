import { useEffect, useState } from 'react';
import {
  ArrowLeft,
  Check,
  Cloud,
  CloudDownload,
  Copy,
  Download,
  Fingerprint,
  HardDrive,
  History,
  KeyRound,
  LogOut,
  MonitorSmartphone,
  Plus,
  RefreshCw,
  Shield,
  SlidersHorizontal,
  Trash2,
  Users,
} from 'lucide-react';
import { api } from '../../lib/api';
import { formatBytes, formatRelative } from '../../lib/format';
import { hapticTap } from '../../lib/haptics';
import {
  clearOfflineVault,
  getOfflineTotalBytes,
  listOfflineItems,
  subscribeOfflineVault,
  unpinFileOffline,
  type OfflineItemMeta,
} from '../../lib/offlineVault';
import { isSoundsEnabled, playDrop, setSoundsEnabled } from '../../lib/sounds';
import { createPasskeyCredential, isWebAuthnSupported } from '../../lib/webauthn';
import type {
  Account,
  ActiveSessionRecord,
  AuthStatus,
  PasskeyRecord,
  SecurityAuditLog,
  SettingsTab,
  ThemeMode,
  ViewMode,
} from '../../lib/types';
import { ConfirmDialog } from '../../ui/ConfirmDialog';
import { RecoveryPhraseGrid } from '../auth/AuthScreens';
import { FamilyAccessDeck } from './FamilyAccessDeck';

interface SettingsPageProps {
  activeTab: SettingsTab;
  onTabChange: (tab: SettingsTab) => void;
  authStatus: AuthStatus;
  theme: ThemeMode;
  onThemeChange: (t: ThemeMode) => void;
  view: ViewMode;
  onViewChange: (v: ViewMode) => void;
  sortBy: string;
  sortDir: string;
  onSortChange: (by: string, dir: string) => void;
  autoLockMins: number;
  onAutoLockChange: (mins: number) => void;
  accounts: Account[];
  activeAccountId: number | null;
  onSelectAccount: (id: number) => void;
  onAccountsChanged: () => void;
  onSyncNow: (full: boolean) => void;
  onLogout: () => void;
  onBack: () => void;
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

export function SettingsPage({
  activeTab,
  onTabChange,
  authStatus,
  theme,
  onThemeChange,
  view,
  onViewChange,
  sortBy,
  sortDir,
  onSortChange,
  autoLockMins,
  onAutoLockChange,
  accounts,
  activeAccountId,
  onSelectAccount,
  onAccountsChanged,
  onSyncNow,
  onLogout,
  onBack,
  onToast,
}: SettingsPageProps) {
  const [soundsOn, setSoundsOn] = useState<boolean>(() => isSoundsEnabled());
  const [passkeys, setPasskeys] = useState<PasskeyRecord[]>([]);
  const [pkName, setPkName] = useState('');
  const [newPhrase, setNewPhrase] = useState('');
  const [webdav, setWebdav] = useState<{
    enabled: boolean;
    url: string;
    username: string;
    lastUsedAt?: string | null;
  } | null>(null);
  const [webdavPassword, setWebdavPassword] = useState('');
  const [shortcut, setShortcut] = useState<{
    enabled: boolean;
    endpointUrl: string;
    folderId: string;
    folderName: string;
    lastUsedAt?: string | null;
    uploadCount: number;
  } | null>(null);
  const [shortcutToken, setShortcutToken] = useState('');
  const [shortcutFolders, setShortcutFolders] = useState<Array<{ id: string; name: string }>>([]);
  const [offlineItems, setOfflineItems] = useState<OfflineItemMeta[]>(() => listOfflineItems());
  const [sessions, setSessions] = useState<ActiveSessionRecord[]>([]);
  const [currentSessionId, setCurrentSessionId] = useState('');
  const [auditLogs, setAuditLogs] = useState<SecurityAuditLog[]>([]);
  const [orgConfigured, setOrgConfigured] = useState(false);
  const [orgEditing, setOrgEditing] = useState(false);
  const [orgApiKey, setOrgApiKey] = useState('');
  const [orgModel, setOrgModel] = useState('');
  const [orgEndpoint, setOrgEndpoint] = useState('');
  const [semStatus, setSemStatus] = useState<{
    configured: boolean;
    indexing: boolean;
    totalFiles: number;
    indexedFiles: number;
    visualIndexed: number;
    statusMessage?: string;
    lastError?: string;
  } | null>(null);
  const [semVisual, setSemVisual] = useState(false);
  const [busy, setBusy] = useState(false);
  const [confirmAction, setConfirmAction] = useState<{
    title: string;
    message: string;
    confirmLabel: string;
    run: () => Promise<void>;
  } | null>(null);

  useEffect(() => {
    api
      .listPasskeys()
      .then((res) => setPasskeys(res.passkeys))
      .catch(() => {});
    api
      .listSessions()
      .then((res) => {
        setSessions(res.sessions);
        setCurrentSessionId(res.currentSessionId || '');
      })
      .catch(() => {});
    api
      .listAuditLogs()
      .then((res) => setAuditLogs(res.logs))
      .catch(() => {});
    api
      .getOrganizerConfig()
      .then((cfg) => {
        setOrgConfigured(cfg.configured);
        setOrgModel(cfg.model || '');
        setOrgEndpoint(cfg.endpoint || '');
      })
      .catch(() => {});
    return subscribeOfflineVault(() => setOfflineItems(listOfflineItems()));
  }, []);

  useEffect(() => {
    setWebdavPassword('');
    setShortcutToken('');
    if (!activeAccountId) {
      setWebdav(null);
      setShortcut(null);
      setShortcutFolders([]);
      setSemStatus(null);
      return;
    }
    api
      .getWebDAV(activeAccountId)
      .then(setWebdav)
      .catch(() => setWebdav(null));
    api
      .getShortcut(activeAccountId)
      .then(setShortcut)
      .catch(() => setShortcut(null));
    api
      .listFolders(activeAccountId)
      .then((res) => setShortcutFolders(res.folders.map((f) => ({ id: f.id, name: f.name }))))
      .catch(() => setShortcutFolders([]));
    api
      .getSemanticStatus(activeAccountId)
      .then(setSemStatus)
      .catch(() => setSemStatus(null));
  }, [activeAccountId, orgConfigured]);

  useEffect(() => {
    if (!activeAccountId || !semStatus?.indexing) return;
    const timer = window.setInterval(() => {
      api
        .getSemanticStatus(activeAccountId)
        .then(setSemStatus)
        .catch(() => {});
    }, 3000);
    return () => window.clearInterval(timer);
  }, [activeAccountId, semStatus?.indexing]);

  async function handleGenerateWebDAV() {
    if (!activeAccountId) return;
    setBusy(true);
    try {
      const res = await api.generateWebDAV(activeAccountId);
      setWebdav({ enabled: true, url: res.url, username: res.username, lastUsedAt: null });
      setWebdavPassword(res.password);
      onToast('WebDAV password created');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to enable WebDAV');
    } finally {
      setBusy(false);
    }
  }

  async function handleGenerateShortcut() {
    if (!activeAccountId) return;
    setBusy(true);
    try {
      const res = await api.generateShortcut(
        activeAccountId,
        shortcut?.folderId || '',
        shortcut?.folderName || 'Camera Roll'
      );
      setShortcut({
        enabled: true,
        endpointUrl: res.endpointUrl,
        folderId: res.folderId,
        folderName: res.folderName,
        lastUsedAt: shortcut?.lastUsedAt || null,
        uploadCount: shortcut?.uploadCount || 0,
      });
      setShortcutToken(res.token);
      onToast('Shortcut upload token created');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to enable Shortcut upload');
    } finally {
      setBusy(false);
    }
  }

  async function handleChangeShortcutFolder(val: string) {
    if (!activeAccountId || !shortcut) return;
    let nextId = '';
    let nextName = 'Camera Roll';
    if (val === '__root__') {
      nextId = 'root';
      nextName = 'My Drive';
    } else if (val !== '__auto__') {
      const hit = shortcutFolders.find((f) => f.id === val);
      if (hit) {
        nextId = hit.id;
        nextName = hit.name;
      }
    }
    try {
      const res = await api.updateShortcutFolder(activeAccountId, nextId, nextName);
      setShortcut((prev) =>
        prev ? { ...prev, folderId: res.folderId, folderName: res.folderName } : prev
      );
      onToast(`Uploads will save to ${res.folderName}`);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to update folder');
    }
  }

  async function handleDisableShortcut() {
    if (!activeAccountId) return;
    setBusy(true);
    try {
      await api.disableShortcut(activeAccountId);
      setShortcut((prev) =>
        prev ? { ...prev, enabled: false, lastUsedAt: null, uploadCount: 0 } : prev
      );
      setShortcutToken('');
      onToast('Shortcut upload disabled');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to disable');
    } finally {
      setBusy(false);
    }
  }

  async function handleSaveOrganizer(e: React.FormEvent) {
    e.preventDefault();
    if (!orgModel.trim()) {
      onToast('Model name is required');
      return;
    }
    setBusy(true);
    try {
      const saved = await api.saveOrganizerConfig({
        apiKey: orgApiKey.trim() || undefined,
        model: orgModel.trim(),
        endpoint: orgEndpoint.trim() || undefined,
      });
      setOrgConfigured(saved.configured);
      setOrgApiKey('');
      setOrgEditing(false);
      onAccountsChanged();
      onToast('Organize settings saved');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to save');
    } finally {
      setBusy(false);
    }
  }

  async function handleClearOrganizer() {
    setBusy(true);
    try {
      await api.clearOrganizerConfig();
      setOrgConfigured(false);
      setOrgEditing(false);
      setOrgApiKey('');
      setOrgModel('');
      setOrgEndpoint('');
      onAccountsChanged();
      onToast('Organize disabled');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to clear');
    } finally {
      setBusy(false);
    }
  }

  async function handleDisableWebDAV() {
    if (!activeAccountId) return;
    setBusy(true);
    try {
      await api.disableWebDAV(activeAccountId);
      setWebdav((prev) => (prev ? { ...prev, enabled: false, lastUsedAt: null } : null));
      setWebdavPassword('');
      onToast('WebDAV disabled');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to disable WebDAV');
    } finally {
      setBusy(false);
    }
  }

  async function handleAddPasskey() {
    setBusy(true);
    try {
      const { ceremonyId, options } = await api.beginPasskeyRegister();
      const cred = await createPasskeyCredential(options);
      const created = await api.finishPasskeyRegister(ceremonyId, pkName.trim() || 'Face ID / Touch ID', cred);
      setPasskeys((prev) => [created, ...prev]);
      setPkName('');
      onToast('Passkey added');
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
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to remove passkey');
    }
  }

  async function handleRemoveAccount(id: number) {
    try {
      await api.deleteAccount(id);
      onAccountsChanged();
      onToast('Account disconnected');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to disconnect account');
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

  const tabs: Array<{ id: SettingsTab; label: string; desc: string; icon: typeof SlidersHorizontal }> = [
    { id: 'general', label: 'General', desc: 'Theme, view & organize', icon: SlidersHorizontal },
    { id: 'storage', label: 'Storage', desc: 'Google Drive & Finder', icon: HardDrive },
    { id: 'family', label: 'Family', desc: 'Partner & folder access', icon: Users },
    { id: 'security', label: 'Security', desc: 'Face ID, phrase & lock', icon: Shield },
  ];

  const preferencesDeck = (
    <div className="space-y-5">
      <div className="space-y-2">
        <div className="px-1 text-xs font-medium" style={{ color: 'var(--ink-3)' }}>
          Appearance
        </div>
        <div style={{ background: 'var(--card)' }} className="rounded-2xl b-all overflow-hidden divide-y divide-[var(--border)]">
          <div className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <div className="text-[13px] font-medium">Theme</div>
              <div className="text-xs" style={{ color: 'var(--ink-3)' }}>
                Light, dark, or system
              </div>
            </div>
            <div className="grid grid-cols-3 gap-1 p-1 rounded-xl b-all sm:w-56" style={{ background: 'var(--bg)' }}>
              {(['light', 'dark', 'system'] as ThemeMode[]).map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => onThemeChange(m)}
                  style={{
                    background: theme === m ? 'var(--card)' : 'transparent',
                    color: theme === m ? 'var(--ink)' : 'var(--ink-3)',
                  }}
                  className={`py-1.5 rounded-lg text-xs capitalize font-medium whitespace-nowrap cursor-pointer ${
                    theme === m ? 'b-all' : ''
                  }`}
                >
                  {m}
                </button>
              ))}
            </div>
          </div>

          <div className="p-4 flex items-center justify-between gap-3">
            <div>
              <div className="text-[13px] font-medium">Sound Effects</div>
              <div className="text-xs" style={{ color: 'var(--ink-3)' }}>
                Audio feedback for actions
              </div>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={soundsOn}
              onClick={() => {
                const next = !soundsOn;
                setSoundsOn(next);
                setSoundsEnabled(next);
                if (next) playDrop();
              }}
              style={{
                background: soundsOn ? 'var(--primary)' : 'var(--surface)',
                borderColor: soundsOn ? 'var(--primary)' : 'var(--border)',
              }}
              className="w-11 h-6 rounded-full border p-0.5 transition-colors flex items-center cursor-pointer shrink-0"
            >
              <span
                className="w-5 h-5 rounded-full bg-white shadow-sm transition-transform"
                style={{ transform: soundsOn ? 'translateX(19px)' : 'translateX(0px)' }}
              />
            </button>
          </div>
        </div>
      </div>

      <div className="space-y-2">
        <div className="px-1 text-xs font-medium" style={{ color: 'var(--ink-3)' }}>
          Browsing
        </div>
        <div style={{ background: 'var(--card)' }} className="rounded-2xl b-all overflow-hidden divide-y divide-[var(--border)]">
          <div className="p-4 flex items-center justify-between gap-3">
            <div>
              <div className="text-[13px] font-medium">Default View</div>
              <div className="text-xs" style={{ color: 'var(--ink-3)' }}>
                Grid or list
              </div>
            </div>
            <div className="inline-flex p-1 rounded-xl b-all" style={{ background: 'var(--bg)' }}>
              {(['grid', 'list'] as ViewMode[]).map((v) => (
                <button
                  key={v}
                  type="button"
                  onClick={() => onViewChange(v)}
                  style={{
                    background: view === v ? 'var(--card)' : 'transparent',
                    color: view === v ? 'var(--ink)' : 'var(--ink-3)',
                  }}
                  className={`px-3.5 py-1.5 rounded-lg text-xs capitalize font-medium whitespace-nowrap cursor-pointer ${
                    view === v ? 'b-all' : ''
                  }`}
                >
                  {v}
                </button>
              ))}
            </div>
          </div>

          <div className="p-4 flex items-center justify-between gap-3">
            <div>
              <div className="text-[13px] font-medium">Sort Order</div>
              <div className="text-xs" style={{ color: 'var(--ink-3)' }}>
                Folders stay on top
              </div>
            </div>
            <select
              value={`${sortBy}:${sortDir}`}
              onChange={(e) => {
                const [by, dir] = e.target.value.split(':');
                onSortChange(by, dir);
              }}
              style={{ background: 'var(--bg)', color: 'var(--ink)' }}
              className="h-9 px-3 rounded-xl b-all text-xs focus:outline-none cursor-pointer"
            >
              <option value="name:asc">Name (A–Z)</option>
              <option value="name:desc">Name (Z–A)</option>
              <option value="kind:asc">Kind</option>
              <option value="modified:desc">Date Modified</option>
              <option value="created:desc">Date Created</option>
              <option value="size:desc">Largest Size</option>
              <option value="starred:desc">Starred First</option>
            </select>
          </div>
        </div>
      </div>

      <div className="space-y-2">
        <div className="px-1 text-xs font-medium" style={{ color: 'var(--ink-3)' }}>
          Folder Organize
        </div>
        <div style={{ background: 'var(--card)' }} className="rounded-2xl b-all overflow-hidden divide-y divide-[var(--border)]">
          <div className="p-4 flex items-center justify-between gap-3">
            <div className="min-w-0">
              <div className="text-[13px] font-medium">Auto-Organize</div>
              <div className="text-xs truncate" style={{ color: 'var(--ink-3)' }}>
                {orgConfigured
                  ? `Active · ${orgModel} (API key encrypted)`
                  : 'Group loose files into subfolders with preview'}
              </div>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() => {
                  setOrgEditing((v) => !v);
                  setOrgApiKey('');
                }}
                style={
                  orgConfigured
                    ? { background: 'var(--surface)', color: 'var(--ink)' }
                    : { background: 'var(--primary)', color: 'var(--primary-ink)' }
                }
                className="px-3 py-1.5 rounded-lg text-xs font-medium hover:opacity-85 cursor-pointer"
              >
                {orgEditing ? 'Close' : orgConfigured ? 'Edit' : 'Configure'}
              </button>
              {orgConfigured && (
                <button
                  type="button"
                  title="Remove configuration"
                  disabled={busy}
                  onClick={() =>
                    setConfirmAction({
                      title: 'Disable Organize?',
                      message: 'Remove the saved API key and model.',
                      confirmLabel: 'Remove',
                      run: handleClearOrganizer,
                    })
                  }
                  style={{ color: 'var(--error)' }}
                  className="h-8 w-8 rounded-full flex items-center justify-center hover:bg-red-500/10 cursor-pointer"
                >
                  <Trash2 size={14} />
                </button>
              )}
            </div>
          </div>

          {orgEditing && (
            <form onSubmit={handleSaveOrganizer} className="p-4 space-y-3 text-xs" style={{ background: 'var(--bg)' }}>
              <div className="space-y-1">
                <label style={{ color: 'var(--ink-2)' }}>API Key</label>
                <input
                  type="password"
                  autoComplete="new-password"
                  value={orgApiKey}
                  onChange={(e) => setOrgApiKey(e.target.value)}
                  placeholder={orgConfigured ? 'Encrypted on server — leave blank to keep' : 'Enter API key'}
                  style={{ background: 'var(--card)', color: 'var(--ink)' }}
                  className="w-full h-9 px-3 rounded-xl b-all focus:outline-none focus:border-[var(--primary)]"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div className="space-y-1">
                  <label style={{ color: 'var(--ink-2)' }}>Model</label>
                  <input
                    type="text"
                    value={orgModel}
                    onChange={(e) => setOrgModel(e.target.value)}
                    placeholder="Type model name"
                    style={{ background: 'var(--card)', color: 'var(--ink)' }}
                    className="w-full h-9 px-3 rounded-xl b-all mono focus:outline-none focus:border-[var(--primary)]"
                  />
                </div>
                <div className="space-y-1">
                  <label style={{ color: 'var(--ink-2)' }}>Endpoint (optional)</label>
                  <input
                    type="url"
                    value={orgEndpoint}
                    onChange={(e) => setOrgEndpoint(e.target.value)}
                    placeholder="Default"
                    style={{ background: 'var(--card)', color: 'var(--ink)' }}
                    className="w-full h-9 px-3 rounded-xl b-all mono focus:outline-none focus:border-[var(--primary)]"
                  />
                </div>
              </div>

              <div className="flex justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => {
                    setOrgEditing(false);
                    setOrgApiKey('');
                  }}
                  style={{ background: 'var(--surface)', color: 'var(--ink)' }}
                  className="h-8 px-3.5 rounded-lg font-medium cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={busy}
                  style={{ background: 'var(--primary)', color: 'var(--primary-ink)' }}
                  className="h-8 px-4 rounded-lg font-medium hover:brightness-95 disabled:opacity-60 cursor-pointer"
                >
                  Save
                </button>
              </div>
            </form>
          )}

          {activeAccountId && (
            <div className="p-4 space-y-2.5">
              <div className="flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="text-[13px] font-medium">Semantic Search</div>
                  <div className="text-xs" style={{ color: 'var(--ink-3)' }}>
                    {!orgConfigured
                      ? 'Optional — searches names, folders, dates, and tags'
                      : semStatus?.indexing
                        ? `Indexing (${semStatus.indexedFiles} / ${semStatus.totalFiles})...`
                        : semStatus && semStatus.indexedFiles > 0
                          ? `${semStatus.indexedFiles} / ${semStatus.totalFiles} indexed${semStatus.visualIndexed > 0 ? ` · ${semStatus.visualIndexed} photos` : ''}`
                          : 'Index files for natural search'}
                  </div>
                  {semStatus?.indexing && semStatus.statusMessage && (
                    <div className="text-[11px] mt-0.5 break-words" style={{ color: 'var(--ink-3)' }}>
                      {semStatus.statusMessage}
                    </div>
                  )}
                  {semStatus?.lastError && !semStatus.indexing && (
                    <div className="text-[11px] mt-0.5 break-words line-clamp-3" style={{ color: 'var(--error)' }}>
                      {semStatus.lastError}
                    </div>
                  )}
                </div>
                {orgConfigured && (
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      disabled={busy || Boolean(semStatus?.indexing)}
                      onClick={async () => {
                        if (!activeAccountId) return;
                        try {
                          await api.startSemanticReindex(activeAccountId, semVisual);
                          setSemStatus((prev) => (prev ? { ...prev, indexing: true, lastError: '' } : prev));
                          onToast('Indexing search in background');
                        } catch (err) {
                          onToast(err instanceof Error ? err.message : 'Failed to start indexing');
                        }
                      }}
                      style={{ background: 'var(--surface)', color: 'var(--ink)' }}
                      className="px-3 py-1.5 rounded-lg text-xs font-medium hover:opacity-85 disabled:opacity-50 cursor-pointer whitespace-nowrap"
                    >
                      {semStatus?.indexing ? 'Indexing...' : semStatus && semStatus.indexedFiles > 0 ? 'Update Index' : 'Index Now'}
                    </button>
                    {semStatus && semStatus.indexedFiles > 0 && !semStatus.indexing && (
                      <button
                        type="button"
                        title="Clear search index"
                        onClick={async () => {
                          if (!activeAccountId) return;
                          await api.clearSemanticIndex(activeAccountId);
                          setSemStatus((prev) => (prev ? { ...prev, indexedFiles: 0, visualIndexed: 0 } : prev));
                          onToast('Search index cleared');
                        }}
                        style={{ color: 'var(--error)' }}
                        className="h-8 w-8 rounded-full flex items-center justify-center hover:bg-red-500/10 cursor-pointer"
                      >
                        <Trash2 size={14} />
                      </button>
                    )}
                  </div>
                )}
              </div>

              {orgConfigured && (
                <label className="flex items-center justify-between gap-3 pt-1 text-xs cursor-pointer">
                  <span style={{ color: 'var(--ink-2)' }}>Include photo descriptions (uses small thumbnails)</span>
                  <input
                    type="checkbox"
                    checked={semVisual}
                    onChange={(e) => setSemVisual(e.target.checked)}
                    className="accent-blue-600 w-4 h-4 shrink-0"
                  />
                </label>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );

  const storageDeck = (
    <div className="space-y-5">
      <div className="space-y-2">
        <div className="px-1 flex items-center justify-between">
          <span className="text-xs font-medium" style={{ color: 'var(--ink-3)' }}>
            Connected Accounts
          </span>
          <span className="mono text-[11px]" style={{ color: 'var(--ink-3)' }}>
            sync: {authStatus.syncMode}
          </span>
        </div>

        <div style={{ background: 'var(--card)' }} className="rounded-2xl b-all overflow-hidden divide-y divide-[var(--border)]">
          {accounts.map((acc) => {
            const active = acc.id === activeAccountId;
            const pct = acc.storageLimit > 0 ? Math.min(100, (acc.storageUsed / acc.storageLimit) * 100) : 0;
            return (
              <div key={acc.id} className="p-4 flex items-center justify-between gap-3">
                <button
                  type="button"
                  onClick={() => onSelectAccount(acc.id)}
                  className="flex items-center gap-3 min-w-0 flex-1 text-left cursor-pointer"
                >
                  <div
                    className="w-9 h-9 rounded-full flex items-center justify-center shrink-0 text-xs font-semibold"
                    style={{
                      background: active ? 'var(--primary)' : 'var(--surface)',
                      color: active ? 'var(--primary-ink)' : 'var(--ink-2)',
                    }}
                  >
                    {active ? <Check size={16} /> : acc.email.slice(0, 1).toUpperCase()}
                  </div>
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex items-center gap-2">
                      <span className="text-[13px] font-medium truncate">{acc.email}</span>
                      {active && (
                        <span
                          className="text-[10px] px-1.5 py-0.5 rounded-md font-medium shrink-0"
                          style={{ background: 'var(--primary-soft)', color: 'var(--primary)' }}
                        >
                          Active
                        </span>
                      )}
                    </div>
                    <div className="text-xs mono" style={{ color: 'var(--ink-3)' }}>
                      {acc.indexedCount} items · {formatBytes(acc.storageUsed)} / {formatBytes(acc.storageLimit)} ·{' '}
                      {formatRelative(acc.lastDeltaSyncAt)}
                    </div>
                    <div className="w-full max-w-xs h-1 rounded-full overflow-hidden" style={{ background: 'var(--surface)' }}>
                      <div className="h-full rounded-full" style={{ width: `${pct}%`, background: 'var(--primary)' }} />
                    </div>
                  </div>
                </button>

                <div className="flex items-center gap-1.5 shrink-0">
                  {active && (
                    <button
                      type="button"
                      title="Sync now"
                      onClick={() => onSyncNow(false)}
                      style={{ background: 'var(--surface)', color: 'var(--ink)' }}
                      className="h-8 w-8 rounded-full flex items-center justify-center hover:opacity-80 cursor-pointer"
                    >
                      <RefreshCw size={14} className={acc.syncStatus === 'syncing' ? 'animate-spin' : ''} />
                    </button>
                  )}
                  <button
                    type="button"
                    title="Disconnect account"
                    onClick={() =>
                      setConfirmAction({
                        title: 'Disconnect account?',
                        message: `Remove ${acc.email} from LVN Cloud? Your Drive files stay safe.`,
                        confirmLabel: 'Disconnect',
                        run: () => handleRemoveAccount(acc.id),
                      })
                    }
                    style={{ color: 'var(--error)' }}
                    className="h-8 w-8 rounded-full flex items-center justify-center hover:bg-red-500/10 cursor-pointer"
                  >
                    <Trash2 size={14} />
                  </button>
                </div>
              </div>
            );
          })}

          {authStatus.googleOAuthConfigured && (
            <a
              href="/api/accounts/connect/google"
              style={{ color: 'var(--primary)' }}
              className="p-4 flex items-center gap-2.5 text-[13px] font-medium hover:bg-[var(--hover)] transition-colors"
            >
              <Plus size={16} />
              <span>Add Google Drive Account</span>
            </a>
          )}
        </div>
      </div>

      {activeAccountId && webdav && (
        <div className="space-y-2">
          <div className="px-1 text-xs font-medium" style={{ color: 'var(--ink-3)' }}>
            Finder Mount (WebDAV)
          </div>
          <div style={{ background: 'var(--card)' }} className="rounded-2xl b-all overflow-hidden divide-y divide-[var(--border)]">
            <div className="p-4 flex items-center justify-between gap-3">
              <div className="min-w-0">
                <div className="text-[13px] font-medium">macOS Finder &amp; Explorer</div>
                <div className="text-xs" style={{ color: 'var(--ink-3)' }}>
                  {webdav.enabled
                    ? webdav.lastUsedAt
                      ? `Last mounted ${formatRelative(webdav.lastUsedAt)}`
                      : 'Ready — press ⌘K in Finder to connect'
                    : 'Mount Drive in Finder'}
                </div>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                {webdav.enabled ? (
                  <>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() =>
                        setConfirmAction({
                          title: 'New WebDAV password?',
                          message: 'Connected Finder sessions will need the new password.',
                          confirmLabel: 'Regenerate',
                          run: handleGenerateWebDAV,
                        })
                      }
                      style={{ background: 'var(--surface)', color: 'var(--ink)' }}
                      className="px-3 py-1.5 rounded-lg text-xs font-medium hover:opacity-80 cursor-pointer"
                    >
                      New Password
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() =>
                        setConfirmAction({
                          title: 'Disable WebDAV?',
                          message: 'Finder will no longer be able to mount this Drive.',
                          confirmLabel: 'Disable',
                          run: handleDisableWebDAV,
                        })
                      }
                      style={{ color: 'var(--error)' }}
                      className="h-8 w-8 rounded-full flex items-center justify-center hover:bg-red-500/10 cursor-pointer"
                      title="Disable WebDAV"
                    >
                      <Trash2 size={14} />
                    </button>
                  </>
                ) : (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleGenerateWebDAV()}
                    style={{ background: 'var(--primary)', color: 'var(--primary-ink)' }}
                    className="px-3.5 py-1.5 rounded-lg text-xs font-medium hover:brightness-95 cursor-pointer"
                  >
                    Enable
                  </button>
                )}
              </div>
            </div>

            {webdav.enabled && (
              <div className="p-4 space-y-2.5 text-xs" style={{ background: 'var(--bg)' }}>
                <div className="flex items-center justify-between gap-2">
                  <span style={{ color: 'var(--ink-3)' }}>Server URL</span>
                  <button
                    type="button"
                    onClick={() => {
                      navigator.clipboard?.writeText(webdav.url).catch(() => {});
                      onToast('Server URL copied');
                    }}
                    className="mono font-medium inline-flex items-center gap-1.5 hover:opacity-80 cursor-pointer truncate"
                    style={{ color: 'var(--primary)' }}
                  >
                    <span className="truncate">{webdav.url}</span>
                    <Copy size={12} className="shrink-0" />
                  </button>
                </div>

                <div className="flex items-center justify-between gap-2">
                  <span style={{ color: 'var(--ink-3)' }}>Username</span>
                  <button
                    type="button"
                    onClick={() => {
                      navigator.clipboard?.writeText(webdav.username).catch(() => {});
                      onToast('Username copied');
                    }}
                    className="mono font-medium inline-flex items-center gap-1.5 hover:opacity-80 cursor-pointer truncate"
                  >
                    <span className="truncate">{webdav.username}</span>
                    <Copy size={12} className="shrink-0" style={{ color: 'var(--ink-3)' }} />
                  </button>
                </div>

                {webdavPassword && (
                  <div className="pt-2 b-t flex items-center justify-between gap-2">
                    <span style={{ color: 'var(--ink-3)' }}>Password (shown once)</span>
                    <button
                      type="button"
                      onClick={() => {
                        navigator.clipboard?.writeText(webdavPassword).catch(() => {});
                        onToast('Password copied');
                      }}
                      className="mono font-semibold inline-flex items-center gap-1.5 hover:opacity-80 cursor-pointer"
                      style={{ color: 'var(--success)' }}
                    >
                      <span>{webdavPassword}</span>
                      <Copy size={12} className="shrink-0" />
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      )}

      {activeAccountId && shortcut && (
        <div className="space-y-2">
          <div className="px-1 text-xs font-medium" style={{ color: 'var(--ink-3)' }}>
            iPhone Share Sheet (Shortcuts)
          </div>
          <div style={{ background: 'var(--card)' }} className="rounded-2xl b-all overflow-hidden divide-y divide-[var(--border)]">
            <div className="p-4 flex items-center justify-between gap-3">
              <div className="min-w-0">
                <div className="text-[13px] font-medium">Save to LVN Cloud</div>
                <div className="text-xs" style={{ color: 'var(--ink-3)' }}>
                  {shortcut.enabled
                    ? `${shortcut.folderName || 'Camera Roll'}${shortcut.uploadCount > 0 ? ` · ${shortcut.uploadCount} uploaded` : ''}${shortcut.lastUsedAt ? ` · ${formatRelative(shortcut.lastUsedAt)}` : ' · Ready'}`
                    : 'Upload directly from iPhone Photos & Files'}
                </div>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                {shortcut.enabled ? (
                  <>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() =>
                        setConfirmAction({
                          title: 'New Shortcut token?',
                          message: 'Your existing Apple Shortcut will need the new Bearer token.',
                          confirmLabel: 'Regenerate',
                          run: handleGenerateShortcut,
                        })
                      }
                      style={{ background: 'var(--surface)', color: 'var(--ink)' }}
                      className="px-3 py-1.5 rounded-lg text-xs font-medium hover:opacity-80 cursor-pointer"
                    >
                      New Token
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() =>
                        setConfirmAction({
                          title: 'Disable Share Sheet upload?',
                          message: 'Existing shortcut tokens will stop working immediately.',
                          confirmLabel: 'Disable',
                          run: handleDisableShortcut,
                        })
                      }
                      style={{ color: 'var(--error)' }}
                      className="h-8 w-8 rounded-full flex items-center justify-center hover:bg-red-500/10 cursor-pointer"
                      title="Disable Shortcut upload"
                    >
                      <Trash2 size={14} />
                    </button>
                  </>
                ) : (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleGenerateShortcut()}
                    style={{ background: 'var(--primary)', color: 'var(--primary-ink)' }}
                    className="px-3.5 py-1.5 rounded-lg text-xs font-medium hover:brightness-95 cursor-pointer"
                  >
                    Enable
                  </button>
                )}
              </div>
            </div>

            {shortcut.enabled && (
              <div className="p-4 space-y-3 text-xs" style={{ background: 'var(--bg)' }}>
                <div className="flex items-center justify-between gap-3">
                  <span style={{ color: 'var(--ink-3)' }}>Save to Folder</span>
                  <select
                    value={
                      shortcut.folderId === 'root'
                        ? '__root__'
                        : shortcut.folderId && shortcutFolders.some((f) => f.id === shortcut.folderId)
                          ? shortcut.folderId
                          : '__auto__'
                    }
                    onChange={(e) => void handleChangeShortcutFolder(e.target.value)}
                    style={{ background: 'var(--card)', color: 'var(--ink)' }}
                    className="h-8 px-2.5 rounded-lg b-all text-xs max-w-[200px] focus:outline-none focus:border-[var(--primary)]"
                  >
                    <option value="__auto__">Camera Roll (Auto)</option>
                    <option value="__root__">My Drive (Root)</option>
                    {shortcutFolders.map((f) => (
                      <option key={f.id} value={f.id}>
                        {f.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="flex items-center justify-between gap-2">
                  <span style={{ color: 'var(--ink-3)' }}>Upload URL</span>
                  <button
                    type="button"
                    onClick={() => {
                      navigator.clipboard?.writeText(shortcut.endpointUrl).catch(() => {});
                      onToast('Upload URL copied');
                    }}
                    className="mono font-medium inline-flex items-center gap-1.5 hover:opacity-80 cursor-pointer truncate"
                    style={{ color: 'var(--primary)' }}
                  >
                    <span className="truncate">{shortcut.endpointUrl}</span>
                    <Copy size={12} className="shrink-0" />
                  </button>
                </div>

                {shortcutToken && (
                  <div className="pt-2 b-t flex items-center justify-between gap-2">
                    <span style={{ color: 'var(--ink-3)' }}>Authorization (shown once)</span>
                    <button
                      type="button"
                      onClick={() => {
                        navigator.clipboard?.writeText(`Bearer ${shortcutToken}`).catch(() => {});
                        onToast('Bearer token copied');
                      }}
                      className="mono font-semibold inline-flex items-center gap-1.5 hover:opacity-80 cursor-pointer truncate"
                      style={{ color: 'var(--success)' }}
                    >
                      <span className="truncate">Bearer {shortcutToken.slice(0, 14)}...</span>
                      <Copy size={12} className="shrink-0" />
                    </button>
                  </div>
                )}

                <div className="pt-2.5 b-t space-y-1.5 leading-relaxed" style={{ color: 'var(--ink-2)' }}>
                  <div className="font-medium" style={{ color: 'var(--ink)' }}>
                    iPhone Shortcuts Setup (once)
                  </div>
                  <div>1. Open Apple Shortcuts → tap + → name it Save to LVN Cloud → tap (i) → turn on Show in Share Sheet.</div>
                  <div>2. Add Repeat with Each (Shortcut Input), then add Get Contents of URL inside it.</div>
                  <div>3. Set URL above, Method POST, Header Authorization = Bearer token, Header X-Filename = Repeat Item (Name), Request Body = File (Repeat Item).</div>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {activeAccountId && (
        <div className="space-y-2">
          <div className="px-1 flex items-center justify-between">
            <span className="text-xs font-medium" style={{ color: 'var(--ink-3)' }}>
              Offline Files on This Device
            </span>
            {offlineItems.length > 0 && (
              <span className="mono text-[11px]" style={{ color: 'var(--ink-3)' }}>
                {offlineItems.length} · {formatBytes(getOfflineTotalBytes())}
              </span>
            )}
          </div>
          <div style={{ background: 'var(--card)' }} className="rounded-2xl b-all overflow-hidden divide-y divide-[var(--border)]">
            {offlineItems.length === 0 ? (
              <div className="p-4 flex items-center gap-3 text-xs" style={{ color: 'var(--ink-3)' }}>
                <CloudDownload size={16} className="shrink-0" />
                <span>Pin important files from Details to open them without internet.</span>
              </div>
            ) : (
              <>
                {offlineItems.slice(0, 8).map((item) => (
                  <div key={item.id} className="px-4 py-2.5 flex items-center justify-between gap-2 text-xs">
                    <div className="min-w-0">
                      <div className="font-medium truncate">{item.name}</div>
                      <div className="mono text-[11px]" style={{ color: 'var(--ink-3)' }}>
                        {formatBytes(item.size)}
                      </div>
                    </div>
                    <button
                      type="button"
                      title="Remove offline copy"
                      onClick={() => void unpinFileOffline(item.accountId, item.id)}
                      style={{ color: 'var(--ink-3)' }}
                      className="p-1.5 rounded-full hover:bg-[var(--hover)] cursor-pointer shrink-0"
                    >
                      <Trash2 size={13} />
                    </button>
                  </div>
                ))}
                <button
                  type="button"
                  onClick={() => {
                    void clearOfflineVault();
                    onToast('Offline files cleared');
                  }}
                  style={{ color: 'var(--error)' }}
                  className="w-full px-4 py-2.5 text-left text-xs font-medium hover:bg-red-500/5 cursor-pointer"
                >
                  Clear All Offline Files
                </button>
              </>
            )}
          </div>
        </div>
      )}

      {activeAccountId && (
        <div className="space-y-2">
          <div className="px-1 text-xs font-medium" style={{ color: 'var(--ink-3)' }}>
            Maintenance
          </div>
          <div style={{ background: 'var(--card)' }} className="rounded-2xl b-all overflow-hidden divide-y divide-[var(--border)]">
            <div className="p-4 flex items-center justify-between gap-3">
              <div>
                <div className="text-[13px] font-medium">Auto-Clean Trash (30 Days)</div>
                <div className="text-xs" style={{ color: 'var(--ink-3)' }}>
                  Permanently remove trashed items older than 30 days
                </div>
              </div>
              <input
                type="checkbox"
                checked={Boolean(
                  accounts.find((a) => a.id === activeAccountId)?.autoCleanTrashDays
                )}
                onChange={async (e) => {
                  const days = e.target.checked ? 30 : 0;
                  try {
                    await api.updateAutoCleanTrash(activeAccountId, days);
                    onAccountsChanged();
                    onToast(days > 0 ? 'Auto-clean Trash enabled (30 days)' : 'Auto-clean Trash disabled');
                  } catch (err) {
                    onToast(err instanceof Error ? err.message : 'Failed to update');
                  }
                }}
                className="accent-blue-600 w-4 h-4 shrink-0 cursor-pointer"
              />
            </div>

            <button
              type="button"
              onClick={() => onSyncNow(true)}
              className="w-full p-4 flex items-center justify-between text-left hover:bg-[var(--hover)] transition-colors cursor-pointer"
            >
              <div>
                <div className="text-[13px] font-medium">Rebuild Index</div>
                <div className="text-xs" style={{ color: 'var(--ink-3)' }}>
                  Refresh all files and permissions
                </div>
              </div>
              <RefreshCw size={15} style={{ color: 'var(--ink-3)' }} />
            </button>
          </div>
        </div>
      )}
    </div>
  );

  const securityDeck = (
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
        <div className="px-1 text-xs font-medium" style={{ color: 'var(--ink-3)' }}>
          Active Devices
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
    </div>
  );

  return (
    <div className="min-h-[100svh] md:h-full flex flex-col md:overflow-hidden" style={{ background: 'var(--bg)' }}>
      <header
        style={{ background: 'var(--bg)' }}
        className="sticky top-0 z-20 md:static shrink-0 b-b px-4 sm:px-6 pt-safe-sidebar"
      >
        <div className="pb-3 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={onBack}
              style={{ background: 'var(--surface)', color: 'var(--ink)' }}
              className="h-8 px-3 rounded-full text-xs font-medium inline-flex items-center gap-1.5 hover:opacity-80 cursor-pointer whitespace-nowrap"
            >
              <ArrowLeft size={14} />
              <span>Back</span>
            </button>
            <h1 className="text-sm font-semibold m-0">Settings</h1>
          </div>
          <div className="flex items-center gap-2 text-xs" style={{ color: 'var(--ink-3)' }}>
            <Cloud size={14} style={{ color: 'var(--primary)' }} />
            <span className="hidden sm:inline">{authStatus.owner?.email}</span>
          </div>
        </div>

        <nav aria-label="Settings Tabs" className="md:hidden pb-2.5 -mx-4 px-4 flex items-center gap-1.5 overflow-x-auto no-scrollbar">
          {tabs.map(({ id, label, icon: Icon }) => {
            const active = activeTab === id;
            return (
              <button
                key={id}
                type="button"
                onClick={() => {
                  hapticTap();
                  onTabChange(id);
                }}
                style={
                  active
                    ? { background: 'var(--primary)', color: 'var(--primary-ink)', borderColor: 'var(--primary)' }
                    : { background: 'var(--card)', color: 'var(--ink-2)', borderColor: 'var(--border)' }
                }
                className="h-8.5 px-3.5 rounded-full border text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 active:scale-95 transition-all cursor-pointer"
              >
                <Icon size={14} />
                <span>{label}</span>
              </button>
            );
          })}
        </nav>
      </header>

      <div className="flex-1 md:overflow-y-auto">
        <div className="max-w-4xl mx-auto px-4 sm:px-6 pt-5 pb-safe-sheet">
          <div className="grid grid-cols-1 md:grid-cols-[230px_1fr] gap-6 items-start">
            <aside
              style={{ background: 'var(--card)' }}
              className="hidden md:block rounded-2xl b-all p-2 space-y-1 sticky top-6"
            >
              {tabs.map(({ id, label, desc, icon: Icon }) => {
                const active = activeTab === id;
                return (
                  <button
                    key={id}
                    type="button"
                    onClick={() => onTabChange(id)}
                    style={
                      active
                        ? { background: 'var(--primary-soft)', color: 'var(--primary)' }
                        : { color: 'var(--ink)' }
                    }
                    className="w-full px-3 py-2.5 rounded-xl flex items-center gap-3 text-left transition-colors hover:bg-[var(--surface)] cursor-pointer"
                  >
                    <Icon size={17} className="shrink-0" />
                    <div className="min-w-0">
                      <div className="text-[13px] font-medium leading-tight">{label}</div>
                      <div
                        className="text-[11px] truncate mt-0.5"
                        style={{ color: active ? 'var(--primary)' : 'var(--ink-3)', opacity: active ? 0.85 : 1 }}
                      >
                        {desc}
                      </div>
                    </div>
                  </button>
                );
              })}
            </aside>

            <div>
              {activeTab === 'general' && preferencesDeck}
              {activeTab === 'storage' && storageDeck}
              {activeTab === 'family' && <FamilyAccessDeck activeAccountId={activeAccountId} onToast={onToast} />}
              {activeTab === 'security' && securityDeck}
            </div>
          </div>
        </div>
      </div>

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
