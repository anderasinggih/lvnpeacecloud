import { useEffect, useState } from 'react';
import { Folder } from 'lucide-react';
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
  file,
  tags,
  onClose,
  onSave,
}: {
  file: FileRecord | null;
  tags: Tag[];
  onClose: () => void;
  onSave: (fileId: string, tagIds: number[]) => Promise<void>;
}) {
  const [selected, setSelected] = useState<number[]>([]);

  useEffect(() => {
    if (file) setSelected((file.tags || []).map((t) => t.id));
  }, [file]);

  return (
    <Modal open={Boolean(file)} onClose={onClose}>
      <div className="p-5 space-y-4">
        <div className="text-sm font-semibold">Edit Tags</div>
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
              Create a tag in the sidebar first.
            </div>
          )}
        </div>
        <div className="flex justify-end gap-2 text-xs">
          <button type="button" onClick={onClose} className="px-3.5 py-2 rounded-lg b-all cursor-pointer">
            Cancel
          </button>
          <button
            type="button"
            onClick={async () => {
              if (!file) return;
              await onSave(file.id, selected);
              onClose();
            }}
            style={{ background: 'var(--primary)', color: 'var(--primary-ink)' }}
            className="px-4 py-2 rounded-lg font-medium cursor-pointer"
          >
            Save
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
