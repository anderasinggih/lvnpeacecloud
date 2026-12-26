import { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { useBodyScrollLock } from '../../hooks/useBodyScrollLock';
import { api } from '../../lib/api';
import { hapticTap } from '../../lib/haptics';
import type { FileRecord, Tag } from '../../lib/types';
import { MacFolderIcon } from '../../ui/FileIcon';
import { Modal } from '../../ui/Modal';

export function NewFolderModal({
  open,
  onClose,
  onCreate,
}: {
  open: boolean;
  onClose: () => void;
  onCreate: (name: string) => Promise<void>;
}) {
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (open) setName('');
  }, [open]);

  return (
    <Modal open={open} onClose={onClose}>
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          if (!name.trim()) return;
          setBusy(true);
          try {
            await onCreate(name.trim());
            onClose();
          } finally {
            setBusy(false);
          }
        }}
        className="p-5 space-y-4"
      >
        <div className="text-sm font-semibold">New Folder</div>
        <input
          type="text"
          required
          autoFocus
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="Folder name..."
          style={{ background: 'var(--bg)', color: 'var(--ink)' }}
          className="w-full h-10 px-3 rounded-xl b-all text-sm focus:outline-none focus:border-[var(--primary)]"
        />
        <div className="flex justify-end gap-2 text-xs">
          <button
            type="button"
            onClick={onClose}
            style={{ background: 'var(--surface)', color: 'var(--ink)' }}
            className="h-9 px-3.5 rounded-xl font-medium whitespace-nowrap shrink-0 cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={busy}
            style={{ background: 'var(--primary)', color: 'var(--primary-ink)' }}
            className="h-9 px-4 rounded-xl font-medium whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-60"
          >
            {busy ? 'Creating...' : 'Create'}
          </button>
        </div>
      </form>
    </Modal>
  );
}

export function RenameModal({
  file,
  onClose,
  onRename,
}: {
  file: FileRecord | null;
  onClose: () => void;
  onRename: (id: string, name: string) => Promise<void>;
}) {
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (file) setName(file.name);
  }, [file]);

  return (
    <Modal open={Boolean(file)} onClose={onClose}>
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          if (!file || !name.trim()) return;
          setBusy(true);
          try {
            await onRename(file.id, name.trim());
            onClose();
          } finally {
            setBusy(false);
          }
        }}
        className="p-5 space-y-4"
      >
        <div className="text-sm font-semibold">Rename</div>
        <input
          type="text"
          required
          autoFocus
          value={name}
          onChange={(e) => setName(e.target.value)}
          style={{ background: 'var(--bg)', color: 'var(--ink)' }}
          className="w-full h-10 px-3 rounded-xl b-all text-sm focus:outline-none focus:border-[var(--primary)]"
        />
        <div className="flex justify-end gap-2 text-xs">
          <button
            type="button"
            onClick={onClose}
            style={{ background: 'var(--surface)', color: 'var(--ink)' }}
            className="h-9 px-3.5 rounded-xl font-medium whitespace-nowrap shrink-0 cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={busy}
            style={{ background: 'var(--primary)', color: 'var(--primary-ink)' }}
            className="h-9 px-4 rounded-xl font-medium whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-60"
          >
            {busy ? 'Saving...' : 'Save'}
          </button>
        </div>
      </form>
    </Modal>
  );
}

function buildBatchRenamedName(original: string, isFolder: boolean, prefix: string, num: number, pad: number): string {
  const seq = String(num).padStart(pad, '0');
  if (isFolder) return `${prefix}${seq}`;
  const dot = original.lastIndexOf('.');
  const ext = dot > 0 ? original.slice(dot) : '';
  return `${prefix}${seq}${ext}`;
}

