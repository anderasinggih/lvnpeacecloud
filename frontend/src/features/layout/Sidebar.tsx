import { useState } from 'react';
import {
  ArrowUpDown,
  BarChart3,
  Clock,
  Cloud,
  Fingerprint,
  Folder,
  FolderPlus,
  Images,
  Link2,
  Lock,
  LogOut,
  Plus,
  Settings,
  Star,
  Trash2,
  Upload,
} from 'lucide-react';
import { getDraggedFileIds, isInternalDrag } from '../../lib/folderUpload';
import { formatBytes } from '../../lib/format';
import type { AccentColor, Account, FolderCounts, Section, Tag } from '../../lib/types';
import { AccentPicker } from '../../ui/AccentPicker';

interface SidebarProps {
  accounts: Account[];
  activeAccount: Account | null;
  onSelectAccount: (id: number) => void;
  section: Section;
  activeTagId: number | null;
  onSelectSection: (s: Section) => void;
  onSelectTag: (id: number) => void;
  counts?: FolderCounts;
  transferCount?: number;
  tags: Tag[];
  vaultUnlocked: boolean;
  isMember?: boolean;
  canWrite?: boolean;
  accent?: AccentColor;
  onAccentChange?: (next: AccentColor) => void;
  onUploadClick: () => void;
  onNewFolderClick: () => void;
  onNewTagClick: () => void;
  onOpenSettings: () => void;
  onOpenPasskeys?: () => void;
  onLogout?: () => void;
  onDropToDriveRoot?: (fileIds: string[]) => void;
  onDropToTrash?: (fileIds: string[]) => void;
}

