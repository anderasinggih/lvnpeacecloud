import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { LiquiGlass } from '@liqui-design/glass';
import {
  Archive,
  ClipboardPaste,
  Copy,
  Download,
  Eye,
  FolderInput,
  FolderOpen,
  FolderPlus,
  FolderTree,
  LayoutGrid,
  Link2,
  List,
  Lock,
  LockOpen,
  PackageOpen,
  Pencil,
  RefreshCw,
  RotateCcw,
  Scissors,
  Share,
  Star,
  Tag,
  Trash2,
  Upload,
} from 'lucide-react';
import { isExtractableArchive } from '../../lib/format';
import type { FileRecord, ViewMode } from '../../lib/types';

export interface ContextMenuState {
  x: number;
  y: number;
  file: FileRecord | null;
}

interface ContextMenuProps {
  menu: ContextMenuState | null;
  view: ViewMode;
  selectedCount: number;
  clipboardCount: number;
  clipboardMode: 'copy' | 'cut' | null;
  canPasteHere: boolean;
  canOrganize?: boolean;
  isMember?: boolean;
  canWrite?: boolean;
  onClose: () => void;
  onOpenFolder: (id: string) => void;
  onOrganizeFolder?: (folderId: string, folderName: string) => void;
  onOrganizeCurrent?: () => void;
  onPreview: (f: FileRecord) => void;
  onDownload: (f: FileRecord) => void;
  onNativeShare: (f: FileRecord) => void;
  onShare: (f: FileRecord) => void;
  onCopy: (f: FileRecord) => void;
  onCut: (f: FileRecord) => void;
  onPaste: () => void;
  onToggleStar: (f: FileRecord) => void;
  onEditTags: (f: FileRecord) => void;
  onRename: (f: FileRecord) => void;
  onBatchRename?: () => void;
  onMove: (f: FileRecord) => void;
  onCompress: (f: FileRecord) => void;
  onExtract: (f: FileRecord) => void;
  onToggleProtect: (f: FileRecord) => void;
  onTrash: (f: FileRecord) => void;
  onRestore: (f: FileRecord) => void;
  onDeletePermanent: (f: FileRecord) => void;
  onNewFolder: () => void;
  onUpload: () => void;
  onUploadFolder: () => void;
  onSync: () => void;
  onToggleView: () => void;
}