export function BatchRenameModal({
  files,
  onClose,
  onApply,
}: {
  files: FileRecord[];
  onClose: () => void;
  onApply: (items: Array<{ id: string; name: string }>) => Promise<void>;
}) {
  const open = files.length > 0;
  const [prefix, setPrefix] = useState('Photo_');
  const [startNum, setStartNum] = useState(1);
  const [padDigits, setPadDigits] = useState(3);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) return;
    setPrefix('Photo_');
    setStartNum(1);
    setPadDigits(Math.max(2, String(files.length).length));
  }, [open, files.length]);

  const plan = files.map((f, idx) => ({
    id: f.id,
    oldName: f.name,
    name: buildBatchRenamedName(f.name, f.isFolder, prefix, startNum + idx, padDigits),
  }));

  return (
    <Modal open={open} onClose={onClose}>
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          if (!prefix.trim() || plan.length === 0) return;
          setBusy(true);
          try {
            await onApply(plan.map((p) => ({ id: p.id, name: p.name })));
            onClose();
          } finally {
            setBusy(false);
          }
        }}
        className="p-5 space-y-4"
      >
        <div>
          <div className="text-sm font-semibold">Batch Rename ({files.length} items)</div>
          <div className="text-xs mt-0.5" style={{ color: 'var(--ink-3)' }}>
            Original file extensions are preserved automatically.
          </div>
        </div>

        <div className="space-y-2.5 text-xs">
          <div className="space-y-1">
            <label style={{ color: 'var(--ink-3)' }}>Name prefix</label>
            <input
              type="text"
              required
              autoFocus
              value={prefix}
              onChange={(e) => setPrefix(e.target.value)}
              placeholder="e.g. Bali_2026_"
              style={{ background: 'var(--bg)', color: 'var(--ink)' }}
              className="w-full h-9.5 px-3 rounded-xl b-all text-sm focus:outline-none focus:border-[var(--primary)]"
            />
          </div>

          <div className="grid grid-cols-2 gap-2.5">
            <div className="space-y-1">
              <label style={{ color: 'var(--ink-3)' }}>Start at</label>
              <input
                type="number"
                min={0}
                max={99999}
                value={startNum}
                onChange={(e) => setStartNum(Math.max(0, Number(e.target.value) || 0))}
                style={{ background: 'var(--bg)', color: 'var(--ink)' }}
                className="w-full h-9 px-3 rounded-xl b-all text-xs mono focus:outline-none focus:border-[var(--primary)]"
              />
            </div>
            <div className="space-y-1">
              <label style={{ color: 'var(--ink-3)' }}>Digits</label>
              <select
                value={padDigits}
                onChange={(e) => setPadDigits(Number(e.target.value))}
                style={{ background: 'var(--bg)', color: 'var(--ink)' }}
                className="w-full h-9 px-2.5 rounded-xl b-all text-xs focus:outline-none focus:border-[var(--primary)]"
              >
                <option value={1}>1 (1, 2, 3)</option>
                <option value={2}>2 (01, 02, 03)</option>
                <option value={3}>3 (001, 002, 003)</option>
                <option value={4}>4 (0001, 0002)</option>
              </select>
            </div>
          </div>

          <div style={{ background: 'var(--bg)' }} className="rounded-xl b-all p-2.5 space-y-1">
            <div className="text-[11px]" style={{ color: 'var(--ink-3)' }}>
              Preview
            </div>
            {plan.slice(0, 4).map((p) => (
              <div key={p.id} className="flex items-center justify-between gap-2 text-[11px] mono">
                <span className="truncate opacity-60">{p.oldName}</span>
                <span className="shrink-0 opacity-40">→</span>
                <span className="truncate font-medium" style={{ color: 'var(--primary)' }}>
                  {p.name}
                </span>
              </div>
            ))}
            {plan.length > 4 && (
              <div className="text-[10.5px]" style={{ color: 'var(--ink-3)' }}>
                +{plan.length - 4} more items
              </div>
            )}
          </div>
        </div>

        <div className="flex justify-end gap-2 text-xs">
          <button
            type="button"
            onClick={onClose}
            style={{ background: 'var(--surface)', color: 'var(--ink)' }}
            className="h-9 px-3.5 rounded-xl font-medium whitespace-nowrap shrink-0 cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={busy || !prefix.trim()}
            style={{ background: 'var(--primary)', color: 'var(--primary-ink)' }}
            className="h-9 px-4 rounded-xl font-medium whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
          >
            {busy ? 'Renaming...' : `Rename ${files.length}`}
          </button>
        </div>
      </form>
    </Modal>
  );
}

