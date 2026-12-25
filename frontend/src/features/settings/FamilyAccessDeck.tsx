import { useEffect, useState } from 'react';
import { Copy, KeyRound, Plus, RefreshCw, Trash2, Users } from 'lucide-react';
import { api } from '../../lib/api';
import { formatRelative } from '../../lib/format';
import type { FileRecord, MemberProfile } from '../../lib/types';
import { ConfirmDialog } from '../../ui/ConfirmDialog';

const PASS_WORDS = [
  'amber', 'breeze', 'cedar', 'cloud', 'coral', 'dawn', 'ember', 'fern',
  'grove', 'harbor', 'ivory', 'jade', 'lagoon', 'linen', 'lotus', 'lunar',
  'mango', 'meadow', 'mist', 'olive', 'opal', 'peach', 'pebble', 'petal',
  'pine', 'prism', 'river', 'sage', 'satin', 'shell', 'sky', 'solar',
  'spruce', 'star', 'stone', 'sunset', 'velvet', 'willow',
];

function generatePassphrase(): string {
  const buf = new Uint32Array(4);
  crypto.getRandomValues(buf);
  return Array.from(buf, (n) => PASS_WORDS[n % PASS_WORDS.length]).join('-');
}

interface FamilyAccessDeckProps {
  activeAccountId: number | null;
  onToast: (msg: string) => void;
}

