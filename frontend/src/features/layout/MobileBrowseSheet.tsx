import { useEffect } from 'react';
import {
  ArrowUpDown,
  ChevronRight,
  Clock,
  Cloud,
  Fingerprint,
  Link2,
  Lock,
  LogOut,
  Plus,
  Settings,
  Trash2,
} from 'lucide-react';
import { useBodyScrollLock } from '../../hooks/useBodyScrollLock';
import { formatBytes } from '../../lib/format';
import { hapticTap } from '../../lib/haptics';
import type { AccentColor, Account, FolderCounts, Section, Tag } from '../../lib/types';
import { AccentPicker } from '../../ui/AccentPicker';

interface MobileBrowseSheetProps {
  open: boolean;
  onClose: () => void;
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
  accent?: AccentColor;
  onAccentChange?: (next: AccentColor) => void;
  onNewTagClick: () => void;
  onOpenSettings: () => void;
  onOpenPasskeys?: () => void;
  onLogout?: () => void;
}

export function MobileBrowseSheet({
  open,
  onClose,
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
  accent = 'blue',
  onAccentChange,
  onNewTagClick,
  onOpenSettings,
  onOpenPasskeys,
  onLogout,
}: MobileBrowseSheetProps) {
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

  const usedPct =
    activeAccount && activeAccount.storageLimit > 0
      ? Math.min(100, (activeAccount.storageUsed / activeAccount.storageLimit) * 100)
      : 0;

  const locations: Array<{
    id: Section;
    label: string;
    icon: typeof Trash2;
    count?: number;
    accent?: string;
    locked?: boolean;
  }> = isMember
    ? [
        {
          id: 'transfers',
          label: 'Transfers',
          icon: ArrowUpDown,
          count: transferCount > 0 ? transferCount : undefined,
          accent: 'var(--primary)',
        },
      ]
    : [
        {
          id: 'recent',
          label: 'Recent',
          icon: Clock,
          count: counts?.recent,
          accent: 'var(--primary)',
        },
        {
          id: 'transfers',
          label: 'Transfers',
          icon: ArrowUpDown,
          count: transferCount > 0 ? transferCount : undefined,
          accent: 'var(--primary)',
        },
        {
          id: 'shares',
          label: 'Shared Links',
          icon: Link2,
          count: counts?.shares,
          accent: 'var(--primary)',
        },
        {
          id: 'trash',
          label: 'Trash',
          icon: Trash2,
          count: counts?.trash,
          accent: 'var(--error)',
          locked: !vaultUnlocked,
        },
      ];

  return (
    <div
      className="fixed inset-0 z-50 md:hidden flex items-end justify-center bg-black/45 ios-backdrop-in"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        style={{ background: 'var(--bg)' }}
        className="w-full rounded-t-[26px] b-t px-4 pt-2.5 pb-safe-sheet space-y-4 max-h-[85vh] overflow-y-auto overscroll-contain shadow-2xl ios-sheet-up"
      >
        <div className="w-10 h-1 rounded-full mx-auto" style={{ background: 'var(--border)' }} />

        <div style={{ background: 'var(--card)' }} className="rounded-2xl b-all p-3.5 space-y-3">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0">
              {activeAccount?.avatarUrl ? (
                <img
                  src={activeAccount.avatarUrl}
                  alt=""
                  referrerPolicy="no-referrer"
                  className="w-10 h-10 rounded-full object-cover shrink-0 b-all"
                />
              ) : (
                <div
                  className="w-10 h-10 rounded-full flex items-center justify-center shrink-0"
                  style={{ background: 'var(--primary)', color: 'var(--primary-ink)' }}
                >
                  <Cloud size={18} />
                </div>
              )}
              <div className="min-w-0">
                <div className="text-sm font-semibold leading-tight truncate">
                  {activeAccount?.displayName || 'LVN Cloud'}
                </div>
                {accounts.length > 1 ? (
                  <select
                    aria-label="Switch storage account"
                    value={activeAccount?.id || ''}
                    onChange={(e) => onSelectAccount(Number(e.target.value))}
                    style={{ color: 'var(--ink-3)', background: 'transparent' }}
                    className="text-xs max-w-[190px] truncate focus:outline-none -ml-0.5 mt-0.5"
                  >
                    {accounts.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.email}
                      </option>
                    ))}
                  </select>
                ) : (
                  <div className="text-xs truncate mt-0.5" style={{ color: 'var(--ink-3)' }}>
                    {activeAccount?.email || 'No Drive connected'}
                  </div>
                )}
              </div>
            </div>

            {isMember ? (
              <div className="flex items-center gap-1.5 shrink-0">
                {onOpenPasskeys && (
                  <button
                    type="button"
                    aria-label="Passkeys"
                    onClick={() => {
                      hapticTap();
                      onClose();
                      onOpenPasskeys();
                    }}
                    style={{ background: 'var(--surface)', color: 'var(--primary)' }}
                    className="h-9 px-3 rounded-full text-xs font-medium inline-flex items-center gap-1.5 active:scale-95 transition-transform cursor-pointer"
                  >
                    <Fingerprint size={14} />
                    <span>Face ID</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    hapticTap();
                    onClose();
                    onLogout?.();
                  }}
                  style={{ background: 'var(--surface)', color: 'var(--error)' }}
                  className="h-9 px-3 rounded-full text-xs font-medium inline-flex items-center gap-1.5 active:scale-95 transition-transform cursor-pointer"
                >
                  <LogOut size={14} />
                  <span>Sign Out</span>
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => {
                  hapticTap();
                  onClose();
                  onOpenSettings();
                }}
                style={{ background: 'var(--surface)', color: 'var(--ink)' }}
                className="h-9 px-3 rounded-full text-xs font-medium inline-flex items-center gap-1.5 shrink-0 active:scale-95 transition-transform cursor-pointer"
              >
                <Settings size={14} />
                <span>Settings</span>
              </button>
            )}
          </div>

          {activeAccount && (
            <div className="space-y-1.5 pt-1">
              <div className="flex items-center justify-between text-xs">
                <span style={{ color: 'var(--ink-3)' }}>Storage</span>
                <span className="mono font-medium">
                  {formatBytes(activeAccount.storageUsed)} / {formatBytes(activeAccount.storageLimit)}
                </span>
              </div>
              <div className="w-full h-1.5 rounded-full overflow-hidden" style={{ background: 'var(--surface)' }}>
                <div
                  className="h-full rounded-full"
                  style={{ width: `${Math.max(1.5, usedPct)}%`, background: 'var(--primary)' }}
                />
              </div>
            </div>
          )}

          {isMember && onAccentChange && (
            <div className="pt-2 b-t flex items-center justify-between gap-2">
              <span className="text-xs" style={{ color: 'var(--ink-3)' }}>
                Accent
              </span>
              <AccentPicker value={accent} onChange={onAccentChange} size="sm" />
            </div>
          )}
        </div>

        <div className="space-y-1.5">
          <div className="px-1 text-xs font-medium" style={{ color: 'var(--ink-3)' }}>
            Locations
          </div>
          <div style={{ background: 'var(--card)' }} className="rounded-2xl b-all divide-y divide-[var(--border)] overflow-hidden">
            {locations.map(({ id, label, icon: Icon, count, accent, locked }) => {
              const active = !activeTagId && section === id;
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => {
                    hapticTap();
                    onSelectSection(id);
                    onClose();
                  }}
                  style={active ? { background: 'var(--primary-soft)' } : undefined}
                  className="w-full px-3.5 py-3 flex items-center justify-between gap-3 text-left active:opacity-80 cursor-pointer"
                >
                  <span className="flex items-center gap-3 min-w-0">
                    <span
                      className="w-7 h-7 rounded-lg flex items-center justify-center shrink-0"
                      style={{ background: 'var(--surface)', color: accent || 'var(--primary)' }}
                    >
                      <Icon size={15} />
                    </span>
                    <span className="text-[13px] font-medium">{label}</span>
                  </span>

                  <span className="flex items-center gap-2 shrink-0" style={{ color: 'var(--ink-3)' }}>
                    {locked && <Lock size={12} />}
                    {typeof count === 'number' && <span className="mono text-xs">{count}</span>}
                    <ChevronRight size={14} className="opacity-50" />
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        <div className="space-y-1.5">
          <div className="flex items-center justify-between px-1">
            <span className="text-xs font-medium" style={{ color: 'var(--ink-3)' }}>
              Tags
            </span>
            {!isMember && (
              <button
                type="button"
                disabled={!activeAccount}
                onClick={() => {
                  onClose();
                  onNewTagClick();
                }}
                style={{ color: 'var(--primary)' }}
                className="text-xs font-medium inline-flex items-center gap-0.5 disabled:opacity-40 cursor-pointer"
              >
                <Plus size={13} />
                <span>New Tag</span>
              </button>
            )}
          </div>
          <div style={{ background: 'var(--card)' }} className="rounded-2xl b-all p-3">
            {tags.length > 0 ? (
              <div className="flex flex-wrap gap-2">
                {tags.map((t) => {
                  const active = activeTagId === t.id;
                  return (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => {
                        onSelectTag(t.id);
                        onClose();
                      }}
                      style={
                        active
                          ? { background: 'var(--primary-soft)', color: 'var(--primary)', borderColor: 'var(--primary)' }
                          : { background: 'var(--bg)', color: 'var(--ink)', borderColor: 'var(--border)' }
                      }
                      className="px-3 py-1.5 rounded-full border text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <span className="w-2 h-2 rounded-full shrink-0" style={{ background: t.color }} />
                      <span>{t.name}</span>
                      <span className="mono text-[11px] opacity-65">{t.fileCount ?? 0}</span>
                    </button>
                  );
                })}
              </div>
            ) : (
              <div className="text-xs" style={{ color: 'var(--ink-3)' }}>
                No tags yet
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