export function MoveModal({
  accountId,
  rootFolderId,
  filesToMove,
  onClose,
  onMove,
}: {
  accountId: number;
  rootFolderId: string;
  filesToMove: FileRecord[];
  onClose: () => void;
  onMove: (fileIds: string[], parentId: string, destName: string) => Promise<void>;
}) {
  const open = filesToMove.length > 0;
  useBodyScrollLock(open);

  const [allFolders, setAllFolders] = useState<FileRecord[]>([]);
  const [loading, setLoading] = useState(false);
  const [currentId, setCurrentId] = useState<string>('root');
  const [busy, setBusy] = useState(false);
  const trailScrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    setCurrentId('root');
    setBusy(false);
    setLoading(true);
    api
      .listFolders(accountId)
      .then((res) => setAllFolders(res.folders))
      .catch(() => setAllFolders([]))
      .finally(() => setLoading(false));
  }, [accountId, open]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !busy) onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, busy, onClose]);

  const { folderById, childrenMap } = useMemo(() => {
    const movingIds = new Set(filesToMove.map((f) => f.id));
    const rawById = new Map<string, FileRecord>();
    for (const fl of allFolders) rawById.set(fl.id, fl);

    const isExcluded = (id: string): boolean => {
      let cur: string | undefined = id;
      const seen = new Set<string>();
      while (cur && !seen.has(cur)) {
        if (movingIds.has(cur)) return true;
        seen.add(cur);
        cur = rawById.get(cur)?.parentId;
      }
      return false;
    };

    const valid = allFolders.filter((fl) => !isExcluded(fl.id));
    const map = new Map<string, FileRecord>();
    for (const fl of valid) map.set(fl.id, fl);

    const kids = new Map<string, FileRecord[]>();
    const add = (pid: string, fl: FileRecord) => {
      const list = kids.get(pid);
      if (list) list.push(fl);
      else kids.set(pid, [fl]);
    };

    for (const fl of valid) {
      const pid = fl.parentId;
      if (!pid || pid === rootFolderId || pid === 'root' || !map.has(pid)) {
        add('root', fl);
      } else {
        add(pid, fl);
      }
    }

    for (const list of kids.values()) {
      list.sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }));
    }

    return { folderById: map, childrenMap: kids };
  }, [allFolders, filesToMove, rootFolderId]);

  const trail = useMemo(() => {
    const crumbs: Array<{ id: string; name: string }> = [];
    if (currentId !== 'root') {
      let cur: string | undefined = currentId;
      const seen = new Set<string>();
      while (cur && cur !== 'root' && cur !== rootFolderId && !seen.has(cur)) {
        seen.add(cur);
        const node = folderById.get(cur);
        if (!node) break;
        crumbs.unshift({ id: node.id, name: node.name });
        cur = node.parentId;
      }
    }
    crumbs.unshift({ id: 'root', name: 'My Drive' });
    return crumbs;
  }, [currentId, folderById, rootFolderId]);

  useEffect(() => {
    if (!open || trail.length <= 1) return;
    const raf = requestAnimationFrame(() => {
      const el = trailScrollRef.current;
      if (el) el.scrollTo({ left: el.scrollWidth, behavior: 'smooth' });
    });
    return () => cancelAnimationFrame(raf);
  }, [open, trail]);

  if (!open) return null;

  const currentFolder = currentId === 'root' ? null : folderById.get(currentId) || null;
  const currentName = currentFolder?.name || 'My Drive';
  const currentChildren = childrenMap.get(currentId) || [];
  const parentCrumb = trail.length > 1 ? trail[trail.length - 2] : null;

  const targetParentId = currentId === 'root' ? rootFolderId || 'root' : currentId;
  const alreadyHere =
    filesToMove.length > 0 &&
    filesToMove.every(
      (f) => f.parentId === targetParentId || (currentId === 'root' && (!f.parentId || f.parentId === 'root'))
    );

  const subtitle =
    filesToMove.length === 1 ? `Move "${filesToMove[0].name}"` : `Move ${filesToMove.length} items`;

  const handleConfirmMove = async () => {
    if (busy || alreadyHere) return;
    hapticTap();
    setBusy(true);
    try {
      await onMove(
        filesToMove.map((f) => f.id),
        targetParentId,
        currentName
      );
      onClose();
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/50 backdrop-blur-[2px] flex items-end sm:items-center justify-center sm:p-4 ios-backdrop-in"
      onClick={(e) => {
        if (e.target === e.currentTarget && !busy) onClose();
      }}
    >
      <div
        style={{ background: 'var(--card)' }}
        className="w-full sm:max-w-md h-[76dvh] sm:h-[min(72dvh,540px)] rounded-t-[22px] sm:rounded-2xl b-t sm:b-all shadow-2xl flex flex-col overflow-hidden pb-safe-sheet sm:pb-0 ios-sheet-up sm:ios-pop-in"
      >
        <div className="sm:hidden flex justify-center pt-2 pb-0.5 shrink-0">
          <div className="w-9 h-1 rounded-full" style={{ background: 'var(--border)' }} />
        </div>

        <header className="shrink-0 px-3.5 py-2.5 b-b flex items-center justify-between gap-2">
          {parentCrumb ? (
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                hapticTap();
                setCurrentId(parentCrumb.id);
              }}
              style={{ color: 'var(--primary)' }}
              className="inline-flex items-center gap-0.5 text-[13px] font-medium whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-40"
            >
              <ChevronLeft size={16} className="-ml-1" />
              <span>Back</span>
            </button>
          ) : (
            <button
              type="button"
              disabled={busy}
              onClick={onClose}
              style={{ color: 'var(--ink-2)' }}
              className="text-[13px] whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-40"
            >
              Cancel
            </button>
          )}

          <div className="min-w-0 flex-1 text-center">
            <div className="text-[14px] font-semibold truncate">{currentName}</div>
            <div className="text-[11px] truncate" style={{ color: 'var(--ink-3)' }}>
              {subtitle}
            </div>
          </div>

          <button
            type="button"
            disabled={busy || alreadyHere}
            onClick={() => void handleConfirmMove()}
            style={{ color: 'var(--primary)' }}
            className="text-[13.5px] font-semibold whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-35"
          >
            {busy ? 'Moving...' : 'Move'}
          </button>
        </header>

        {trail.length > 1 && (
          <div
            ref={trailScrollRef}
            className="shrink-0 px-4 py-2 b-b flex items-center gap-1 overflow-x-auto no-scrollbar text-[11.5px]"
          >
            {trail.map((c, idx) => {
              const isLast = idx === trail.length - 1;
              return (
                <span key={c.id} className="inline-flex items-center gap-1 shrink-0">
                  {idx > 0 && <ChevronRight size={12} style={{ color: 'var(--ink-3)' }} />}
                  <button
                    type="button"
                    disabled={isLast}
                    onClick={() => {
                      hapticTap();
                      setCurrentId(c.id);
                    }}
                    style={{ color: isLast ? 'var(--ink)' : 'var(--ink-3)' }}
                    className={`max-w-[130px] truncate ${isLast ? 'font-medium' : 'hover:underline cursor-pointer'}`}
                  >
                    {c.name}
                  </button>
                </span>
              );
            })}
          </div>
        )}

        <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain divide-y divide-[var(--border)]">
          {loading ? (
            <div className="p-4 space-y-3">
              {Array.from({ length: 5 }).map((_, i) => (
                <div key={i} className="flex items-center gap-3">
                  <div className="w-6 h-5 rounded skeleton-shimmer shrink-0" />
                  <div className="h-3.5 w-36 rounded skeleton-shimmer" />
                </div>
              ))}
            </div>
          ) : currentChildren.length === 0 ? (
            <div className="py-16 px-6 text-center space-y-1">
              <div className="text-[13px] font-medium" style={{ color: 'var(--ink-2)' }}>
                No subfolders
              </div>
              <div className="text-xs" style={{ color: 'var(--ink-3)' }}>
                {alreadyHere ? 'Items are already in this folder.' : 'Tap Move to place here.'}
              </div>
            </div>
          ) : (
            currentChildren.map((fl) => {
              const subCount = (childrenMap.get(fl.id) || []).length;
              return (
                <button
                  key={fl.id}
                  type="button"
                  onClick={() => {
                    hapticTap();
                    setCurrentId(fl.id);
                  }}
                  className="w-full px-4 py-3 flex items-center justify-between gap-3 hover:bg-[var(--hover)] active:bg-[var(--hover)] transition-colors text-left cursor-pointer"
                >
                  <span className="flex items-center gap-3 min-w-0 flex-1">
                    <MacFolderIcon size={20} locked={fl.protected} color={fl.tags?.[0]?.color} />
                    <span className="text-[13.5px] font-medium truncate">{fl.name}</span>
                  </span>
                  <span className="flex items-center gap-1 shrink-0" style={{ color: 'var(--ink-3)' }}>
                    {subCount > 0 ? (
                      <>
                        <span className="mono text-[11px]">{subCount}</span>
                        <ChevronRight size={15} />
                      </>
                    ) : (
                      <ChevronRight size={15} className="opacity-30" />
                    )}
                  </span>
                </button>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}

const TAG_COLORS = ['#2563eb', '#059669', '#d97706', '#dc2626', '#7c3aed', '#0284c7'];

export function NewTagModal({
  open,
  onClose,
  onCreate,
}: {
  open: boolean;
  onClose: () => void;
  onCreate: (name: string, color: string) => Promise<void>;
}) {
  const [name, setName] = useState('');
  const [color, setColor] = useState(TAG_COLORS[0]);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (open) {
      setName('');
      setColor(TAG_COLORS[0]);
    }
  }, [open]);

  return (
    <Modal open={open} onClose={onClose}>
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          if (!name.trim()) return;
          setBusy(true);
          try {
            await onCreate(name.trim(), color);
            onClose();
          } finally {
            setBusy(false);
          }
        }}
        className="p-5 space-y-4"
      >
        <div className="text-sm font-semibold">New Tag</div>
        <input
          type="text"
          required
          autoFocus
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="e.g. Finance, Work, Travel..."
          style={{ background: 'var(--bg)', color: 'var(--ink)' }}
          className="w-full h-10 px-3 rounded-xl b-all text-sm focus:outline-none"
        />
        <div className="flex items-center gap-2.5">
          {TAG_COLORS.map((c) => (
            <button
              key={c}
              type="button"
              onClick={() => setColor(c)}
              style={{
                background: c,
                boxShadow: color === c ? `0 0 0 2px var(--card), 0 0 0 3.5px ${c}` : undefined,
              }}
              className="w-6 h-6 rounded-full cursor-pointer transition-transform active:scale-90"
            />
          ))}
        </div>
        <div className="flex justify-end gap-2 text-xs">
          <button
            type="button"
            onClick={onClose}
            style={{ background: 'var(--surface)', color: 'var(--ink)' }}
            className="h-9 px-3.5 rounded-xl font-medium whitespace-nowrap shrink-0 cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={busy}
            style={{ background: 'var(--primary)', color: 'var(--primary-ink)' }}
            className="h-9 px-4 rounded-xl font-medium whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-60"
          >
            Create Tag
          </button>
        </div>
      </form>
    </Modal>
  );
}

