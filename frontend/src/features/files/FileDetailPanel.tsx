import { Archive, Copy, FolderInput, Info, Layers, Lock, LockOpen, Play, RotateCcw, Share, Trash2 } from 'lucide-react';
import { formatBytes, formatDate, getExt, isExtractableArchive } from '../../lib/format';
import type { FileRecord } from '../../lib/types';
import { FileIcon } from '../../ui/FileIcon';
import { MediaThumb } from '../../ui/MediaThumb';

interface FileDetailContentProps {
  accountId: number;
  file: FileRecord | null;
  selectedFiles?: FileRecord[];
  onOpenFolder: (id: string) => void;
  onPreview: (f: FileRecord) => void;
  onDownload: (f: FileRecord) => void;
  onNativeShare: (f: FileRecord) => void;
  onShare: (f: FileRecord) => void;
  onCopy?: (f: FileRecord) => void;
  onEditTags: (f: FileRecord) => void;
  onCompress: (f: FileRecord) => void;
  onExtract: (f: FileRecord) => void;
  onToggleProtect: (f: FileRecord) => void;
  onRename: (f: FileRecord) => void;
  onMove: (f: FileRecord) => void;
  onTrash: (f: FileRecord) => void;
  onRestore: (f: FileRecord) => void;
  onDeletePermanent: (f: FileRecord) => void;
  onBulkNativeShare?: (files: FileRecord[]) => void;
  onBulkCopy?: (files: FileRecord[]) => void;
  onBulkCompress?: (files: FileRecord[]) => void;
  onBulkMove?: (files: FileRecord[]) => void;
  onBulkTrash?: (files: FileRecord[]) => void;
  onBulkRestore?: (files: FileRecord[]) => void;
  onBulkDeletePermanent?: (files: FileRecord[]) => void;
}