export function Sidebar({
  accounts,
  activeAccount,
  onSelectAccount,
  section,
  activeTagId,
  onSelectSection,
  onSelectTag,
  counts,
  transferCount = 0,
  tags,
  vaultUnlocked,
  isMember = false,
  canWrite = true,
  accent = 'blue',
  onAccentChange,
  onUploadClick,
  onNewFolderClick,
  onNewTagClick,
  onOpenSettings,
  onOpenPasskeys,
  onLogout,
  onDropToDriveRoot,
  onDropToTrash,
}: SidebarProps) {
  const [dropNav, setDropNav] = useState<'drive' | 'trash' | null>(null);
  const usedPct =
    activeAccount && activeAccount.storageLimit > 0
      ? Math.min(100, (activeAccount.storageUsed / activeAccount.storageLimit) * 100)
      : 0;

  const navItems: Array<{ id: Section; label: string; icon: typeof Folder; count?: number }> = isMember
    ? [
        { id: 'drive', label: 'My Drive', icon: Folder, count: counts?.all },
        { id: 'photos', label: 'Photos', icon: Images, count: counts?.photos },
        { id: 'transfers', label: 'Transfers', icon: ArrowUpDown, count: transferCount > 0 ? transferCount : undefined },
        { id: 'recent', label: 'Recent', icon: Clock, count: counts?.recent },
        { id: 'starred', label: 'Starred', icon: Star, count: counts?.starred },
      ]
    : [
        { id: 'drive', label: 'My Drive', icon: Folder, count: counts?.all },
        { id: 'photos', label: 'Photos', icon: Images, count: counts?.photos },
        { id: 'dashboard', label: 'Analytics', icon: BarChart3 },
        { id: 'transfers', label: 'Transfers', icon: ArrowUpDown, count: transferCount > 0 ? transferCount : undefined },
        { id: 'recent', label: 'Recent', icon: Clock, count: counts?.recent },
        { id: 'starred', label: 'Starred', icon: Star, count: counts?.starred },
        { id: 'shares', label: 'Shared Links', icon: Link2, count: counts?.shares },
        { id: 'trash', label: 'Trash', icon: Trash2, count: counts?.trash },
      ];

  return (
    <aside
      style={{ background: 'var(--sidebar)' }}
      className="hidden md:flex static w-60 shrink-0 b-r flex-col justify-between"
    >
        <div className="px-3.5 pb-3.5 pt-safe-sidebar space-y-5 overflow-y-auto">
          <div className="flex items-center justify-between px-1.5 pt-0.5">
            <div className="flex items-center gap-2.5 min-w-0">
              <div
                className="w-8 h-8 rounded-lg flex items-center justify-center shrink-0"
                style={{ background: 'var(--primary)', color: 'var(--primary-ink)' }}
              >
                <Cloud size={16} />
              </div>
              <div className="min-w-0">
                <div className="text-sm font-semibold leading-tight tracking-[-0.01em] truncate">LVN Cloud</div>
                {accounts.length > 1 ? (
                  <select
                    aria-label="Switch storage account"
                    value={activeAccount?.id || ''}
                    onChange={(e) => onSelectAccount(Number(e.target.value))}
                    style={{ color: 'var(--ink-3)', background: 'transparent' }}
                    className="text-xs max-w-[140px] truncate focus:outline-none cursor-pointer -ml-0.5"
                  >
                    {accounts.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.email}
                      </option>
                    ))}
                  </select>
                ) : (
                  <div className="text-xs truncate" style={{ color: 'var(--ink-3)' }}>
                    {activeAccount?.email || 'No Drive connected'}
                  </div>
                )}
              </div>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2 px-0.5">
            <button
              type="button"
              disabled={!activeAccount || !canWrite}
              onClick={onUploadClick}
              style={{ background: 'var(--primary)', color: 'var(--primary-ink)' }}
              className="h-9 px-2.5 rounded-lg text-xs font-medium whitespace-nowrap flex items-center justify-center gap-1.5 hover:brightness-95 active:scale-[0.98] disabled:opacity-40 transition-all cursor-pointer"
            >
              <Upload size={14} className="shrink-0" />
              <span>Upload</span>
            </button>
            <button
              type="button"
              disabled={!activeAccount || !canWrite}
              onClick={onNewFolderClick}
              style={{ background: 'var(--card)', color: 'var(--ink)' }}
              className="h-9 px-2.5 rounded-lg b-all text-xs font-medium whitespace-nowrap flex items-center justify-center gap-1.5 hover:opacity-80 active:scale-[0.98] disabled:opacity-40 transition-all cursor-pointer"
            >
              <FolderPlus size={14} className="shrink-0" />
              <span>Folder</span>
            </button>
          </div>

          <nav className="space-y-0.5 text-[13px]">
            {navItems.map(({ id, label, icon: Icon, count }) => {
              const active = !activeTagId && section === id;
              const droppable = (id === 'drive' && Boolean(onDropToDriveRoot)) || (id === 'trash' && Boolean(onDropToTrash));
              const isDrop = dropNav === id;
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => onSelectSection(id)}
                  onDragOver={(e) => {
                    if (!droppable || !isInternalDrag(e.dataTransfer)) return;
                    e.preventDefault();
                    e.stopPropagation();
                    e.dataTransfer.dropEffect = 'move';
                    setDropNav(id === 'drive' ? 'drive' : 'trash');
                  }}
                  onDragLeave={() => setDropNav(null)}
                  onDrop={(e) => {
                    if (!droppable || !isInternalDrag(e.dataTransfer)) return;
                    e.preventDefault();
                    e.stopPropagation();
                    setDropNav(null);
                    const ids = getDraggedFileIds(e.dataTransfer);
                    if (ids.length === 0) return;
                    if (id === 'drive') onDropToDriveRoot?.(ids);
                    else if (id === 'trash') onDropToTrash?.(ids);
                  }}
                  style={
                    isDrop
                      ? { background: 'var(--primary-soft)', color: 'var(--primary)', fontWeight: 600 }
                      : active
                        ? { background: 'var(--primary-soft)', color: 'var(--primary)', fontWeight: 500 }
                        : { color: 'var(--ink-2)' }
                  }
                  className="w-full flex items-center justify-between px-2.5 py-2 rounded-lg text-left hover:opacity-90 transition-colors cursor-pointer"
                >
                  <span className="flex items-center gap-2.5">
                    <Icon size={15} className="shrink-0" style={{ color: 'var(--primary)' }} />
                    <span>{label}</span>
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    {id === 'trash' && !vaultUnlocked && (
                      <Lock size={11} style={{ color: 'var(--ink-3)' }} />
                    )}
                    {typeof count === 'number' && <span className="mono text-xs opacity-70">{count}</span>}
                  </span>
                </button>
              );
            })}
          </nav>

          <div className="pt-3 b-t space-y-2">
            <div className="flex items-center justify-between px-2">
              <span className="text-xs font-medium" style={{ color: 'var(--ink-3)' }}>
                Tags
              </span>
              {!isMember && (
                <button
                  type="button"
                  disabled={!activeAccount}
                  onClick={onNewTagClick}
                  className="text-xs px-1.5 py-0.5 rounded inline-flex items-center gap-0.5 hover:opacity-75 disabled:opacity-40 cursor-pointer"
                  style={{ color: 'var(--ink-2)' }}
                >
                  <Plus size={12} />
                  <span>New</span>
                </button>
              )}
            </div>
            <div className="space-y-0.5 text-[13px]">
              {tags.map((t) => {
                const active = activeTagId === t.id;
                return (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => onSelectTag(t.id)}
                    style={
                      active
                        ? { background: 'var(--primary-soft)', color: 'var(--primary)', fontWeight: 500 }
                        : { color: 'var(--ink-2)' }
                    }
                    className="w-full flex items-center justify-between px-2.5 py-1.5 rounded-lg text-left transition-colors cursor-pointer"
                  >
                    <span className="flex items-center gap-2 min-w-0">
                      <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ background: t.color }} />
                      <span className="truncate">{t.name}</span>
                    </span>
                    <span className="mono text-xs opacity-70">{t.fileCount ?? 0}</span>
                  </button>
                );
              })}
              {tags.length === 0 && (
                <div className="px-2.5 py-1 text-xs" style={{ color: 'var(--ink-3)' }}>
                  No tags yet
                </div>
              )}
            </div>
          </div>
        </div>

        <div className="p-3.5 b-t space-y-3 text-xs pb-safe">
          {activeAccount && (
            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <span style={{ color: 'var(--ink-2)' }}>Storage</span>
                <span className="mono font-medium">
                  {formatBytes(activeAccount.storageUsed)} / {formatBytes(activeAccount.storageLimit)}
                </span>
              </div>
              <div className="w-full h-1.5 rounded-full overflow-hidden" style={{ background: 'var(--surface)' }}>
                <div className="h-full rounded-full" style={{ width: `${usedPct}%`, background: 'var(--primary)' }} />
              </div>
            </div>
          )}

          {isMember ? (
            <div className="space-y-2">
              {onAccentChange && (
                <div className="px-2 py-1 space-y-1.5">
                  <div className="text-[11px] font-medium" style={{ color: 'var(--ink-3)' }}>
                    Accent
                  </div>
                  <AccentPicker value={accent} onChange={onAccentChange} size="sm" />
                </div>
              )}
              <div className="space-y-1">
                {onOpenPasskeys && (
                  <button
                    type="button"
                    onClick={onOpenPasskeys}
                    style={{ color: 'var(--ink-2)' }}
                    className="w-full flex items-center gap-2 px-2 py-1.5 rounded-lg hover:bg-[var(--hover)] cursor-pointer"
                  >
                    <Fingerprint size={15} style={{ color: 'var(--primary)' }} />
                    <span className="font-medium">Face ID / Touch ID</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={onLogout}
                  style={{ color: 'var(--error)' }}
                  className="w-full flex items-center gap-2 px-2 py-1.5 rounded-lg hover:bg-red-500/10 cursor-pointer"
                >
                  <LogOut size={15} />
                  <span className="font-medium">Sign Out</span>
                </button>
              </div>
            </div>
          ) : (
            <button
              type="button"
              onClick={onOpenSettings}
              style={{ color: 'var(--ink-2)' }}
              className="w-full flex items-center justify-between px-2 py-1.5 rounded-lg hover:opacity-80 cursor-pointer"
            >
              <span className="flex items-center gap-2">
                <Settings size={15} />
                <span className="font-medium">Settings</span>
              </span>
              <span
                className="w-2 h-2 rounded-full"
                style={{
                  background:
                    activeAccount?.syncStatus === 'syncing'
                      ? 'var(--warning)'
                      : activeAccount?.syncStatus === 'error'
                        ? 'var(--error)'
                        : 'var(--success)',
                }}
              />
            </button>
          )}
        </div>
      </aside>
  );
}