export function AssignTagsModal({
  files,
  tags,
  onClose,
  onSave,
}: {
  files: FileRecord[];
  tags: Tag[];
  onClose: () => void;
  onSave: (fileIds: string[], tagIds: number[]) => Promise<void>;
}) {
  const [selected, setSelected] = useState<number[]>([]);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (files.length === 1) {
      setSelected((files[0].tags || []).map((t) => t.id));
    } else if (files.length > 1) {
      const common = (files[0].tags || [])
        .map((t) => t.id)
        .filter((id) => files.every((f) => (f.tags || []).some((t) => t.id === id)));
      setSelected(common);
    }
    setBusy(false);
  }, [files]);

  return (
    <Modal open={files.length > 0} onClose={onClose}>
      <div className="p-5 space-y-4">
        <div className="text-sm font-semibold">
          {files.length > 1 ? `Edit Tags (${files.length} items)` : 'Edit Tags'}
        </div>
        {tags.length > 0 ? (
          <div style={{ background: 'var(--bg)' }} className="rounded-xl b-all divide-y divide-[var(--border)] overflow-hidden">
            {tags.map((t) => {
              const checked = selected.includes(t.id);
              return (
                <label
                  key={t.id}
                  className="flex items-center justify-between px-3 py-2.5 text-xs hover:bg-[var(--hover)] cursor-pointer"
                >
                  <span className="flex items-center gap-2.5 min-w-0">
                    <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ background: t.color }} />
                    <span className="truncate font-medium">{t.name}</span>
                  </span>
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={() =>
                      setSelected((prev) => (checked ? prev.filter((id) => id !== t.id) : [...prev, t.id]))
                    }
                    className="accent-[var(--primary)] shrink-0"
                  />
                </label>
              );
            })}
          </div>
        ) : (
          <div className="text-xs" style={{ color: 'var(--ink-3)' }}>
            Create a tag in Locations → Tags first.
          </div>
        )}
        <div className="flex justify-end gap-2 text-xs">
          <button
            type="button"
            onClick={onClose}
            style={{ background: 'var(--surface)', color: 'var(--ink)' }}
            className="h-9 px-3.5 rounded-xl font-medium whitespace-nowrap shrink-0 cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={async () => {
              if (files.length === 0) return;
              setBusy(true);
              try {
                await onSave(
                  files.map((f) => f.id),
                  selected
                );
                onClose();
              } finally {
                setBusy(false);
              }
            }}
            style={{ background: 'var(--primary)', color: 'var(--primary-ink)' }}
            className="h-9 px-4 rounded-xl font-medium whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-60"
          >
            {busy ? 'Saving...' : 'Save'}
          </button>
        </div>
      </div>
    </Modal>
  );
}