export function FamilyAccessDeck({ activeAccountId, onToast }: FamilyAccessDeckProps) {
  const [members, setMembers] = useState<MemberProfile[]>([]);
  const [folders, setFolders] = useState<FileRecord[]>([]);
  const [adding, setAdding] = useState(false);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);

  const [displayName, setDisplayName] = useState('');
  const [homeFolderId, setHomeFolderId] = useState('new');
  const [newFolderName, setNewFolderName] = useState('');
  const [accessMode, setAccessMode] = useState<'sandbox' | 'readonly'>('sandbox');
  const [canTrashOwn, setCanTrashOwn] = useState(true);
  const [passphrase, setPassphrase] = useState('');
  const [lastCreatedPhrase, setLastCreatedPhrase] = useState<{ name: string; phrase: string } | null>(null);
  const [removeTarget, setRemoveTarget] = useState<MemberProfile | null>(null);

  const loadMembers = () => {
    api
      .listMembers()
      .then((res) => setMembers(res.members))
      .catch(() => {});
  };

  useEffect(() => {
    loadMembers();
  }, []);

  useEffect(() => {
    if (!activeAccountId || (!adding && !editingId)) return;
    api
      .listFolders(activeAccountId)
      .then((res) => setFolders(res.folders))
      .catch(() => {});
  }, [activeAccountId, adding, editingId]);

  function openAddForm() {
    setEditingId(null);
    setDisplayName('');
    setHomeFolderId('new');
    setNewFolderName('');
    setAccessMode('sandbox');
    setCanTrashOwn(true);
    setPassphrase(generatePassphrase());
    setAdding(true);
  }

  function openEditForm(m: MemberProfile) {
    setAdding(false);
    setEditingId(m.id);
    setDisplayName(m.displayName);
    setHomeFolderId(m.homeFolderId);
    setNewFolderName('');
    setAccessMode(m.accessMode);
    setCanTrashOwn(m.canTrashOwn);
    setPassphrase('');
  }

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    if (!displayName.trim()) {
      onToast('Name is required');
      return;
    }
    setBusy(true);
    try {
      if (editingId) {
        const updated = await api.updateMember(editingId, {
          displayName: displayName.trim(),
          homeFolderId: homeFolderId !== 'new' ? homeFolderId : undefined,
          accessMode,
          canTrashOwn,
          ...(passphrase.trim() ? { passphrase: passphrase.trim() } : {}),
        });
        setMembers((prev) => prev.map((m) => (m.id === updated.id ? updated : m)));
        if (passphrase.trim()) {
          setLastCreatedPhrase({ name: updated.displayName, phrase: passphrase.trim() });
        }
        setEditingId(null);
        onToast('Member updated');
      } else {
        if (!activeAccountId) {
          onToast('Connect Google Drive first');
          return;
        }
        if (passphrase.trim().length < 6) {
          onToast('Passphrase must be at least 6 characters');
          return;
        }
        const created = await api.createMember(activeAccountId, {
          displayName: displayName.trim(),
          homeFolderId: homeFolderId === 'new' ? '' : homeFolderId,
          newFolderName: homeFolderId === 'new' ? (newFolderName.trim() || displayName.trim()) : undefined,
          accessMode,
          canTrashOwn,
          passphrase: passphrase.trim(),
        });
        setMembers((prev) => [created, ...prev]);
        setLastCreatedPhrase({ name: created.displayName, phrase: passphrase.trim() });
        setAdding(false);
        onToast(`Added access for ${created.displayName}`);
      }
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to save member');
    } finally {
      setBusy(false);
    }
  }

  async function handleToggleActive(m: MemberProfile) {
    setBusy(true);
    try {
      const updated = await api.updateMember(m.id, { active: !m.active });
      setMembers((prev) => prev.map((x) => (x.id === updated.id ? updated : x)));
      onToast(updated.active ? `${m.displayName} enabled` : `${m.displayName} paused`);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to update');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-2">
      <div className="px-1 flex items-center justify-between">
        <span className="text-[11px] font-semibold uppercase tracking-wider" style={{ color: 'var(--ink-3)' }}>
          Family Access (Passphrase Roles)
        </span>
        {activeAccountId && !adding && (
          <button
            type="button"
            onClick={openAddForm}
            style={{ color: 'var(--primary)' }}
            className="text-xs font-medium inline-flex items-center gap-1 hover:underline cursor-pointer"
          >
            <Plus size={13} />
            <span>Add Member</span>
          </button>
        )}
      </div>

      <div style={{ background: 'var(--card)' }} className="rounded-2xl b-all overflow-hidden divide-y divide-[var(--border)]">
        {members.length === 0 && !adding && (
          <div className="p-4 flex items-center justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0">
              <div
                className="w-9 h-9 rounded-full flex items-center justify-center shrink-0"
                style={{ background: 'var(--primary-soft)', color: 'var(--primary)' }}
              >
                <Users size={16} />
              </div>
              <div className="min-w-0">
                <div className="text-[13px] font-medium">Share with Partner or Family</div>
                <div className="text-xs" style={{ color: 'var(--ink-3)' }}>
                  Create a separate passphrase locked to their own folder
                </div>
              </div>
            </div>
            {activeAccountId && (
              <button
                type="button"
                onClick={openAddForm}
                style={{ background: 'var(--primary)', color: 'var(--primary-ink)' }}
                className="px-3.5 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap cursor-pointer shrink-0"
              >
                Add
              </button>
            )}
          </div>
        )}

        {members.map((m) => (
          <div key={m.id} className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0">
              <div
                className="w-9 h-9 rounded-full flex items-center justify-center shrink-0 text-xs font-semibold"
                style={{
                  background: m.active ? 'var(--primary-soft)' : 'var(--surface)',
                  color: m.active ? 'var(--primary)' : 'var(--ink-3)',
                }}
              >
                {m.displayName.slice(0, 1).toUpperCase()}
              </div>
              <div className="min-w-0 space-y-0.5">
                <div className="flex items-center gap-1.5 flex-wrap">
                  <span className="text-[13px] font-medium truncate">{m.displayName}</span>
                  <span
                    className="text-[10px] px-1.5 py-0.5 rounded-full font-medium"
                    style={{
                      background: m.active ? 'var(--surface)' : 'rgba(255,69,58,0.12)',
                      color: m.active ? 'var(--ink-2)' : 'var(--error)',
                    }}
                  >
                    {!m.active ? 'Paused' : m.accessMode === 'sandbox' ? 'Own Folder Only' : 'Read-Only Elsewhere'}
                  </span>
                </div>
                <div className="text-xs truncate" style={{ color: 'var(--ink-3)' }}>
                  Folder: {m.homeFolderName || m.homeFolderId} · {m.canTrashOwn ? 'Soft trash' : 'No delete'} ·{' '}
                  {m.lastLoginAt ? `Active ${formatRelative(m.lastLoginAt)}` : 'Never signed in'}
                </div>
              </div>
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                disabled={busy}
                onClick={() => openEditForm(m)}
                style={{ background: 'var(--surface)', color: 'var(--ink)' }}
                className="px-2.5 py-1.5 rounded-lg text-xs font-medium cursor-pointer"
              >
                Edit
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleToggleActive(m)}
                style={{ background: 'var(--surface)', color: 'var(--ink-2)' }}
                className="px-2.5 py-1.5 rounded-lg text-xs font-medium cursor-pointer"
              >
                {m.active ? 'Pause' : 'Enable'}
              </button>
              <button
                type="button"
                disabled={busy}
                title="Remove member"
                onClick={() => setRemoveTarget(m)}
                style={{ color: 'var(--error)' }}
                className="h-8 w-8 rounded-full flex items-center justify-center hover:bg-red-500/10 cursor-pointer"
              >
                <Trash2 size={14} />
              </button>
            </div>
          </div>
        ))}

        {lastCreatedPhrase && (
          <div className="p-4 space-y-2 text-xs" style={{ background: 'var(--bg)' }}>
            <div className="flex items-center justify-between gap-2">
              <span className="font-medium inline-flex items-center gap-1.5">
                <KeyRound size={13} style={{ color: 'var(--primary)' }} />
                <span>Passphrase for {lastCreatedPhrase.name} (shown once):</span>
              </span>
              <button
                type="button"
                onClick={() => {
                  navigator.clipboard?.writeText(lastCreatedPhrase.phrase).catch(() => {});
                  onToast('Passphrase copied');
                }}
                style={{ color: 'var(--primary)' }}
                className="inline-flex items-center gap-1 font-medium hover:underline cursor-pointer shrink-0"
              >
                <Copy size={12} />
                <span>Copy</span>
              </button>
            </div>
            <div
              style={{ background: 'var(--card)', color: 'var(--ink)' }}
              className="px-3 py-2 rounded-xl b-all mono font-semibold selectable"
            >
              {lastCreatedPhrase.phrase}
            </div>
          </div>
        )}

        {(adding || editingId !== null) && (
          <form onSubmit={handleSave} className="p-4 space-y-3 text-xs" style={{ background: 'var(--bg)' }}>
            <div className="font-semibold text-[13px]">
              {editingId ? 'Edit Member Access' : 'New Member Passphrase'}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <div className="space-y-1">
                <label style={{ color: 'var(--ink-2)' }}>Display Name</label>
                <input
                  type="text"
                  required
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                  placeholder="e.g. Istri"
                  style={{ background: 'var(--card)', color: 'var(--ink)' }}
                  className="w-full h-9 px-3 rounded-xl b-all focus:outline-none focus:border-[var(--primary)]"
                />
              </div>

              <div className="space-y-1">
                <label style={{ color: 'var(--ink-2)' }}>Home Folder</label>
                <select
                  value={homeFolderId}
                  onChange={(e) => setHomeFolderId(e.target.value)}
                  style={{ background: 'var(--card)', color: 'var(--ink)' }}
                  className="w-full h-9 px-3 rounded-xl b-all focus:outline-none cursor-pointer"
                >
                  {!editingId && <option value="new">+ Create New Folder in My Drive</option>}
                  {folders.map((fl) => (
                    <option key={fl.id} value={fl.id}>
                      {fl.name}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {!editingId && homeFolderId === 'new' && (
              <div className="space-y-1">
                <label style={{ color: 'var(--ink-2)' }}>New Folder Name (optional)</label>
                <input
                  type="text"
                  value={newFolderName}
                  onChange={(e) => setNewFolderName(e.target.value)}
                  placeholder={displayName.trim() || 'Folder name'}
                  style={{ background: 'var(--card)', color: 'var(--ink)' }}
                  className="w-full h-9 px-3 rounded-xl b-all focus:outline-none focus:border-[var(--primary)]"
                />
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <div className="space-y-1">
                <label style={{ color: 'var(--ink-2)' }}>Folder Visibility</label>
                <select
                  value={accessMode}
                  onChange={(e) => setAccessMode(e.target.value as 'sandbox' | 'readonly')}
                  style={{ background: 'var(--card)', color: 'var(--ink)' }}
                  className="w-full h-9 px-3 rounded-xl b-all focus:outline-none cursor-pointer"
                >
                  <option value="sandbox">Own Folder Only (Strict Sandbox)</option>
                  <option value="readonly">Read-Only Elsewhere</option>
                </select>
              </div>

              <div className="space-y-1">
                <label style={{ color: 'var(--ink-2)' }}>
                  {editingId ? 'New Passphrase (leave blank to keep)' : 'Passphrase (min 6 chars)'}
                </label>
                <div className="flex gap-1.5">
                  <input
                    type="text"
                    required={!editingId}
                    value={passphrase}
                    onChange={(e) => setPassphrase(e.target.value)}
                    placeholder={editingId ? 'Unchanged' : 'Enter or generate passphrase'}
                    style={{ background: 'var(--card)', color: 'var(--ink)' }}
                    className="flex-1 h-9 px-3 rounded-xl b-all mono focus:outline-none focus:border-[var(--primary)]"
                  />
                  <button
                    type="button"
                    title="Generate passphrase"
                    onClick={() => setPassphrase(generatePassphrase())}
                    style={{ background: 'var(--card)', color: 'var(--ink-2)' }}
                    className="h-9 w-9 rounded-xl b-all flex items-center justify-center shrink-0 cursor-pointer"
                  >
                    <RefreshCw size={13} />
                  </button>
                </div>
              </div>
            </div>

            <label className="flex items-center justify-between gap-3 pt-1 cursor-pointer">
              <div>
                <div className="font-medium">Allow Move to Trash inside own folder</div>
                <div style={{ color: 'var(--ink-3)' }}>
                  Permanent delete and Empty Trash always remain Owner-only
                </div>
              </div>
              <input
                type="checkbox"
                checked={canTrashOwn}
                onChange={(e) => setCanTrashOwn(e.target.checked)}
                className="accent-blue-600 w-4 h-4 shrink-0"
              />
            </label>

            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => {
                  setAdding(false);
                  setEditingId(null);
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
                {busy ? 'Saving...' : editingId ? 'Save' : 'Create Access'}
              </button>
            </div>
          </form>
        )}
      </div>

      <ConfirmDialog
        open={Boolean(removeTarget)}
        title="Remove member access?"
        message={`${removeTarget?.displayName || ''} will immediately lose access. Their folder and files stay safe.`}
        confirmLabel="Remove"
        onClose={() => setRemoveTarget(null)}
        onConfirm={async () => {
          if (!removeTarget) return;
          await api.deleteMember(removeTarget.id);
          setMembers((prev) => prev.filter((x) => x.id !== removeTarget.id));
          onToast(`Removed ${removeTarget.displayName}`);
        }}
      />
    </div>
  );
}
