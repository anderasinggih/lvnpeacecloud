import { Info, Lock, LockOpen, Share } from 'lucide-react';
import { api } from '../../lib/api';
import { formatBytes, formatDate, getExt, isExtractableArchive } from '../../lib/format';
import type { FileRecord } from '../../lib/types';
import { FileIcon } from '../../ui/FileIcon';

interface FileDetailContentProps {
  accountId: number;
  file: FileRecord | null;
  onOpenFolder: (id: string) => void;
  onPreview: (f: FileRecord) => void;
  onNativeShare: (f: FileRecord) => void;
  onShare: (f: FileRecord) => void;
  onEditTags: (f: FileRecord) => void;
  onCompress: (f: FileRecord) => void;
  onExtract: (f: FileRecord) => void;
  onToggleProtect: (f: FileRecord) => void;
  onRename: (f: FileRecord) => void;
  onMove: (f: FileRecord) => void;
  onTrash: (f: FileRecord) => void;
  onRestore: (f: FileRecord) => void;
  onDeletePermanent: (f: FileRecord) => void;
}

export function FileDetailContent({
  accountId,
  file,
  onOpenFolder,
  onPreview,
  onNativeShare,
  onShare,
  onEditTags,
  onCompress,
  onExtract,
  onToggleProtect,
  onRename,
  onMove,
  onTrash,
  onRestore,
  onDeletePermanent,
}: FileDetailContentProps) {
  if (!file) {
    return (
      <div
        className="flex flex-col items-center justify-center h-full text-center py-12 space-y-1.5"
        style={{ color: 'var(--ink-3)' }}
      >
        <Info size={24} className="opacity-50" />
        <div className="text-xs font-medium" style={{ color: 'var(--ink-2)' }}>
          Select a file or folder
        </div>
        <div className="text-xs leading-relaxed">Double-click to preview media or open a folder.</div>
      </div>
    );
  }

  const hasPreviewThumb = !file.isFolder && (file.fileType === 'image' || file.thumbnailLink);
  const thumbSrc = file.thumbnailLink ? api.thumbnailUrl(accountId, file.id) : api.streamUrl(accountId, file.id);

  return (
    <div className="flex flex-col justify-between h-full">
      <div className="space-y-4">
        {hasPreviewThumb ? (
          <div
            onClick={() => onPreview(file)}
            className="h-36 rounded-xl overflow-hidden cursor-pointer bg-zinc-900"
          >
            <img src={thumbSrc} alt={file.name} className="w-full h-full object-cover" />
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
            <span className="mono">{formatBytes(file.size)}</span>
          </div>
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
                Delete Permanently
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
                    onClick={() => onCompress(file)}
                    style={{ background: 'var(--card)', color: 'var(--ink)' }}
                    className="h-11 sm:h-9 px-3 rounded-xl b-all text-[13px] sm:text-xs font-medium whitespace-nowrap cursor-pointer"
                  >
                    Compress
                  </button>
                </div>
                <button
                  type="button"
                  onClick={() => onToggleProtect(file)}
                  style={
                    file.protected
                      ? { background: 'var(--primary-soft)', color: 'var(--primary)' }
                      : { background: 'var(--surface)', color: 'var(--ink)' }
                  }
                  className="w-full h-11 sm:h-9 px-3 rounded-xl text-[13px] sm:text-xs font-medium whitespace-nowrap inline-flex items-center justify-center gap-1.5 cursor-pointer hover:opacity-85"
                >
                  {file.protected ? <LockOpen size={13} /> : <Lock size={13} />}
                  <span>{file.protected ? 'Remove Protection' : 'Protect Folder'}</span>
                </button>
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
                    title="Send actual file via AirDrop, WhatsApp, or Apps"
                    onClick={() => onNativeShare(file)}
                    style={{ background: 'var(--primary-soft)', color: 'var(--primary)' }}
                    className="h-11 sm:h-9 px-3 rounded-xl text-[13px] sm:text-xs font-medium whitespace-nowrap inline-flex items-center justify-center gap-1.5 cursor-pointer hover:opacity-85"
                  >
                    <Share size={13} />
                    <span>Send File</span>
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
                  <a
                    href={api.downloadUrl(accountId, file.id)}
                    style={{ background: 'var(--surface)', color: 'var(--ink)' }}
                    className="h-10 sm:h-8 px-2 rounded-xl sm:rounded-lg text-xs sm:text-[11px] font-medium whitespace-nowrap flex items-center justify-center hover:opacity-85"
                  >
                    Save
                  </a>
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

            {(file.canRename || file.canMove || file.canTrash) && (
              <div className="flex gap-2 sm:gap-1.5 pt-1 text-xs">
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