export function CompressModal({
  filesToCompress,
  onClose,
  onCompress,
}: {
  filesToCompress: FileRecord[];
  onClose: () => void;
  onCompress: (fileIds: string[], archiveName: string) => Promise<void>;
}) {
  const open = filesToCompress.length > 0;
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) return;
    if (filesToCompress.length === 1) {
      const base = filesToCompress[0].name.replace(/\.[^.]+$/, '');
      setName(`${base}.zip`);
    } else {
      setName('Archive.zip');
    }
  }, [open, filesToCompress]);

  return (
    <Modal open={open} onClose={onClose}>
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          if (!name.trim()) return;
          setBusy(true);
          try {
            await onCompress(
              filesToCompress.map((f) => f.id),
              name.trim()
            );
            onClose();
          } finally {
            setBusy(false);
          }
        }}
        className="p-5 space-y-4"
      >
        <div>
          <div className="text-sm font-semibold">Compress to ZIP</div>
          <div className="text-xs mt-0.5" style={{ color: 'var(--ink-3)' }}>
            {filesToCompress.length === 1
              ? filesToCompress[0].name
              : `${filesToCompress.length} items selected`}
          </div>
        </div>
        <input
          type="text"
          required
          autoFocus
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="Archive.zip"
          style={{ background: 'var(--bg)', color: 'var(--ink)' }}
          className="w-full h-10 px-3 rounded-xl b-all text-sm focus:outline-none focus:border-[var(--primary)]"
        />
        <div className="flex justify-end gap-2 text-xs">
          <button
            type="button"
            onClick={onClose}
            style={{ background: 'var(--surface)', color: 'var(--ink)' }}
            className="h-9 px-3.5 rounded-xl font-medium whitespace-nowrap shrink-0 cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={busy}
            style={{ background: 'var(--primary)', color: 'var(--primary-ink)' }}
            className="h-9 px-4 rounded-xl font-medium whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-60"
          >
            {busy ? 'Compressing...' : 'Compress'}
          </button>
        </div>
      </form>
    </Modal>
  );
}

