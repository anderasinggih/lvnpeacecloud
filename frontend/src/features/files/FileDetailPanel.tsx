import {
  Archive,
  Copy,
  Download,
  Eye,
  FolderInput,
  FolderOpen,
  FolderUp,
  Info,
  Layers,
  Link2,
  Lock,
  LockOpen,
  Pencil,
  Play,
  RotateCcw,
  Share,
  Trash2,
} from 'lucide-react';
import { formatBytes, formatDate, formatDateFull, getExt, isExtractableArchive } from '../../lib/format';
import { hapticTap } from '../../lib/haptics';
import type { FileRecord } from '../../lib/types';
import { FileIcon } from '../../ui/FileIcon';
import { MediaThumb } from '../../ui/MediaThumb';

interface FileDetailContentProps {
  accountId: number;
  file: FileRecord | null;
  selectedFiles?: FileRecord[];
  variant?: 'sidebar' | 'sheet';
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

interface ActionTileProps {
  icon: React.ReactNode;
  label: string;
  accent?: boolean;
  sheet?: boolean;
  onClick: () => void;
}

function ActionTile({ icon, label, accent = false, sheet = false, onClick }: ActionTileProps) {
  return (
    <button
      type="button"
      onClick={() => {
        hapticTap();
        onClick();
      }}
      style={
        accent
          ? { background: 'var(--primary-soft)', color: 'var(--primary)' }
          : { background: sheet ? 'var(--surface)' : 'var(--card)', color: 'var(--ink)' }
      }
      className={`${
        sheet ? 'py-3 px-1.5 rounded-2xl gap-1.5' : 'py-2.5 px-1 rounded-xl gap-1 b-all'
      } flex flex-col items-center justify-center transition-transform active:scale-95 hover:opacity-85 cursor-pointer`}
    >
      {icon}
      <span className={`${sheet ? 'text-[11px]' : 'text-[10.5px]'} font-medium leading-none truncate max-w-full`}>
        {label}
      </span>
    </button>
  );
}

interface ActionRowProps {
  icon: React.ReactNode;
  label: string;
  danger?: boolean;
  sheet?: boolean;
  divider?: boolean;
  onClick: () => void;
}

function ActionRow({ icon, label, danger = false, sheet = false, divider = false, onClick }: ActionRowProps) {
  return (
    <button
      type="button"
      onClick={() => {
        hapticTap();
        onClick();
      }}
      style={{ color: danger ? 'var(--error)' : 'var(--ink)' }}
      className={`w-full ${
        sheet ? 'h-12 px-4 text-[14px]' : 'h-9 px-3 text-xs'
      } ${divider ? 'b-b' : ''} flex items-center justify-between font-medium transition-colors active:bg-[var(--hover)] hover:bg-[var(--hover)] cursor-pointer`}
    >
      <span>{label}</span>
      <span style={{ color: danger ? 'var(--error)' : 'var(--ink-2)' }}>{icon}</span>
    </button>
  );
}

export function FileDetailContent({
  accountId,
  file,
  selectedFiles = [],
  variant = 'sidebar',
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
  const isSheet = variant === 'sheet';
  const groupBg = isSheet ? 'var(--surface)' : 'var(--card)';
  const groupClass = isSheet ? 'rounded-2xl overflow-hidden' : 'rounded-xl b-all overflow-hidden';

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
      <div className="flex flex-col justify-between h-full gap-4">
        <div className="space-y-3.5">
          <div
            style={{ background: isSheet ? 'var(--surface)' : 'var(--bg)' }}
            className="h-28 rounded-2xl flex flex-col items-center justify-center gap-2"
          >
            <div
              className="w-12 h-12 rounded-2xl flex items-center justify-center"
              style={{ background: 'var(--primary-soft)', color: 'var(--primary)' }}
            >
              <Layers size={22} />
            </div>
            <span className="text-xs font-semibold">{count} items selected</span>
          </div>

          <div style={{ background: groupBg }} className={`${groupClass} text-xs`}>
            <div className="flex items-center justify-between px-3.5 py-2.5 b-b">
              <span style={{ color: 'var(--ink-3)' }}>Selection</span>
              <span className="mono font-medium">
                {folderCount > 0 && `${folderCount} folder${folderCount > 1 ? 's' : ''}`}
                {folderCount > 0 && fileCount > 0 ? ' · ' : ''}
                {fileCount > 0 && `${fileCount} file${fileCount > 1 ? 's' : ''}`}
              </span>
            </div>
            <div className="flex items-center justify-between px-3.5 py-2.5">
              <span style={{ color: 'var(--ink-3)' }}>Total Size</span>
              <span className="mono font-medium">{formatBytes(totalSize)}</span>
            </div>
          </div>
        </div>

        <div className="space-y-2.5">
          {isTrashBatch ? (
            <>
              {canTrashTargets.length > 0 && onBulkRestore && (
                <button
                  type="button"
                  onClick={() => {
                    hapticTap();
                    onBulkRestore(canTrashTargets);
                  }}
                  style={{ background: 'var(--primary)', color: 'var(--primary-ink)' }}
                  className={`w-full ${isSheet ? 'h-12 rounded-2xl text-[14px]' : 'h-9 rounded-xl text-xs'} px-3 font-semibold whitespace-nowrap inline-flex items-center justify-center gap-2 active:scale-[0.98] transition-transform cursor-pointer`}
                >
                  <RotateCcw size={15} />
                  <span>Restore {canTrashTargets.length} Items</span>
                </button>
              )}
              {canDeleteTargets.length > 0 && onBulkDeletePermanent && (
                <div style={{ background: groupBg }} className={groupClass}>
                  <ActionRow
                    icon={<Trash2 size={isSheet ? 17 : 14} />}
                    label={`Delete ${canDeleteTargets.length} Permanently`}
                    danger
                    sheet={isSheet}
                    onClick={() => onBulkDeletePermanent(canDeleteTargets)}
                  />
                </div>
              )}
            </>
          ) : (
            <>
              {shareableFiles.length > 0 && onBulkNativeShare && (
                <button
                  type="button"
                  onClick={() => {
                    hapticTap();
                    onBulkNativeShare(shareableFiles);
                  }}
                  style={{ background: 'var(--primary)', color: 'var(--primary-ink)' }}
                  className={`w-full ${isSheet ? 'h-12 rounded-2xl text-[14px]' : 'h-9 rounded-xl text-xs'} px-3 font-semibold whitespace-nowrap inline-flex items-center justify-center gap-2 active:scale-[0.98] transition-transform cursor-pointer`}
                >
                  <Share size={15} />
                  <span>Send {shareableFiles.length} Files</span>
                </button>
              )}

              <div style={{ background: groupBg }} className={groupClass}>
                {onBulkCopy && (
                  <ActionRow
                    icon={<Copy size={isSheet ? 17 : 14} />}
                    label={`Copy ${count} Items`}
                    sheet={isSheet}
                    divider={Boolean(onBulkCompress || (canMoveTargets.length > 0 && onBulkMove))}
                    onClick={() => onBulkCopy(selectedFiles)}
                  />
                )}
                {onBulkCompress && (
                  <ActionRow
                    icon={<Archive size={isSheet ? 17 : 14} />}
                    label={`Compress (${count})`}
                    sheet={isSheet}
                    divider={Boolean(canMoveTargets.length > 0 && onBulkMove)}
                    onClick={() => onBulkCompress(selectedFiles)}
                  />
                )}
                {canMoveTargets.length > 0 && onBulkMove && (
                  <ActionRow
                    icon={<FolderInput size={isSheet ? 17 : 14} />}
                    label="Move to Folder"
                    sheet={isSheet}
                    onClick={() => onBulkMove(canMoveTargets)}
                  />
                )}
              </div>

              {canTrashTargets.length > 0 && onBulkTrash && (
                <div style={{ background: groupBg }} className={groupClass}>
                  <ActionRow
                    icon={<Trash2 size={isSheet ? 17 : 14} />}
                    label={`Move ${canTrashTargets.length} to Trash`}
                    danger
                    sheet={isSheet}
                    onClick={() => onBulkTrash(canTrashTargets)}
                  />
                </div>
              )}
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
  const extractable = !file.isFolder && isExtractableArchive(file.name);
  const iconSz = isSheet ? 19 : 15;
  const rowIconSz = isSheet ? 17 : 14;

  const secondaryRows: Array<{ key: string; label: string; icon: React.ReactNode; onClick: () => void }> = [];
  if (file.canRename) {
    secondaryRows.push({
      key: 'rename',
      label: 'Rename',
      icon: <Pencil size={rowIconSz} />,
      onClick: () => onRename(file),
    });
  }
  if (file.canMove) {
    secondaryRows.push({
      key: 'move',
      label: 'Move to Folder',
      icon: <FolderInput size={rowIconSz} />,
      onClick: () => onMove(file),
    });
  }

  return (
    <div className="flex flex-col justify-between h-full gap-4">
      <div className="space-y-3.5">
        {hasPreviewThumb ? (
          <div
            onClick={() => {
              hapticTap();
              onPreview(file);
            }}
            style={{ background: isSheet ? 'var(--bg)' : 'var(--bg)' }}
            className="relative rounded-2xl overflow-hidden cursor-pointer b-all flex items-center justify-center min-h-[112px] active:scale-[0.99] transition-transform"
          >
            <MediaThumb
              accountId={accountId}
              file={file}
              className={`w-full h-auto ${isSheet ? 'max-h-56' : 'max-h-72'} object-contain block`}
              iconSize={36}
            />
            {file.fileType === 'video' && (
              <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
                <span className="w-11 h-11 rounded-full bg-black/55 text-white flex items-center justify-center pl-0.5 backdrop-blur-xs">
                  <Play size={18} fill="currentColor" />
                </span>
              </div>
            )}
          </div>
        ) : (
          <div
            style={{ background: isSheet ? 'var(--surface)' : 'var(--bg)' }}
            className="h-24 rounded-2xl flex flex-col items-center justify-center gap-1.5"
          >
            <FileIcon
              fileType={file.fileType}
              size={file.isFolder ? 52 : 34}
              locked={file.isFolder && file.protected}
              color={file.isFolder ? file.tags?.[0]?.color : undefined}
            />
            {!file.isFolder && (
              <span className="mono text-[11px] font-medium" style={{ color: 'var(--ink-3)' }}>
                {getExt(file.name)}
              </span>
            )}
          </div>
        )}

        <div className="space-y-1 px-0.5">
          <div className={`${isSheet ? 'text-[16px]' : 'text-sm'} font-semibold break-words leading-snug tracking-[-0.015em]`}>
            {file.name}
          </div>
          <div className="flex flex-wrap items-center gap-1.5 text-xs mono" style={{ color: 'var(--ink-3)' }}>
            <span>{file.isFolder && file.size === 0 ? 'Empty' : formatBytes(file.size)}</span>
            {file.isFolder && typeof file.itemCount === 'number' && (
              <>
                <span>·</span>
                <span>
                  {file.itemCount} {file.itemCount === 1 ? 'item' : 'items'}
                </span>
              </>
            )}
            <span>·</span>
            <span>{formatDate(file.modifiedTime)}</span>
          </div>
          {((file.isFolder && file.protected) || !file.ownedByMe) && (
            <div className="flex flex-wrap items-center gap-1.5 pt-1">
              {file.isFolder && file.protected && (
                <span
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-medium"
                  style={{ background: 'var(--primary-soft)', color: 'var(--primary)' }}
                >
                  <Lock size={10} />
                  Protected
                </span>
              )}
              {!file.ownedByMe && (
                <span
                  className="px-2 py-0.5 rounded-full text-[10px] font-medium b-all"
                  style={{ background: 'var(--bg)', color: 'var(--ink-2)' }}
                >
                  {file.canRename || file.canTrash ? 'Shared' : 'Shared · View only'}
                </span>
              )}
            </div>
          )}
        </div>

        {!file.trashed && (
          <div className="space-y-2.5">
            {file.isFolder ? (
              <>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      hapticTap();
                      onOpenFolder(file.id);
                    }}
                    style={{ background: 'var(--primary)', color: 'var(--primary-ink)' }}
                    className={`${isSheet ? 'h-12 rounded-2xl text-[14px]' : 'h-9 rounded-xl text-xs'} px-3 font-semibold whitespace-nowrap inline-flex items-center justify-center gap-1.5 active:scale-[0.98] transition-transform cursor-pointer`}
                  >
                    <FolderOpen size={isSheet ? 16 : 14} />
                    <span>Open</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      hapticTap();
                      onShare(file);
                    }}
                    style={{ background: 'var(--primary-soft)', color: 'var(--primary)' }}
                    className={`${isSheet ? 'h-12 rounded-2xl text-[14px]' : 'h-9 rounded-xl text-xs'} px-3 font-semibold whitespace-nowrap inline-flex items-center justify-center gap-1.5 active:scale-[0.98] transition-transform hover:opacity-85 cursor-pointer`}
                  >
                    <Link2 size={isSheet ? 16 : 14} />
                    <span>Share</span>
                  </button>
                </div>

                <div className={`grid ${onCopy ? 'grid-cols-4' : 'grid-cols-3'} gap-2`}>
                  <ActionTile
                    icon={<Download size={iconSz} />}
                    label="Save"
                    sheet={isSheet}
                    onClick={() => onDownload(file)}
                  />
                  <ActionTile
                    icon={<Archive size={iconSz} />}
                    label="Zip"
                    sheet={isSheet}
                    onClick={() => onCompress(file)}
                  />
                  {onCopy && (
                    <ActionTile
                      icon={<Copy size={iconSz} />}
                      label="Copy"
                      sheet={isSheet}
                      onClick={() => onCopy(file)}
                    />
                  )}
                  <ActionTile
                    icon={file.protected ? <LockOpen size={iconSz} /> : <Lock size={iconSz} />}
                    label={file.protected ? 'Unlock' : 'Lock'}
                    accent={file.protected}
                    sheet={isSheet}
                    onClick={() => onToggleProtect(file)}
                  />
                </div>
              </>
            ) : (
              <>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      hapticTap();
                      onPreview(file);
                    }}
                    style={{ background: 'var(--primary)', color: 'var(--primary-ink)' }}
                    className={`${isSheet ? 'h-12 rounded-2xl text-[14px]' : 'h-9 rounded-xl text-xs'} px-3 font-semibold whitespace-nowrap inline-flex items-center justify-center gap-1.5 active:scale-[0.98] transition-transform cursor-pointer`}
                  >
                    <Eye size={isSheet ? 16 : 14} />
                    <span>Quick Look</span>
                  </button>
                  <button
                    type="button"
                    title="Send via AirDrop or apps"
                    onClick={() => {
                      hapticTap();
                      onNativeShare(file);
                    }}
                    style={{ background: 'var(--primary-soft)', color: 'var(--primary)' }}
                    className={`${isSheet ? 'h-12 rounded-2xl text-[14px]' : 'h-9 rounded-xl text-xs'} px-3 font-semibold whitespace-nowrap inline-flex items-center justify-center gap-1.5 active:scale-[0.98] transition-transform hover:opacity-85 cursor-pointer`}
                  >
                    <Share size={isSheet ? 16 : 14} />
                    <span>Send</span>
                  </button>
                </div>

                <div className={`grid ${onCopy ? 'grid-cols-4' : 'grid-cols-3'} gap-2`}>
                  <ActionTile
                    icon={<Link2 size={iconSz} />}
                    label="Link"
                    sheet={isSheet}
                    onClick={() => onShare(file)}
                  />
                  <ActionTile
                    icon={<Download size={iconSz} />}
                    label="Save"
                    sheet={isSheet}
                    onClick={() => onDownload(file)}
                  />
                  {onCopy && (
                    <ActionTile
                      icon={<Copy size={iconSz} />}
                      label="Copy"
                      sheet={isSheet}
                      onClick={() => onCopy(file)}
                    />
                  )}
                  <ActionTile
                    icon={extractable ? <FolderUp size={iconSz} /> : <Archive size={iconSz} />}
                    label={extractable ? 'Extract' : 'Zip'}
                    accent={extractable}
                    sheet={isSheet}
                    onClick={() => (extractable ? onExtract(file) : onCompress(file))}
                  />
                </div>
              </>
            )}

            {secondaryRows.length > 0 && (
              <div style={{ background: groupBg }} className={groupClass}>
                {secondaryRows.map((row, idx) => (
                  <ActionRow
                    key={row.key}
                    icon={row.icon}
                    label={row.label}
                    sheet={isSheet}
                    divider={idx < secondaryRows.length - 1}
                    onClick={row.onClick}
                  />
                ))}
              </div>
            )}
          </div>
        )}

        <div style={{ background: groupBg }} className={`${groupClass} text-xs`}>
          <div className="px-3.5 py-2.5 b-b space-y-1.5">
            <div className="flex items-center justify-between">
              <span style={{ color: 'var(--ink-3)' }}>Tags</span>
              <button
                type="button"
                onClick={() => {
                  hapticTap();
                  onEditTags(file);
                }}
                style={{ color: 'var(--primary)' }}
                className="font-medium hover:underline cursor-pointer"
              >
                + Edit
              </button>
            </div>
            {file.tags && file.tags.length > 0 ? (
              <div className="flex flex-wrap gap-1.5 pt-0.5">
                {file.tags.map((t) => (
                  <span
                    key={t.id}
                    style={{ background: isSheet ? 'var(--card)' : 'var(--bg)' }}
                    className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[11px] b-all"
                  >
                    <span className="w-2 h-2 rounded-full" style={{ background: t.color }} />
                    {t.name}
                  </span>
                ))}
              </div>
            ) : (
              <div style={{ color: 'var(--ink-3)' }}>No tags</div>
            )}
          </div>

          <div className={`flex items-center justify-between gap-2 px-3.5 py-2.5 ${file.createdTime || file.md5Checksum ? 'b-b' : ''}`}>
            <span style={{ color: 'var(--ink-3)' }} className="shrink-0">Modified</span>
            <span className="mono text-right truncate">{formatDateFull(file.modifiedTime)}</span>
          </div>

          {file.createdTime && (
            <div className={`flex items-center justify-between gap-2 px-3.5 py-2.5 ${file.md5Checksum ? 'b-b' : ''}`}>
              <span style={{ color: 'var(--ink-3)' }} className="shrink-0">Created</span>
              <span className="mono text-right truncate">{formatDateFull(file.createdTime)}</span>
            </div>
          )}

          {file.md5Checksum && (
            <div className="flex items-center justify-between gap-2 px-3.5 py-2.5">
              <span style={{ color: 'var(--ink-3)' }} className="shrink-0">MD5</span>
              <span className="mono text-right truncate" style={{ color: 'var(--ink-2)' }}>
                {file.md5Checksum.slice(0, 12)}…
              </span>
            </div>
          )}
        </div>
      </div>

      {file.trashed ? (
        <div className="space-y-2.5">
          {file.canTrash && (
            <button
              type="button"
              onClick={() => {
                hapticTap();
                onRestore(file);
              }}
              style={{ background: 'var(--primary)', color: 'var(--primary-ink)' }}
              className={`w-full ${isSheet ? 'h-12 rounded-2xl text-[14px]' : 'h-9 rounded-xl text-xs'} px-3 font-semibold whitespace-nowrap inline-flex items-center justify-center gap-2 active:scale-[0.98] transition-transform cursor-pointer`}
            >
              <RotateCcw size={15} />
              <span>Restore</span>
            </button>
          )}
          {file.canDelete && (
            <div style={{ background: groupBg }} className={groupClass}>
              <ActionRow
                icon={<Trash2 size={rowIconSz} />}
                label="Delete Permanently"
                danger
                sheet={isSheet}
                onClick={() => onDeletePermanent(file)}
              />
            </div>
          )}
        </div>
      ) : (
        file.canTrash && (
          <div style={{ background: groupBg }} className={groupClass}>
            <ActionRow
              icon={<Trash2 size={rowIconSz} />}
              label="Move to Trash"
              danger
              sheet={isSheet}
              onClick={() => onTrash(file)}
            />
          </div>
        )
      )}
    </div>
  );
}
