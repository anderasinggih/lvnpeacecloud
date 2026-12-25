import { useEffect, useState } from 'react';
import { AlertTriangle, Folder } from 'lucide-react';
import { api } from '../../lib/api';
import type { FileRecord, Tag } from '../../lib/types';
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
          <button type="button" onClick={onClose} className="px-3.5 py-2 rounded-lg b-all cursor-pointer">
            Cancel
          </button>
          <button
            type="submit"
            disabled={busy}
            style={{ background: 'var(--primary)', color: 'var(--primary-ink)' }}
            className="px-4 py-2 rounded-lg font-medium cursor-pointer"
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
          <button type="button" onClick={onClose} className="px-3.5 py-2 rounded-lg b-all cursor-pointer">
            Cancel
          </button>
          <button
            type="submit"
            disabled={busy}
            style={{ background: 'var(--primary)', color: 'var(--primary-ink)' }}
            className="px-4 py-2 rounded-lg font-medium cursor-pointer"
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
          <button type="button" onClick={onClose} className="px-3.5 py-2 rounded-lg b-all cursor-pointer">
            Cancel
          </button>
          <button
            type="submit"
            disabled={busy || !prefix.trim()}
            style={{ background: 'var(--primary)', color: 'var(--primary-ink)' }}
            className="px-4 py-2 rounded-lg font-medium cursor-pointer disabled:opacity-50"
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
  onMove: (fileIds: string[], parentId: string) => Promise<void>;
}) {
  const [folders, setFolders] = useState<FileRecord[]>([]);
  const open = filesToMove.length > 0;

  useEffect(() => {
    if (!open) return;
    const movingIds = new Set(filesToMove.map((f) => f.id));
    api
      .listFolders(accountId)
      .then((res) => setFolders(res.folders.filter((fl) => !movingIds.has(fl.id))))
      .catch(() => {});
  }, [accountId, open, filesToMove]);

  const title =
    filesToMove.length === 1 ? `Move "${filesToMove[0].name}"` : `Move ${filesToMove.length} items`;
  const singleParent = filesToMove.length === 1 ? filesToMove[0].parentId : '';

  return (
    <Modal open={open} onClose={onClose}>
      <div className="p-5 space-y-4">
        <div className="text-sm font-semibold truncate">{title}</div>
        <div className="space-y-1.5 max-h-60 overflow-y-auto">
          <button
            type="button"
            onClick={async () => {
              await onMove(
                filesToMove.map((f) => f.id),
                rootFolderId || 'root'
              );
              onClose();
            }}
            style={{ background: singleParent === rootFolderId ? 'var(--selected)' : 'var(--bg)' }}
            className="w-full flex items-center gap-2 px-3 py-2.5 rounded-xl b-all text-left text-xs hover:opacity-80 cursor-pointer"
          >
            <Folder size={15} style={{ color: 'var(--primary)' }} />
            <span>My Drive (Root)</span>
          </button>
          {folders.map((fl) => (
            <button
              key={fl.id}
              type="button"
              onClick={async () => {
                await onMove(
                  filesToMove.map((f) => f.id),
                  fl.id
                );
                onClose();
              }}
              style={{ background: singleParent === fl.id ? 'var(--selected)' : 'var(--bg)' }}
              className="w-full flex items-center gap-2 px-3 py-2.5 rounded-xl b-all text-left text-xs hover:opacity-80 cursor-pointer"
            >
              <Folder size={15} style={{ color: 'var(--primary)' }} />
              <span className="truncate">{fl.name}</span>
            </button>
          ))}
        </div>
        <div className="flex justify-end">
          <button type="button" onClick={onClose} className="px-3.5 py-1.5 rounded-lg b-all text-xs cursor-pointer">
            Close
          </button>
        </div>
      </div>
    </Modal>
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
        <div className="flex items-center gap-2">
          {TAG_COLORS.map((c) => (
            <button
              key={c}
              type="button"
              onClick={() => setColor(c)}
              className={`w-6 h-6 rounded-full cursor-pointer ${color === c ? 'ring-2 ring-offset-2 ring-blue-500' : ''}`}
              style={{ background: c }}
            />
          ))}
        </div>
        <div className="flex justify-end gap-2 text-xs">
          <button type="button" onClick={onClose} className="px-3.5 py-2 rounded-lg b-all cursor-pointer">
            Cancel
          </button>
          <button
            type="submit"
            disabled={busy}
            style={{ background: 'var(--primary)', color: 'var(--primary-ink)' }}
            className="px-4 py-2 rounded-lg font-medium cursor-pointer"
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
        <div className="space-y-1.5">
          {tags.map((t) => {
            const checked = selected.includes(t.id);
            return (
              <label
                key={t.id}
                style={{ background: 'var(--bg)' }}
                className="flex items-center justify-between px-3 py-2.5 rounded-xl b-all text-xs cursor-pointer"
              >
                <span className="flex items-center gap-2">
                  <span className="w-2.5 h-2.5 rounded-full" style={{ background: t.color }} />
                  <span>{t.name}</span>
                </span>
                <input
                  type="checkbox"
                  checked={checked}
                  onChange={() =>
                    setSelected((prev) => (checked ? prev.filter((id) => id !== t.id) : [...prev, t.id]))
                  }
                  className="accent-blue-600"
                />
              </label>
            );
          })}
          {tags.length === 0 && (
            <div className="text-xs" style={{ color: 'var(--ink-3)' }}>
              Create a tag in Locations → Tags first.
            </div>
          )}
        </div>
        <div className="flex justify-end gap-2 text-xs">
          <button type="button" onClick={onClose} className="px-3.5 py-2 rounded-lg b-all cursor-pointer">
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
            className="px-4 py-2 rounded-lg font-medium cursor-pointer disabled:opacity-60"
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
          <button type="button" onClick={onClose} className="px-3.5 py-2 rounded-lg b-all cursor-pointer">
            Cancel
          </button>
          <button
            type="submit"
            disabled={busy}
            style={{ background: 'var(--primary)', color: 'var(--primary-ink)' }}
            className="px-4 py-2 rounded-lg font-medium whitespace-nowrap cursor-pointer disabled:opacity-60"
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
        <div className="flex items-start gap-3">
          <div
            className="w-10 h-10 rounded-xl flex items-center justify-center shrink-0"
            style={{ background: 'rgba(255, 69, 58, 0.14)', color: 'var(--error)' }}
          >
            <AlertTriangle size={18} />
          </div>
          <div className="min-w-0 space-y-1">
            <div className="text-sm font-semibold">
              {count === 1 ? 'Delete permanently?' : `Delete ${count} items?`}
            </div>
            <p className="text-xs leading-relaxed break-words" style={{ color: 'var(--ink-2)' }}>
              {count === 1
                ? `"${filesToDelete[0]?.name}" can't be recovered.`
                : `${count} items will be deleted permanently.`}
            </p>
          </div>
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