export function ConfirmDeleteModal({
  filesToDelete,
  onClose,
  onConfirm,
}: {
  filesToDelete: FileRecord[];
  onClose: () => void;
  onConfirm: (files: FileRecord[], onProgress: (done: number, total: number) => void) => Promise<void>;
}) {
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState({ done: 0, total: 0 });
  const [err, setErr] = useState('');

  useEffect(() => {
    if (filesToDelete.length > 0) {
      setBusy(false);
      setProgress({ done: 0, total: filesToDelete.length });
      setErr('');
    }
  }, [filesToDelete]);

  const count = filesToDelete.length;
  const pct = progress.total > 0 ? Math.round((progress.done / progress.total) * 100) : 0;

  return (
    <Modal open={count > 0} onClose={() => !busy && onClose()} maxWidth="sm:max-w-sm">
      <div className="p-5 space-y-4">
        <div className="space-y-1.5">
          <div className="text-[15px] font-semibold leading-snug">
            {count === 1 ? 'Delete permanently?' : `Delete ${count} items?`}
          </div>
          <p className="text-xs leading-relaxed break-words m-0" style={{ color: 'var(--ink-2)' }}>
            {count === 1
              ? `"${filesToDelete[0]?.name}" can't be recovered.`
              : `${count} items will be deleted permanently.`}
          </p>
        </div>

        {busy && (
          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-xs">
              <span style={{ color: 'var(--ink-2)' }}>Deleting permanently...</span>
              <span className="mono font-medium">
                {progress.done} / {progress.total}
              </span>
            </div>
            <div className="w-full h-1.5 rounded-full overflow-hidden" style={{ background: 'var(--surface)' }}>
              <div
                className="h-full rounded-full transition-all duration-150"
                style={{ width: `${Math.max(6, pct)}%`, background: 'var(--error)' }}
              />
            </div>
          </div>
        )}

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
                await onConfirm(filesToDelete, (done, total) => setProgress({ done, total }));
                onClose();
              } catch (e) {
                setErr(e instanceof Error ? e.message : 'Failed to delete items');
                setBusy(false);
              }
            }}
            style={{ background: 'var(--error)', color: '#ffffff' }}
            className="h-9 rounded-xl font-medium whitespace-nowrap disabled:opacity-60 cursor-pointer hover:brightness-95"
          >
            {busy ? `Deleting (${progress.done}/${progress.total})...` : 'Delete'}
          </button>
        </div>
      </div>
    </Modal>
  );
}
