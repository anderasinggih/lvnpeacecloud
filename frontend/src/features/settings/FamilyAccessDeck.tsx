import { useEffect, useMemo, useState } from 'react';
import { Check, Copy, Eye, Folder, FolderPlus, KeyRound, Lock, Plus, RefreshCw, Search, Trash2, Users } from 'lucide-react';
import { api } from '../../lib/api';
import { formatRelative } from '../../lib/format';
import { hapticTap } from '../../lib/haptics';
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
  const [formOpen, setFormOpen] = useState(false);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);

  const [displayName, setDisplayName] = useState('');
  const [passphrase, setPassphrase] = useState('');
  const [accessMode, setAccessMode] = useState<'readonly' | 'sandbox'>('readonly');
  const [sandboxFolderId, setSandboxFolderId] = useState('new');
  const [newFolderName, setNewFolderName] = useState('');
  const [writableIds, setWritableIds] = useState<string[]>([]);
  const [folderFilter, setFolderFilter] = useState('');
  const [canTrashOwn, setCanTrashOwn] = useState(true);

  const [lastCreatedPhrase, setLastCreatedPhrase] = useState<{ name: string; phrase: string } | null>(null);
  const [removeTarget, setRemoveTarget] = useState<MemberProfile | null>(null);

  useEffect(() => {
    api
      .listMembers()
      .then((res) => setMembers(res.members))
      .catch(() => {});
  }, []);

  useEffect(() => {
    if (!activeAccountId || !formOpen) return;
    api
      .listFolders(activeAccountId)
      .then((res) => setFolders(res.folders))
      .catch(() => {});
  }, [activeAccountId, formOpen]);

  const filteredFolders = useMemo(() => {
    const q = folderFilter.trim().toLowerCase();
    const list = folders.filter((f) => !f.protected);
    if (!q) return list;
    return list.filter((f) => f.name.toLowerCase().includes(q));
  }, [folders, folderFilter]);

  function openAddForm() {
    hapticTap();
    setEditingId(null);
    setDisplayName('');
    setPassphrase(generatePassphrase());
    setAccessMode('readonly');
    setSandboxFolderId('new');
    setNewFolderName('');
    setWritableIds([]);
    setFolderFilter('');
    setCanTrashOwn(true);
    setFormOpen(true);
  }

  function openEditForm(m: MemberProfile) {
    hapticTap();
    setEditingId(m.id);
    setDisplayName(m.displayName);
    setPassphrase('');
    setAccessMode(m.accessMode);
    setSandboxFolderId(m.homeFolderId || 'new');
    setNewFolderName('');
    setWritableIds(m.writableFolderIds || (m.homeFolderId ? [m.homeFolderId] : []));
    setFolderFilter('');
    setCanTrashOwn(m.canTrashOwn);
    setFormOpen(true);
  }

  function closeForm() {
    setFormOpen(false);
    setEditingId(null);
  }

  function toggleWritableFolder(id: string) {
    hapticTap();
    setWritableIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  }

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    const cleanName = displayName.trim();
    if (!cleanName) {
      onToast('Name is required');
      return;
    }
    setBusy(true);
    try {
      if (editingId) {
        const updated = await api.updateMember(editingId, {
          displayName: cleanName,
          accessMode,
          homeFolderId: accessMode === 'sandbox' ? sandboxFolderId : undefined,
          newFolderName: newFolderName.trim() || undefined,
          writableFolderIds: accessMode === 'readonly' ? writableIds : undefined,
          canTrashOwn,
          ...(passphrase.trim() ? { passphrase: passphrase.trim() } : {}),
        });
        setMembers((prev) => prev.map((m) => (m.id === updated.id ? updated : m)));
        if (passphrase.trim()) {
          setLastCreatedPhrase({ name: updated.displayName, phrase: passphrase.trim() });
        }
        closeForm();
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
          displayName: cleanName,
          accessMode,
          homeFolderId: accessMode === 'sandbox' ? (sandboxFolderId === 'new' ? '' : sandboxFolderId) : '',
          newFolderName:
            accessMode === 'sandbox'
              ? sandboxFolderId === 'new'
                ? newFolderName.trim() || cleanName
                : undefined
              : newFolderName.trim() || undefined,
          writableFolderIds: accessMode === 'readonly' ? writableIds : undefined,
          canTrashOwn,
          passphrase: passphrase.trim(),
        });
        setMembers((prev) => [created, ...prev]);
        setLastCreatedPhrase({ name: created.displayName, phrase: passphrase.trim() });
        closeForm();
        onToast(`Added ${created.displayName}`);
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
    <div className="space-y-5">
      {lastCreatedPhrase && (
        <div style={{ background: 'var(--card)' }} className="rounded-2xl b-all p-4 space-y-2.5 text-xs">
          <div className="flex items-center justify-between gap-2">
            <span className="font-semibold inline-flex items-center gap-1.5">
              <KeyRound size={14} style={{ color: 'var(--primary)' }} />
              <span>Passphrase for {lastCreatedPhrase.name}</span>
            </span>
            <button
              type="button"
              onClick={() => {
                hapticTap();
                navigator.clipboard?.writeText(lastCreatedPhrase.phrase).catch(() => {});
                onToast('Passphrase copied');
              }}
              style={{ background: 'var(--primary)', color: 'var(--primary-ink)' }}
              className="px-2.5 py-1 rounded-lg inline-flex items-center gap-1 font-medium cursor-pointer"
            >
              <Copy size={12} />
              <span>Copy</span>
            </button>
          </div>
          <div
            style={{ background: 'var(--bg)', color: 'var(--ink)' }}
            className="px-3 py-2.5 rounded-xl b-all mono font-semibold selectable text-[13px]"
          >
            {lastCreatedPhrase.phrase}
          </div>
          <div style={{ color: 'var(--ink-3)' }}>
            Shown once. Send this passphrase to {lastCreatedPhrase.name} to sign in on the unlock screen.
          </div>
        </div>
      )}

      {formOpen ? (
        <form
          onSubmit={handleSave}
          style={{ background: 'var(--card)' }}
          className="rounded-2xl b-all overflow-hidden divide-y divide-[var(--border)]"
        >
          <div className="p-4 flex items-center justify-between gap-2">
            <div>
              <div className="text-[14px] font-semibold">
                {editingId ? 'Edit Family Member' : 'Add Family Member'}
              </div>
              <div className="text-xs" style={{ color: 'var(--ink-3)' }}>
                Signs in with their own passphrase on the same login screen
              </div>
            </div>
            <button
              type="button"
              onClick={closeForm}
              style={{ background: 'var(--surface)', color: 'var(--ink-2)' }}
              className="h-8 px-3 rounded-lg text-xs font-medium cursor-pointer"
            >
              Cancel
            </button>
          </div>

          <div className="p-4 grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
            <div className="space-y-1.5">
              <label className="font-medium" style={{ color: 'var(--ink-2)' }}>
                Name
              </label>
              <input
                type="text"
                required
                autoFocus
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                placeholder="e.g. Istri"
                style={{ background: 'var(--bg)', color: 'var(--ink)' }}
                className="w-full h-10 px-3 rounded-xl b-all text-[13px] focus:outline-none focus:border-[var(--primary)]"
              />
            </div>

            <div className="space-y-1.5">
              <label className="font-medium" style={{ color: 'var(--ink-2)' }}>
                {editingId ? 'New Passphrase (optional)' : 'Passphrase'}
              </label>
              <div className="flex gap-1.5">
                <input
                  type="text"
                  required={!editingId}
                  value={passphrase}
                  onChange={(e) => setPassphrase(e.target.value)}
                  placeholder={editingId ? 'Leave blank to keep current' : 'Min 6 characters'}
                  style={{ background: 'var(--bg)', color: 'var(--ink)' }}
                  className="flex-1 h-10 px-3 rounded-xl b-all mono text-[13px] focus:outline-none focus:border-[var(--primary)]"
                />
                <button
                  type="button"
                  title="Generate passphrase"
                  onClick={() => {
                    hapticTap();
                    setPassphrase(generatePassphrase());
                  }}
                  style={{ background: 'var(--surface)', color: 'var(--ink-2)' }}
                  className="h-10 w-10 rounded-xl b-all flex items-center justify-center shrink-0 cursor-pointer"
                >
                  <RefreshCw size={14} />
                </button>
              </div>
            </div>
          </div>

          <div className="p-4 space-y-2.5 text-xs">
            <div className="font-medium" style={{ color: 'var(--ink-2)' }}>
              Folder Access
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => {
                  hapticTap();
                  setAccessMode('readonly');
                }}
                style={
                  accessMode === 'readonly'
                    ? { background: 'var(--primary-soft)', borderColor: 'var(--primary)' }
                    : { background: 'var(--bg)', borderColor: 'var(--border)' }
                }
                className="p-3 rounded-xl border text-left space-y-1 transition-colors cursor-pointer"
              >
                <div className="flex items-center gap-1.5 font-semibold text-[13px]" style={{ color: accessMode === 'readonly' ? 'var(--primary)' : 'var(--ink)' }}>
                  <Eye size={14} />
                  <span>View All, Edit Selected</span>
                </div>
                <div style={{ color: 'var(--ink-3)' }}>
                  Can view all folders (except Locked &amp; Trash), modify only folders you allow below
                </div>
              </button>

              <button
                type="button"
                onClick={() => {
                  hapticTap();
                  setAccessMode('sandbox');
                }}
                style={
                  accessMode === 'sandbox'
                    ? { background: 'var(--primary-soft)', borderColor: 'var(--primary)' }
                    : { background: 'var(--bg)', borderColor: 'var(--border)' }
                }
                className="p-3 rounded-xl border text-left space-y-1 transition-colors cursor-pointer"
              >
                <div className="flex items-center gap-1.5 font-semibold text-[13px]" style={{ color: accessMode === 'sandbox' ? 'var(--primary)' : 'var(--ink)' }}>
                  <Lock size={14} />
                  <span>Own Folder Only</span>
                </div>
                <div style={{ color: 'var(--ink-3)' }}>
                  Sees only their own folder as Drive root; other folders are hidden
                </div>
              </button>
            </div>
          </div>

          {accessMode === 'readonly' ? (
            <div className="p-4 space-y-3 text-xs">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <div className="font-medium" style={{ color: 'var(--ink)' }}>
                    Folders Allowed to Modify
                  </div>
                  <div style={{ color: 'var(--ink-3)' }}>
                    {writableIds.length === 0 && !newFolderName.trim()
                      ? 'None selected — View-only across Drive'
                      : `${writableIds.length + (newFolderName.trim() ? 1 : 0)} folder${writableIds.length + (newFolderName.trim() ? 1 : 0) > 1 ? 's' : ''} editable (including subfolders)`}
                  </div>
                </div>
                {writableIds.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setWritableIds([])}
                    style={{ color: 'var(--ink-3)' }}
                    className="hover:underline cursor-pointer"
                  >
                    Clear
                  </button>
                )}
              </div>

              <div className="flex items-center gap-2">
                <div className="relative flex-1">
                  <FolderPlus
                    size={14}
                    className="absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                    style={{ color: 'var(--ink-3)' }}
                  />
                  <input
                    type="text"
                    value={newFolderName}
                    onChange={(e) => setNewFolderName(e.target.value)}
                    placeholder="Optional: create & allow a new folder (e.g. Folder Istri)"
                    style={{ background: 'var(--bg)', color: 'var(--ink)' }}
                    className="w-full h-9 pl-8 pr-3 rounded-xl b-all focus:outline-none focus:border-[var(--primary)]"
                  />
                </div>
              </div>

              {folders.length > 5 && (
                <div className="relative">
                  <Search
                    size={13}
                    className="absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                    style={{ color: 'var(--ink-3)' }}
                  />
                  <input
                    type="text"
                    value={folderFilter}
                    onChange={(e) => setFolderFilter(e.target.value)}
                    placeholder="Filter existing folders..."
                    style={{ background: 'var(--bg)', color: 'var(--ink)' }}
                    className="w-full h-8.5 pl-8 pr-3 rounded-xl b-all focus:outline-none focus:border-[var(--primary)]"
                  />
                </div>
              )}

              <div
                style={{ background: 'var(--bg)' }}
                className="max-h-56 overflow-y-auto rounded-xl b-all divide-y divide-[var(--border)]"
              >
                {filteredFolders.length === 0 ? (
                  <div className="p-4 text-center" style={{ color: 'var(--ink-3)' }}>
                    No folders found
                  </div>
                ) : (
                  filteredFolders.map((fl) => {
                    const checked = writableIds.includes(fl.id);
                    return (
                      <button
                        key={fl.id}
                        type="button"
                        onClick={() => toggleWritableFolder(fl.id)}
                        style={{ background: checked ? 'var(--primary-soft)' : 'transparent' }}
                        className="w-full px-3 py-2.5 flex items-center justify-between gap-2.5 text-left hover:bg-[var(--hover)] transition-colors cursor-pointer"
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <Folder size={15} style={{ color: checked ? 'var(--primary)' : 'var(--ink-3)' }} className="shrink-0" />
                          <span className="truncate font-medium text-[12.5px]">{fl.name}</span>
                        </div>
                        <span
                          style={
                            checked
                              ? { background: 'var(--primary)', borderColor: 'var(--primary)', color: '#fff' }
                              : { background: 'transparent', borderColor: 'var(--border)' }
                          }
                          className="w-4.5 h-4.5 rounded-md border flex items-center justify-center shrink-0"
                        >
                          {checked && <Check size={12} strokeWidth={3} />}
                        </span>
                      </button>
                    );
                  })
                )}
              </div>
            </div>
          ) : (
            <div className="p-4 space-y-3 text-xs">
              <div className="space-y-1.5">
                <label className="font-medium" style={{ color: 'var(--ink-2)' }}>
                  Assigned Folder
                </label>
                <select
                  value={sandboxFolderId}
                  onChange={(e) => setSandboxFolderId(e.target.value)}
                  style={{ background: 'var(--bg)', color: 'var(--ink)' }}
                  className="w-full h-10 px-3 rounded-xl b-all text-[13px] focus:outline-none cursor-pointer"
                >
                  <option value="new">+ Create New Folder in My Drive</option>
                  {folders
                    .filter((f) => !f.protected)
                    .map((fl) => (
                      <option key={fl.id} value={fl.id}>
                        {fl.name}
                      </option>
                    ))}
                </select>
              </div>
              {sandboxFolderId === 'new' && (
                <div className="space-y-1.5">
                  <label className="font-medium" style={{ color: 'var(--ink-2)' }}>
                    New Folder Name (optional)
                  </label>
                  <input
                    type="text"
                    value={newFolderName}
                    onChange={(e) => setNewFolderName(e.target.value)}
                    placeholder={displayName.trim() || 'Folder name'}
                    style={{ background: 'var(--bg)', color: 'var(--ink)' }}
                    className="w-full h-10 px-3 rounded-xl b-all text-[13px] focus:outline-none focus:border-[var(--primary)]"
                  />
                </div>
              )}
            </div>
          )}

          <div className="p-4 flex items-center justify-between gap-3">
            <div>
              <div className="text-[13px] font-medium">Allow Move to Trash</div>
              <div className="text-xs" style={{ color: 'var(--ink-3)' }}>
                Only inside allowed folders · Permanent delete is always Owner-only
              </div>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={canTrashOwn}
              onClick={() => {
                hapticTap();
                setCanTrashOwn((v) => !v);
              }}
              style={{
                background: canTrashOwn ? 'var(--primary)' : 'var(--surface)',
                borderColor: canTrashOwn ? 'var(--primary)' : 'var(--border)',
              }}
              className="w-11 h-6 rounded-full border p-0.5 transition-colors flex items-center cursor-pointer shrink-0"
            >
              <span
                className="w-5 h-5 rounded-full bg-white shadow-sm transition-transform"
                style={{ transform: canTrashOwn ? 'translateX(19px)' : 'translateX(0px)' }}
              />
            </button>
          </div>

          <div className="p-4 flex justify-end gap-2">
            <button
              type="button"
              onClick={closeForm}
              style={{ background: 'var(--surface)', color: 'var(--ink)' }}
              className="h-9 px-4 rounded-xl text-xs font-medium cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={busy}
              style={{ background: 'var(--primary)', color: 'var(--primary-ink)' }}
              className="h-9 px-5 rounded-xl text-xs font-semibold hover:brightness-95 disabled:opacity-60 cursor-pointer"
            >
              {busy ? 'Saving...' : editingId ? 'Save Changes' : 'Create Member'}
            </button>
          </div>
        </form>
      ) : (
        <div className="space-y-2">
          <div className="px-1 flex items-center justify-between">
            <span className="text-[11px] font-semibold uppercase tracking-wider" style={{ color: 'var(--ink-3)' }}>
              Members ({members.length})
            </span>
            {activeAccountId && (
              <button
                type="button"
                onClick={openAddForm}
                style={{ background: 'var(--primary)', color: 'var(--primary-ink)' }}
                className="h-8 px-3 rounded-full text-xs font-medium inline-flex items-center gap-1 hover:brightness-95 cursor-pointer"
              >
                <Plus size={13} />
                <span>Add Member</span>
              </button>
            )}
          </div>

          <div style={{ background: 'var(--card)' }} className="rounded-2xl b-all overflow-hidden divide-y divide-[var(--border)]">
            {members.length === 0 ? (
              <div className="p-6 text-center space-y-3">
                <div
                  className="w-11 h-11 mx-auto rounded-2xl flex items-center justify-center"
                  style={{ background: 'var(--primary-soft)', color: 'var(--primary)' }}
                >
                  <Users size={20} />
                </div>
                <div className="space-y-1">
                  <div className="text-sm font-semibold">No Family Members Yet</div>
                  <div className="text-xs max-w-xs mx-auto" style={{ color: 'var(--ink-3)' }}>
                    Give your partner or family a passphrase and choose exactly which folders they can edit.
                  </div>
                </div>
                {activeAccountId && (
                  <button
                    type="button"
                    onClick={openAddForm}
                    style={{ background: 'var(--primary)', color: 'var(--primary-ink)' }}
                    className="h-9 px-4 rounded-xl text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <Plus size={14} />
                    <span>Add Member</span>
                  </button>
                )}
              </div>
            ) : (
              members.map((m) => {
                const folderNames = m.writableFolderNames || (m.homeFolderName ? [m.homeFolderName] : []);
                return (
                  <div key={m.id} className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div className="flex items-start gap-3 min-w-0">
                      <div
                        className="w-9 h-9 rounded-full flex items-center justify-center shrink-0 text-xs font-semibold mt-0.5"
                        style={{
                          background: m.active ? 'var(--primary-soft)' : 'var(--surface)',
                          color: m.active ? 'var(--primary)' : 'var(--ink-3)',
                        }}
                      >
                        {m.displayName.slice(0, 1).toUpperCase()}
                      </div>
                      <div className="min-w-0 space-y-1">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span className="text-[13.5px] font-semibold truncate">{m.displayName}</span>
                          <span
                            className="text-[10.5px] px-2 py-0.5 rounded-full font-medium"
                            style={{
                              background: !m.active ? 'rgba(255,69,58,0.12)' : 'var(--surface)',
                              color: !m.active ? 'var(--error)' : 'var(--ink-2)',
                            }}
                          >
                            {!m.active
                              ? 'Paused'
                              : m.accessMode === 'sandbox'
                                ? 'Own Folder Only'
                                : 'View All'}
                          </span>
                        </div>

                        <div className="flex flex-wrap items-center gap-1.5">
                          {folderNames.length > 0 ? (
                            folderNames.map((fn, idx) => (
                              <span
                                key={`${fn}-${idx}`}
                                style={{ background: 'var(--bg)', color: 'var(--ink-2)' }}
                                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md b-all text-[11px]"
                              >
                                <Folder size={10} style={{ color: 'var(--primary)' }} />
                                <span className="truncate max-w-[140px]">{fn}</span>
                              </span>
                            ))
                          ) : (
                            <span className="text-[11px]" style={{ color: 'var(--ink-3)' }}>
                              View-only (no editable folders)
                            </span>
                          )}
                        </div>

                        <div className="text-[11px]" style={{ color: 'var(--ink-3)' }}>
                          {m.canTrashOwn ? 'Can move to Trash' : 'Cannot delete'} ·{' '}
                          {m.lastLoginAt ? `Active ${formatRelative(m.lastLoginAt)}` : 'Never signed in'}
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0 self-end sm:self-center">
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => openEditForm(m)}
                        style={{ background: 'var(--surface)', color: 'var(--ink)' }}
                        className="h-8 px-3 rounded-lg text-xs font-medium cursor-pointer"
                      >
                        Edit
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void handleToggleActive(m)}
                        style={{ background: 'var(--surface)', color: 'var(--ink-2)' }}
                        className="h-8 px-3 rounded-lg text-xs font-medium cursor-pointer"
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
                );
              })
            )}
          </div>
        </div>
      )}

      <ConfirmDialog
        open={Boolean(removeTarget)}
        title="Remove member access?"
        message={`${removeTarget?.displayName || ''} will immediately lose access. Their folders and files stay safe.`}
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