export function ContextMenu({
  menu,
  view,
  selectedCount,
  clipboardCount,
  clipboardMode,
  canPasteHere,
  canOrganize = false,
  isMember = false,
  canWrite = true,
  onClose,
  onOpenFolder,
  onOrganizeFolder,
  onOrganizeCurrent,
  onPreview,
  onDownload,
  onNativeShare,
  onShare,
  onCopy,
  onCut,
  onPaste,
  onToggleStar,
  onEditTags,
  onRename,
  onBatchRename,
  onMove,
  onCompress,
  onExtract,
  onToggleProtect,
  onTrash,
  onRestore,
  onDeletePermanent,
  onNewFolder,
  onUpload,
  onUploadFolder,
  onSync,
  onToggleView,
}: ContextMenuProps) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ left: 0, top: 0 });

  useLayoutEffect(() => {
    if (!menu || !ref.current) return;
    const rect = ref.current.getBoundingClientRect();
    const pad = 10;
    const left = Math.min(menu.x, window.innerWidth - rect.width - pad);
    const top = Math.min(menu.y, window.innerHeight - rect.height - pad);
    setPos({ left: Math.max(pad, left), top: Math.max(pad, top) });
  }, [menu]);

  useEffect(() => {
    if (!menu) return;
    const onDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) onClose();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('mousedown', onDown);
    window.addEventListener('keydown', onKey);
    window.addEventListener('scroll', onClose, true);
    return () => {
      window.removeEventListener('mousedown', onDown);
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('scroll', onClose, true);
    };
  }, [menu, onClose]);

  if (!menu) return null;

  const itemCls =
    'w-full flex items-center gap-2.5 px-2.5 py-1.5 rounded-lg text-xs text-left whitespace-nowrap transition-colors hover:bg-[var(--primary)] hover:text-white cursor-pointer';

  const run = (fn: () => void) => {
    onClose();
    fn();
  };

  const f = menu.file;
  const isBulk = Boolean(f) && selectedCount > 1;

  return (
    <LiquiGlass
      ref={ref}
      radius={16}
      frost={0.46}
      refraction={40}
      bezel={12}
      elevated
      style={{ left: pos.left, top: pos.top }}
      onContextMenu={(e) => e.preventDefault()}
      className="fixed z-50 min-w-[196px] select-none"
      contentClassName="p-1.5 space-y-0.5"
    >
      {!f ? (
        <>
          {canPasteHere && canWrite && clipboardCount > 0 && (
            <>
              <button type="button" className={itemCls} onClick={() => run(onPaste)}>
                <ClipboardPaste size={14} />
                <span className="flex-1">
                  {clipboardMode === 'cut'
                    ? `Move ${clipboardCount === 1 ? 'Item' : `${clipboardCount} Items`} Here`
                    : `Paste ${clipboardCount === 1 ? 'Item' : `${clipboardCount} Items`}`}
                </span>
                <span className="text-[10px] opacity-55">⌘V</span>
              </button>
              <div className="my-1 b-t" />
            </>
          )}
          {canWrite && (
            <>
              <button type="button" className={itemCls} onClick={() => run(onNewFolder)}>
                <FolderPlus size={14} />
                <span>New Folder</span>
              </button>
              <button type="button" className={itemCls} onClick={() => run(onUpload)}>
                <Upload size={14} />
                <span>Upload Files</span>
              </button>
              <button type="button" className={itemCls} onClick={() => run(onUploadFolder)}>
                <FolderOpen size={14} />
                <span>Upload Folder…</span>
              </button>
            </>
          )}
          {canOrganize && onOrganizeCurrent && (
            <button type="button" className={itemCls} onClick={() => run(onOrganizeCurrent)}>
              <FolderTree size={14} />
              <span>Organize Folder…</span>
            </button>
          )}
          {!isMember && (
            <button type="button" className={itemCls} onClick={() => run(onSync)}>
              <RefreshCw size={14} />
              <span>Sync Now</span>
            </button>
          )}
          {(canWrite || !isMember) && <div className="my-1 b-t" />}
          <button type="button" className={itemCls} onClick={() => run(onToggleView)}>
            {view === 'grid' ? <List size={14} /> : <LayoutGrid size={14} />}
            <span>Switch to {view === 'grid' ? 'List' : 'Grid'} View</span>
          </button>
        </>
      ) : f.trashed ? (
        <>
          {f.canTrash && (
            <button type="button" className={itemCls} onClick={() => run(() => onRestore(f))}>
              <RotateCcw size={14} />
              <span>{isBulk ? `Restore ${selectedCount} items` : 'Restore'}</span>
            </button>
          )}
          {f.canDelete && (
            <button
              type="button"
              style={{ color: 'var(--error)' }}
              className="w-full flex items-center gap-2.5 px-2.5 py-1.5 rounded-lg text-xs text-left whitespace-nowrap transition-colors hover:bg-red-600 hover:text-white cursor-pointer"
              onClick={() => run(() => onDeletePermanent(f))}
            >
              <Trash2 size={14} />
              <span>{isBulk ? `Delete ${selectedCount} items` : 'Delete'}</span>
            </button>
          )}
          {!f.canTrash && !f.canDelete && (
            <div className="px-2.5 py-1.5 text-xs" style={{ color: 'var(--ink-3)' }}>
              View only
            </div>
          )}
        </>
      ) : (
        <>
          {f.isFolder ? (
            <>
              <button type="button" className={itemCls} onClick={() => run(() => onOpenFolder(f.id))}>
                <FolderOpen size={14} />
                <span>Open</span>
              </button>
              <button type="button" className={itemCls} onClick={() => run(() => onDownload(f))}>
                <Download size={14} />
                <span>Download (.zip)</span>
              </button>
              {(!isMember || f.canRename) && (
                <button type="button" className={itemCls} onClick={() => run(() => onShare(f))}>
                  <Link2 size={14} />
                  <span>Share Link</span>
                </button>
              )}
              {canOrganize && onOrganizeFolder && !f.protected && (
                <button type="button" className={itemCls} onClick={() => run(() => onOrganizeFolder(f.id, f.name))}>
                  <FolderTree size={14} />
                  <span>Organize…</span>
                </button>
              )}
              {!isMember && (
                <button type="button" className={itemCls} onClick={() => run(() => onToggleProtect(f))}>
                  {f.protected ? <LockOpen size={14} /> : <Lock size={14} />}
                  <span>{f.protected ? 'Unprotect' : 'Protect'}</span>
                </button>
              )}
            </>
          ) : (
            <>
              <button type="button" className={itemCls} onClick={() => run(() => onPreview(f))}>
                <Eye size={14} />
                <span>Quick Look</span>
              </button>
              <button type="button" className={itemCls} onClick={() => run(() => onNativeShare(f))}>
                <Share size={14} />
                <span>Send…</span>
              </button>
              <button type="button" className={itemCls} onClick={() => run(() => onDownload(f))}>
                <Download size={14} />
                <span>Download</span>
              </button>
              {(!isMember || f.canRename) && (
                <button type="button" className={itemCls} onClick={() => run(() => onShare(f))}>
                  <Link2 size={14} />
                  <span>Share Link</span>
                </button>
              )}
            </>
          )}

          <button type="button" className={itemCls} onClick={() => run(() => onCopy(f))}>
            <Copy size={14} />
            <span className="flex-1">{isBulk ? `Copy ${selectedCount} items` : 'Copy'}</span>
            <span className="text-[10px] opacity-55">⌘C</span>
          </button>
          {f.canMove && (
            <button type="button" className={itemCls} onClick={() => run(() => onCut(f))}>
              <Scissors size={14} />
              <span className="flex-1">{isBulk ? `Cut ${selectedCount} items` : 'Cut'}</span>
              <span className="text-[10px] opacity-55">⌘X</span>
            </button>
          )}

          {(!isMember || f.canRename) && (
            <>
              <div className="my-1 b-t" />

              <button type="button" className={itemCls} onClick={() => run(() => onToggleStar(f))}>
                <Star size={14} fill={f.starred ? 'currentColor' : 'none'} />
                <span>{f.starred ? 'Unstar' : 'Star'}</span>
              </button>
              <button type="button" className={itemCls} onClick={() => run(() => onEditTags(f))}>
                <Tag size={14} />
                <span>Tags</span>
              </button>
              <button type="button" className={itemCls} onClick={() => run(() => onCompress(f))}>
                <Archive size={14} />
                <span>{isBulk ? `Compress ${selectedCount} items` : 'Compress'}</span>
              </button>
              {!f.isFolder && isExtractableArchive(f.name) && (
                <button type="button" className={itemCls} onClick={() => run(() => onExtract(f))}>
                  <PackageOpen size={14} />
                  <span>Extract</span>
                </button>
              )}
            </>
          )}

          {(f.canRename || f.canMove || f.canTrash) && <div className="my-1 b-t" />}

          {f.canRename && (
            <button
              type="button"
              className={itemCls}
              onClick={() => run(() => (isBulk && onBatchRename ? onBatchRename() : onRename(f)))}
            >
              <Pencil size={14} />
              <span>{isBulk && onBatchRename ? `Batch Rename (${selectedCount})` : 'Rename'}</span>
            </button>
          )}
          {f.canMove && (
            <button type="button" className={itemCls} onClick={() => run(() => onMove(f))}>
              <FolderInput size={14} />
              <span>Move to…</span>
            </button>
          )}
          {f.canTrash && (
            <button
              type="button"
              style={{ color: 'var(--error)' }}
              className="w-full flex items-center gap-2.5 px-2.5 py-1.5 rounded-lg text-xs text-left whitespace-nowrap transition-colors hover:bg-red-600 hover:text-white cursor-pointer"
              onClick={() => run(() => onTrash(f))}
            >
              <Trash2 size={14} />
              <span>{isBulk ? `Move ${selectedCount} items to Trash` : 'Move to Trash'}</span>
            </button>
          )}
        </>
      )}
    </LiquiGlass>
  );
}