export function FileDetailContent({
  accountId,
  file,
  selectedFiles = [],
  onOpenFolder,
  onPreview,
  onDownload,
  onNativeShare,
  onShare,
  onCopy,
  onEditTags,
  onCompress,
  onExtract,
  onToggleProtect,
  onRename,
  onMove,
  onTrash,
  onRestore,
  onDeletePermanent,
  onBulkNativeShare,
  onBulkCopy,
  onBulkCompress,
  onBulkMove,
  onBulkTrash,
  onBulkRestore,
  onBulkDeletePermanent,
}: FileDetailContentProps) {
  // macOS Finder Multi-Item Inspector when >1 items are selected (prevents deleting only 1 item!)
  if (selectedFiles.length > 1) {
    const count = selectedFiles.length;
    const totalSize = selectedFiles.reduce((sum, f) => sum + (f.size || 0), 0);
    const folderCount = selectedFiles.filter((f) => f.isFolder).length;
    const fileCount = count - folderCount;
    const isTrashBatch = selectedFiles.every((f) => f.trashed);
    const canTrashTargets = selectedFiles.filter((f) => f.canTrash);
    const canDeleteTargets = selectedFiles.filter((f) => f.canDelete);
    const canMoveTargets = selectedFiles.filter((f) => f.canMove);
    const shareableFiles = selectedFiles.filter((f) => !f.isFolder);

    return (
      <div className="flex flex-col justify-between h-full">
        <div className="space-y-4">
          <div
            style={{ background: 'var(--bg)' }}
            className="h-28 rounded-xl b-all flex flex-col items-center justify-center gap-2"
          >
            <div
              className="w-12 h-12 rounded-2xl flex items-center justify-center"
              style={{ background: 'var(--primary-soft)', color: 'var(--primary)' }}
            >
              <Layers size={22} />
            </div>
            <span className="text-xs font-semibold">{count} items selected</span>
          </div>

          <div className="space-y-1.5 pt-2 b-t text-xs">
            <div className="flex justify-between">
              <span style={{ color: 'var(--ink-3)' }}>Selection</span>
              <span className="mono">
                {folderCount > 0 && `${folderCount} folder${folderCount > 1 ? 's' : ''}`}
                {folderCount > 0 && fileCount > 0 ? ' · ' : ''}
                {fileCount > 0 && `${fileCount} file${fileCount > 1 ? 's' : ''}`}
              </span>
            </div>
            <div className="flex justify-between">
              <span style={{ color: 'var(--ink-3)' }}>Total Size</span>
              <span className="mono">{formatBytes(totalSize)}</span>
            </div>
          </div>
        </div>

        <div className="pt-4 mt-4 b-t space-y-2">
          {isTrashBatch ? (
            <>
              {canTrashTargets.length > 0 && onBulkRestore && (
                <button
                  type="button"
                  onClick={() => onBulkRestore(canTrashTargets)}
                  style={{ background: 'var(--primary)', color: 'var(--primary-ink)' }}
                  className="w-full h-11 sm:h-9 px-3 rounded-xl text-[13px] sm:text-xs font-medium whitespace-nowrap inline-flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <RotateCcw size={13} />
                  <span>Restore {canTrashTargets.length} Items</span>
                </button>
              )}
              {canDeleteTargets.length > 0 && onBulkDeletePermanent && (
                <button
                  type="button"
                  onClick={() => onBulkDeletePermanent(canDeleteTargets)}
                  style={{ color: 'var(--error)', background: 'var(--card)' }}
                  className="w-full h-11 sm:h-9 px-3 rounded-xl b-all text-[13px] sm:text-xs font-medium whitespace-nowrap inline-flex items-center justify-center gap-1.5 hover:bg-red-500/10 cursor-pointer"
                >
                  <Trash2 size={13} />
                  <span>Delete ({canDeleteTargets.length})</span>
                </button>
              )}
            </>
          ) : (
            <>
              {shareableFiles.length > 0 && onBulkNativeShare && (
                <button
                  type="button"
                  onClick={() => onBulkNativeShare(shareableFiles)}
                  style={{ background: 'var(--primary)', color: 'var(--primary-ink)' }}
                  className="w-full h-11 sm:h-9 px-3 rounded-xl text-[13px] sm:text-xs font-medium whitespace-nowrap inline-flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <Share size={13} />
                  <span>Send {shareableFiles.length} Files</span>
                </button>
              )}
              {onBulkCopy && (
                <button
                  type="button"
                  onClick={() => onBulkCopy(selectedFiles)}
                  style={{ background: 'var(--card)', color: 'var(--ink)' }}
                  className="w-full h-11 sm:h-9 px-3 rounded-xl b-all text-[13px] sm:text-xs font-medium whitespace-nowrap inline-flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <Copy size={13} />
                  <span>Copy {count} Items</span>
                </button>
              )}
              {onBulkCompress && (
                <button
                  type="button"
                  onClick={() => onBulkCompress(selectedFiles)}
                  style={{ background: 'var(--card)', color: 'var(--ink)' }}
                  className="w-full h-11 sm:h-9 px-3 rounded-xl b-all text-[13px] sm:text-xs font-medium whitespace-nowrap inline-flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <Archive size={13} />
                  <span>Compress ({count})</span>
                </button>
              )}
              <div className="flex gap-2 sm:gap-1.5">
                {canMoveTargets.length > 0 && onBulkMove && (
                  <button
                    type="button"
                    onClick={() => onBulkMove(canMoveTargets)}
                    style={{ background: 'var(--card)', color: 'var(--ink-2)' }}
                    className="flex-1 h-10 sm:h-8 rounded-xl sm:rounded-lg b-all text-xs whitespace-nowrap inline-flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <FolderInput size={13} />
                    <span>Move</span>
                  </button>
                )}
                {canTrashTargets.length > 0 && onBulkTrash && (
                  <button
                    type="button"
                    onClick={() => onBulkTrash(canTrashTargets)}
                    style={{ background: 'var(--card)', color: 'var(--error)' }}
                    className="flex-1 h-10 sm:h-8 rounded-xl sm:rounded-lg b-all text-xs whitespace-nowrap inline-flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <Trash2 size={13} />
                    <span>Trash ({canTrashTargets.length})</span>
                  </button>
                )}
              </div>
            </>
          )}
        </div>
      </div>
    );
  }

  if (!file) {
    return (
      <div
        className="flex flex-col items-center justify-center h-full text-center py-12 space-y-1.5"
        style={{ color: 'var(--ink-3)' }}
      >
        <Info size={24} className="opacity-50" />
        <div className="text-xs font-medium" style={{ color: 'var(--ink-2)' }}>
          No selection
        </div>
        <div className="text-xs leading-relaxed">Select an item to view details.</div>
      </div>
    );
  }

  const hasPreviewThumb =
    !file.isFolder && (file.fileType === 'image' || file.fileType === 'video' || Boolean(file.thumbnailLink));

  return (
    <div className="flex flex-col justify-between h-full">
      <div className="space-y-4">
        {hasPreviewThumb ? (
          <div
            onClick={() => onPreview(file)}
            style={{ background: 'var(--bg)' }}
            className="relative rounded-xl overflow-hidden cursor-pointer b-all flex items-center justify-center min-h-[112px]"
          >
            <MediaThumb
              accountId={accountId}
              file={file}
              className="w-full h-auto max-h-72 object-contain block"
              iconSize={36}
            />
            {file.fileType === 'video' && (
              <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
                <span className="w-10 h-10 rounded-full bg-black/50 text-white flex items-center justify-center pl-0.5">
                  <Play size={16} fill="currentColor" />
                </span>
              </div>
            )}
          </div>
        ) : (
          <div
            style={{ background: 'var(--bg)' }}
            className="h-28 rounded-xl b-all flex flex-col items-center justify-center gap-2"
          >
            <FileIcon fileType={file.fileType} size={file.isFolder ? 56 : 36} locked={file.isFolder && file.protected} />
            {!file.isFolder && (
              <span className="mono text-[11px]" style={{ color: 'var(--ink-3)' }}>
                {getExt(file.name)}
              </span>
            )}
          </div>
        )}

        <div className="space-y-1">
          <div className="font-semibold text-sm break-words leading-snug">{file.name}</div>
          {((file.isFolder && file.protected) || !file.ownedByMe) && (
            <div className="flex flex-wrap items-center gap-1.5 text-xs" style={{ color: 'var(--ink-3)' }}>
              {file.isFolder && file.protected && (
                <span
                  className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-medium"
                  style={{ background: 'var(--primary-soft)', color: 'var(--primary)' }}
                >
                  <Lock size={10} />
                  Protected
                </span>
              )}
              {!file.ownedByMe && (
                <span
                  className="px-1.5 py-0.5 rounded text-[10px] font-medium b-all"
                  style={{ background: 'var(--bg)', color: 'var(--ink-2)' }}
                >
                  {file.canRename || file.canTrash ? 'Shared' : 'Shared · View only'}
                </span>
              )}
            </div>
          )}
        </div>

        {/* Tags */}
        <div className="space-y-1.5">
          <div className="flex items-center justify-between text-xs">
            <span style={{ color: 'var(--ink-3)' }}>Tags</span>
            <button
              type="button"
              onClick={() => onEditTags(file)}
              style={{ color: 'var(--primary)' }}
              className="text-xs hover:underline cursor-pointer"
            >
              + Edit Tags
            </button>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {file.tags && file.tags.length > 0 ? (
              file.tags.map((t) => (
                <span
                  key={t.id}
                  style={{ background: 'var(--bg)' }}
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] b-all"
                >
                  <span className="w-2 h-2 rounded-full" style={{ background: t.color }} />
                  {t.name}
                </span>
              ))
            ) : (
              <span className="text-xs" style={{ color: 'var(--ink-3)' }}>
                No tags
              </span>
            )}
          </div>
        </div>

        <div className="space-y-1.5 pt-3 b-t text-xs">
          <div className="flex justify-between">
            <span style={{ color: 'var(--ink-3)' }}>Size</span>
            <span className="mono">{file.isFolder && file.size === 0 ? 'Empty' : formatBytes(file.size)}</span>
          </div>
          {file.isFolder && typeof file.itemCount === 'number' && (
            <div className="flex justify-between">
              <span style={{ color: 'var(--ink-3)' }}>Items</span>
              <span className="mono">
                {file.itemCount} {file.itemCount === 1 ? 'item' : 'items'}
              </span>
            </div>
          )}
          <div className="flex justify-between">
            <span style={{ color: 'var(--ink-3)' }}>Modified</span>
            <span className="mono">{formatDate(file.modifiedTime)}</span>
          </div>
          {file.md5Checksum && (
            <div className="flex justify-between">
              <span style={{ color: 'var(--ink-3)' }}>MD5</span>
              <span className="mono" style={{ color: 'var(--ink-3)' }}>
                {file.md5Checksum.slice(0, 12)}…
              </span>
            </div>
          )}
        </div>
      </div>

      <div className="pt-4 mt-4 b-t space-y-2">
        {file.trashed ? (
          <>
            {file.canTrash && (
              <button
                type="button"
                onClick={() => onRestore(file)}
                style={{ background: 'var(--primary)', color: 'var(--primary-ink)' }}
                className="w-full h-11 sm:h-9 px-3 rounded-xl text-[13px] sm:text-xs font-medium whitespace-nowrap cursor-pointer"
              >
                Restore
              </button>
            )}
            {file.canDelete && (
              <button
                type="button"
                onClick={() => onDeletePermanent(file)}
                style={{ color: 'var(--error)', background: 'var(--card)' }}
                className="w-full h-11 sm:h-9 px-3 rounded-xl b-all text-[13px] sm:text-xs font-medium whitespace-nowrap cursor-pointer"
              >
                Delete
              </button>
            )}
          </>
        ) : (
          <>
            {file.isFolder ? (
              <>
                <div className="grid grid-cols-2 gap-2 sm:gap-1.5">
                  <button
                    type="button"
                    onClick={() => onOpenFolder(file.id)}
                    style={{ background: 'var(--primary)', color: 'var(--primary-ink)' }}
                    className="h-11 sm:h-9 px-3 rounded-xl text-[13px] sm:text-xs font-medium whitespace-nowrap cursor-pointer"
                  >
                    Open
                  </button>
                  <button
                    type="button"
                    onClick={() => onShare(file)}
                    style={{ background: 'var(--primary-soft)', color: 'var(--primary)' }}
                    className="h-11 sm:h-9 px-3 rounded-xl text-[13px] sm:text-xs font-medium whitespace-nowrap cursor-pointer hover:opacity-85"
                  >
                    Share
                  </button>
                </div>
                <div className="grid grid-cols-3 gap-2 sm:gap-1.5">
                  <button
                    type="button"
                    onClick={() => onDownload(file)}
                    style={{ background: 'var(--surface)', color: 'var(--ink)' }}
                    className="h-10 sm:h-8 px-2 rounded-xl sm:rounded-lg text-xs sm:text-[11px] font-medium whitespace-nowrap flex items-center justify-center hover:opacity-85 cursor-pointer"
                  >
                    Save .zip
                  </button>
                  <button
                    type="button"
                    onClick={() => onCompress(file)}
                    style={{ background: 'var(--card)', color: 'var(--ink)' }}
                    className="h-10 sm:h-8 px-2 rounded-xl sm:rounded-lg b-all text-xs sm:text-[11px] font-medium whitespace-nowrap cursor-pointer"
                  >
                    Zip
                  </button>
                  <button
                    type="button"
                    onClick={() => onToggleProtect(file)}
                    style={
                      file.protected
                        ? { background: 'var(--primary-soft)', color: 'var(--primary)' }
                        : { background: 'var(--surface)', color: 'var(--ink)' }
                    }
                    className="h-10 sm:h-8 px-2 rounded-xl sm:rounded-lg text-xs sm:text-[11px] font-medium whitespace-nowrap inline-flex items-center justify-center gap-1 cursor-pointer hover:opacity-85"
                  >
                    {file.protected ? <LockOpen size={12} /> : <Lock size={12} />}
                    <span>{file.protected ? 'Unlock' : 'Lock'}</span>
                  </button>
                </div>
              </>
            ) : (
              <>
                <div className="grid grid-cols-2 gap-2 sm:gap-1.5">
                  <button
                    type="button"
                    onClick={() => onPreview(file)}
                    style={{ background: 'var(--primary)', color: 'var(--primary-ink)' }}
                    className="h-11 sm:h-9 px-3 rounded-xl text-[13px] sm:text-xs font-medium whitespace-nowrap cursor-pointer"
                  >
                    Quick Look
                  </button>
                  <button
                    type="button"
                    title="Send via AirDrop or apps"
                    onClick={() => onNativeShare(file)}
                    style={{ background: 'var(--primary-soft)', color: 'var(--primary)' }}
                    className="h-11 sm:h-9 px-3 rounded-xl text-[13px] sm:text-xs font-medium whitespace-nowrap inline-flex items-center justify-center gap-1.5 cursor-pointer hover:opacity-85"
                  >
                    <Share size={13} />
                    <span>Send</span>
                  </button>
                </div>
                <div className="grid grid-cols-3 gap-2 sm:gap-1.5">
                  <button
                    type="button"
                    onClick={() => onShare(file)}
                    style={{ background: 'var(--card)', color: 'var(--ink)' }}
                    className="h-10 sm:h-8 px-2 rounded-xl sm:rounded-lg b-all text-xs sm:text-[11px] font-medium whitespace-nowrap cursor-pointer hover:opacity-85"
                  >
                    Link
                  </button>
                  <button
                    type="button"
                    onClick={() => onDownload(file)}
                    style={{ background: 'var(--surface)', color: 'var(--ink)' }}
                    className="h-10 sm:h-8 px-2 rounded-xl sm:rounded-lg text-xs sm:text-[11px] font-medium whitespace-nowrap flex items-center justify-center hover:opacity-85 cursor-pointer"
                  >
                    Save
                  </button>
                  {isExtractableArchive(file.name) ? (
                    <button
                      type="button"
                      onClick={() => onExtract(file)}
                      style={{ background: 'var(--primary-soft)', color: 'var(--primary)' }}
                      className="h-10 sm:h-8 px-2 rounded-xl sm:rounded-lg text-xs sm:text-[11px] font-medium whitespace-nowrap cursor-pointer hover:opacity-85"
                    >
                      Extract
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => onCompress(file)}
                      style={{ background: 'var(--surface)', color: 'var(--ink)' }}
                      className="h-10 sm:h-8 px-2 rounded-xl sm:rounded-lg text-xs sm:text-[11px] font-medium whitespace-nowrap cursor-pointer hover:opacity-85"
                    >
                      Zip
                    </button>
                  )}
                </div>
              </>
            )}

            {(onCopy || file.canRename || file.canMove || file.canTrash) && (
              <div className="flex gap-1.5 pt-1 text-xs">
                {onCopy && (
                  <button
                    type="button"
                    onClick={() => onCopy(file)}
                    style={{ background: 'var(--card)', color: 'var(--ink-2)' }}
                    className="flex-1 h-10 sm:h-8 rounded-xl sm:rounded-lg b-all whitespace-nowrap hover:opacity-80 cursor-pointer"
                  >
                    Copy
                  </button>
                )}
                {file.canRename && (
                  <button
                    type="button"
                    onClick={() => onRename(file)}
                    style={{ background: 'var(--card)', color: 'var(--ink-2)' }}
                    className="flex-1 h-10 sm:h-8 rounded-xl sm:rounded-lg b-all whitespace-nowrap hover:opacity-80 cursor-pointer"
                  >
                    Rename
                  </button>
                )}
                {file.canMove && (
                  <button
                    type="button"
                    onClick={() => onMove(file)}
                    style={{ background: 'var(--card)', color: 'var(--ink-2)' }}
                    className="flex-1 h-10 sm:h-8 rounded-xl sm:rounded-lg b-all whitespace-nowrap hover:opacity-80 cursor-pointer"
                  >
                    Move
                  </button>
                )}
                {file.canTrash && (
                  <button
                    type="button"
                    onClick={() => onTrash(file)}
                    style={{ background: 'var(--card)', color: 'var(--error)' }}
                    className="flex-1 h-10 sm:h-8 rounded-xl sm:rounded-lg b-all whitespace-nowrap hover:opacity-80 cursor-pointer"
                  >
                    Trash
                  </button>
                )}
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}
