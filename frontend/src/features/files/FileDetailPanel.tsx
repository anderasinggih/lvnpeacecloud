import { useEffect, useState } from 'react';
import {
  Archive,
  CheckCircle2,
  CloudDownload,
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
  MapPin,
  Pencil,
  Play,
  RotateCcw,
  Share,
  Trash2,
} from 'lucide-react';
import { formatBytes, formatDate, formatDateFull, getExt, isExtractableArchive } from '../../lib/format';
import { hapticTap } from '../../lib/haptics';
import {
  isPinnedOffline,
  pinFileOffline,
  subscribeOfflineVault,
  unpinFileOffline,
} from '../../lib/offlineVault';
import type { FileRecord } from '../../lib/types';
import { FileIcon } from '../../ui/FileIcon';
import { LivePhotoIcon } from '../../ui/LivePhotoIcon';
import { MediaThumb } from '../../ui/MediaThumb';

interface FileDetailContentProps {
  accountId: number;
  file: FileRecord | null;
  liveVideoFile?: FileRecord | null;
  selectedFiles?: FileRecord[];
  variant?: 'sidebar' | 'sheet';
  isMember?: boolean;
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
  onBulkRename?: (files: FileRecord[]) => void;
  onBulkTrash?: (files: FileRecord[]) => void;
  onBulkRestore?: (files: FileRecord[]) => void;
  onBulkDeletePermanent?: (files: FileRecord[]) => void;
  onToast?: (msg: string) => void;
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
        sheet ? 'py-2 px-1 rounded-xl gap-1' : 'py-2 px-1 rounded-xl gap-1 b-all'
      } flex flex-col items-center justify-center transition-transform active:scale-95 hover:opacity-85 cursor-pointer`}
    >
      {icon}
      <span className="text-[10.5px] font-medium leading-none truncate max-w-full">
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
        sheet ? 'h-9.5 px-3.5 text-[12.5px]' : 'h-8.5 px-3 text-xs'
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
  liveVideoFile = null,
  selectedFiles = [],
  variant = 'sidebar',
  isMember = false,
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
  onBulkRename,
  onBulkTrash,
  onBulkRestore,
  onBulkDeletePermanent,
  onToast,
}: FileDetailContentProps) {
  const [offlinePinned, setOfflinePinned] = useState(false);
  const [offlineBusy, setOfflineBusy] = useState(false);

  useEffect(() => {
    const sync = () => setOfflinePinned(file ? isPinnedOffline(file.id) : false);
    sync();
    return subscribeOfflineVault(sync);
  }, [file]);

  const handleToggleOffline = async () => {
    if (!file || file.isFolder || offlineBusy) return;
    setOfflineBusy(true);
    try {
      if (offlinePinned) {
        await unpinFileOffline(accountId, file.id);
        onToast?.('Removed offline copy');
      } else {
        await pinFileOffline(accountId, file);
        onToast?.(`Saved "${file.name}" for offline use`);
      }
    } catch (err) {
      onToast?.(err instanceof Error ? err.message : 'Offline save failed');
    } finally {
      setOfflineBusy(false);
    }
  };
  const isSheet = variant === 'sheet';
  const groupBg = isSheet ? 'var(--surface)' : 'var(--card)';
  const groupClass = isSheet ? 'rounded-xl overflow-hidden' : 'rounded-xl b-all overflow-hidden';
  const primaryBtnClass = isSheet
    ? 'h-9 rounded-xl text-[12.5px] px-3 font-semibold whitespace-nowrap inline-flex items-center justify-center gap-1.5 active:scale-[0.98] transition-transform cursor-pointer'
    : 'h-8.5 rounded-xl text-xs px-3 font-semibold whitespace-nowrap inline-flex items-center justify-center gap-1.5 active:scale-[0.98] transition-transform cursor-pointer';

  if (selectedFiles.length > 1) {
    const count = selectedFiles.length;
    const totalSize = selectedFiles.reduce((sum, f) => sum + (f.size || 0), 0);
    const folderCount = selectedFiles.filter((f) => f.isFolder).length;
    const fileCount = count - folderCount;
    const isTrashBatch = selectedFiles.every((f) => f.trashed);
    const canTrashTargets = selectedFiles.filter((f) => f.canTrash);
    const canDeleteTargets = selectedFiles.filter((f) => f.canDelete);
    const canMoveTargets = selectedFiles.filter((f) => f.canMove);
    const canRenameTargets = selectedFiles.filter((f) => f.canRename);
    const shareableFiles = selectedFiles.filter((f) => !f.isFolder);

    return (
      <div className="flex flex-col justify-between h-full gap-3">
        <div className="space-y-2.5">
          <div
            style={{ background: isSheet ? 'var(--surface)' : 'var(--bg)' }}
            className="h-24 rounded-xl flex flex-col items-center justify-center gap-1.5"
          >
            <div
              className="w-10 h-10 rounded-xl flex items-center justify-center"
              style={{ background: 'var(--primary-soft)', color: 'var(--primary)' }}
            >
              <Layers size={20} />
            </div>
            <span className="text-xs font-semibold">{count} items selected</span>
          </div>

          <div style={{ background: groupBg }} className={`${groupClass} text-[11.5px]`}>
            <div className="flex items-center justify-between px-3 py-2 b-b">
              <span style={{ color: 'var(--ink-3)' }}>Selection</span>
              <span className="mono font-medium">
                {folderCount > 0 && `${folderCount} folder${folderCount > 1 ? 's' : ''}`}
                {folderCount > 0 && fileCount > 0 ? ' · ' : ''}
                {fileCount > 0 && `${fileCount} file${fileCount > 1 ? 's' : ''}`}
              </span>
            </div>
            <div className="flex items-center justify-between px-3 py-2">
              <span style={{ color: 'var(--ink-3)' }}>Total Size</span>
              <span className="mono font-medium">{formatBytes(totalSize)}</span>
            </div>
          </div>
        </div>

        <div className="space-y-2">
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
                  className={`w-full ${primaryBtnClass}`}
                >
                  <RotateCcw size={14} />
                  <span>Restore {canTrashTargets.length} Items</span>
                </button>
              )}
              {canDeleteTargets.length > 0 && onBulkDeletePermanent && (
                <div style={{ background: groupBg }} className={groupClass}>
                  <ActionRow
                    icon={<Trash2 size={14} />}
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
                  className={`w-full ${primaryBtnClass}`}
                >
                  <Share size={14} />
                  <span>Send {shareableFiles.length} Files</span>
                </button>
              )}

              <div style={{ background: groupBg }} className={groupClass}>
                {onBulkCopy && (
                  <ActionRow
                    icon={<Copy size={14} />}
                    label={`Copy ${count} Items`}
                    sheet={isSheet}
                    divider={Boolean((!isMember || canMoveTargets.length > 0) && onBulkCompress) || Boolean(canMoveTargets.length > 0 && onBulkMove)}
                    onClick={() => onBulkCopy(selectedFiles)}
                  />
                )}
                {onBulkCompress && (!isMember || canMoveTargets.length > 0) && (
                  <ActionRow
                    icon={<Archive size={14} />}
                    label={`Compress (${count})`}
                    sheet={isSheet}
                    divider={Boolean(canMoveTargets.length > 0 && onBulkMove)}
                    onClick={() => onBulkCompress(selectedFiles)}
                  />
                )}
                {canRenameTargets.length > 1 && onBulkRename && (
                  <ActionRow
                    icon={<Pencil size={14} />}
                    label={`Batch Rename (${canRenameTargets.length})`}
                    sheet={isSheet}
                    divider={Boolean(canMoveTargets.length > 0 && onBulkMove)}
                    onClick={() => onBulkRename(canRenameTargets)}
                  />
                )}
                {canMoveTargets.length > 0 && onBulkMove && (
                  <ActionRow
                    icon={<FolderInput size={14} />}
                    label="Move to Folder"
                    sheet={isSheet}
                    onClick={() => onBulkMove(canMoveTargets)}
                  />
                )}
              </div>

              {canTrashTargets.length > 0 && onBulkTrash && (
                <div style={{ background: groupBg }} className={groupClass}>
                  <ActionRow
                    icon={<Trash2 size={14} />}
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
  const tileIconSz = isSheet ? 15 : 14;
  const rowIconSz = isSheet ? 14 : 13.5;

  const secondaryRows: Array<{ key: string; label: string; icon: React.ReactNode; onClick: () => void }> = [];
  if (!file.isFolder && !file.trashed && file.size <= 150 * 1024 * 1024) {
    secondaryRows.push({
      key: 'offline',
      label: offlineBusy
        ? 'Saving offline...'
        : offlinePinned
          ? 'Saved Offline (Tap to Remove)'
          : 'Make Available Offline',
      icon: offlinePinned ? (
        <CheckCircle2 size={rowIconSz} style={{ color: 'var(--success)' }} />
      ) : (
        <CloudDownload size={rowIconSz} />
      ),
      onClick: () => void handleToggleOffline(),
    });
  }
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
    <div className={`flex flex-col justify-between h-full ${isSheet ? 'gap-2.5' : 'gap-3.5'}`}>
      <div className={isSheet ? 'space-y-2.5' : 'space-y-3'}>
        {hasPreviewThumb ? (
          <div className="flex justify-center">
            <div
              onClick={() => {
                hapticTap();
                onPreview(file);
              }}
              className="relative inline-flex max-w-full rounded-xl overflow-hidden cursor-pointer b-all active:scale-[0.98] transition-transform bg-black/5 dark:bg-white/5"
            >
              <MediaThumb
                accountId={accountId}
                file={file}
                thumbSize="lg"
                className={`block w-auto h-auto max-w-full ${isSheet ? 'max-h-56' : 'max-h-64'} object-contain`}
                iconSize={36}
              />
              {file.fileType === 'video' ? (
                <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
                  <span className="w-10 h-10 rounded-full bg-black/55 text-white flex items-center justify-center pl-0.5 backdrop-blur-xs">
                    <Play size={16} fill="currentColor" />
                  </span>
                </div>
              ) : liveVideoFile ? (
                <div className="absolute top-2 left-2 pointer-events-none">
                  <span className="h-5.5 px-2 rounded-full bg-black/55 backdrop-blur-xs text-white inline-flex items-center gap-1 text-[10px] font-semibold tracking-[0.02em]">
                    <LivePhotoIcon size={11} />
                    <span>LIVE</span>
                  </span>
                </div>
              ) : null}
            </div>
          </div>
        ) : (
          <div
            style={{ background: isSheet ? 'var(--surface)' : 'var(--bg)' }}
            className="h-20 rounded-xl flex flex-col items-center justify-center gap-1"
          >
            <FileIcon
              fileType={file.fileType}
              size={file.isFolder ? 44 : 30}
              locked={file.isFolder && file.protected}
              color={file.isFolder ? file.tags?.[0]?.color : undefined}
            />
            {!file.isFolder && (
              <span className="mono text-[10.5px] font-medium" style={{ color: 'var(--ink-3)' }}>
                {getExt(file.name)}
              </span>
            )}
          </div>
        )}

        <div className="space-y-0.5 px-0.5">
          <div className={`${isSheet ? 'text-[14px]' : 'text-[13px]'} font-semibold break-words leading-snug tracking-[-0.01em] line-clamp-2`}>
            {file.name}
          </div>
          <div className="flex flex-wrap items-center gap-1.5 text-[11px] mono" style={{ color: 'var(--ink-3)' }}>
            <span>{file.isFolder && file.size === 0 ? 'Empty' : formatBytes(file.size)}</span>
            {liveVideoFile && (
              <>
                <span>·</span>
                <span>Live Photo</span>
              </>
            )}
            {file.isFolder && typeof file.itemCount === 'number' && (
              <>
                <span>·</span>
                <span>
                  {file.itemCount} {file.itemCount === 1 ? 'item' : 'items'}
                </span>
              </>
            )}
            <span>·</span>
            <span>
              {formatDate(
                file.fileType === 'image' || file.fileType === 'video'
                  ? file.createdTime || file.modifiedTime
                  : file.modifiedTime
              )}
            </span>
          </div>
          {file.placeName && (
            <div className="flex items-center gap-1 text-[11px] truncate pt-0.5" style={{ color: 'var(--ink-3)' }}>
              <MapPin size={11} className="shrink-0" />
              <span className="truncate">{file.placeName}</span>
            </div>
          )}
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
          <div className="space-y-2">
            {file.isFolder ? (
              <>
                <div className={`grid ${!isMember || file.canRename ? 'grid-cols-2' : 'grid-cols-1'} gap-1.5`}>
                  <button
                    type="button"
                    onClick={() => {
                      hapticTap();
                      onOpenFolder(file.id);
                    }}
                    style={{ background: 'var(--primary)', color: 'var(--primary-ink)' }}
                    className={primaryBtnClass}
                  >
                    <FolderOpen size={14} />
                    <span>Open</span>
                  </button>
                  {(!isMember || file.canRename) && (
                    <button
                      type="button"
                      onClick={() => {
                        hapticTap();
                        onShare(file);
                      }}
                      style={{ background: 'var(--primary-soft)', color: 'var(--primary)' }}
                      className={`${primaryBtnClass} hover:opacity-85`}
                    >
                      <Link2 size={14} />
                      <span>Share</span>
                    </button>
                  )}
                </div>

                {(() => {
                  const canMutate = !isMember || file.canRename;
                  const tiles: React.ReactNode[] = [
                    <ActionTile
                      key="save"
                      icon={<Download size={tileIconSz} />}
                      label="Save"
                      sheet={isSheet}
                      onClick={() => onDownload(file)}
                    />,
                  ];
                  if (canMutate) {
                    tiles.push(
                      <ActionTile
                        key="zip"
                        icon={<Archive size={tileIconSz} />}
                        label="Zip"
                        sheet={isSheet}
                        onClick={() => onCompress(file)}
                      />
                    );
                  }
                  if (onCopy) {
                    tiles.push(
                      <ActionTile
                        key="copy"
                        icon={<Copy size={tileIconSz} />}
                        label="Copy"
                        sheet={isSheet}
                        onClick={() => onCopy(file)}
                      />
                    );
                  }
                  if (!isMember) {
                    tiles.push(
                      <ActionTile
                        key="lock"
                        icon={file.protected ? <LockOpen size={tileIconSz} /> : <Lock size={tileIconSz} />}
                        label={file.protected ? 'Unlock' : 'Lock'}
                        accent={file.protected}
                        sheet={isSheet}
                        onClick={() => onToggleProtect(file)}
                      />
                    );
                  }
                  return (
                    <div
                      className="grid gap-1.5"
                      style={{ gridTemplateColumns: `repeat(${tiles.length}, minmax(0, 1fr))` }}
                    >
                      {tiles}
                    </div>
                  );
                })()}
              </>
            ) : (
              <>
                <div className="grid grid-cols-2 gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      hapticTap();
                      onPreview(file);
                    }}
                    style={{ background: 'var(--primary)', color: 'var(--primary-ink)' }}
                    className={primaryBtnClass}
                  >
                    <Eye size={14} />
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
                    className={`${primaryBtnClass} hover:opacity-85`}
                  >
                    <Share size={14} />
                    <span>Send</span>
                  </button>
                </div>

                {(() => {
                  const canMutate = !isMember || file.canRename;
                  const tiles: React.ReactNode[] = [];
                  if (canMutate) {
                    tiles.push(
                      <ActionTile
                        key="link"
                        icon={<Link2 size={tileIconSz} />}
                        label="Link"
                        sheet={isSheet}
                        onClick={() => onShare(file)}
                      />
                    );
                  }
                  tiles.push(
                    <ActionTile
                      key="save"
                      icon={<Download size={tileIconSz} />}
                      label="Save"
                      sheet={isSheet}
                      onClick={() => onDownload(file)}
                    />
                  );
                  if (onCopy) {
                    tiles.push(
                      <ActionTile
                        key="copy"
                        icon={<Copy size={tileIconSz} />}
                        label="Copy"
                        sheet={isSheet}
                        onClick={() => onCopy(file)}
                      />
                    );
                  }
                  if (canMutate) {
                    tiles.push(
                      <ActionTile
                        key="archive"
                        icon={extractable ? <FolderUp size={tileIconSz} /> : <Archive size={tileIconSz} />}
                        label={extractable ? 'Extract' : 'Zip'}
                        accent={extractable}
                        sheet={isSheet}
                        onClick={() => (extractable ? onExtract(file) : onCompress(file))}
                      />
                    );
                  }
                  return (
                    <div
                      className="grid gap-1.5"
                      style={{ gridTemplateColumns: `repeat(${tiles.length}, minmax(0, 1fr))` }}
                    >
                      {tiles}
                    </div>
                  );
                })()}
              </>
            )}

            {(secondaryRows.length > 0 || file.canTrash) && (
              <div
                style={{ background: groupBg }}
                className={`${groupClass} grid divide-x divide-[var(--border)]`}
              >
                <div
                  className="grid divide-x divide-[var(--border)]"
                  style={{
                    gridTemplateColumns: `repeat(${secondaryRows.length + (file.canTrash ? 1 : 0)}, minmax(0, 1fr))`,
                  }}
                >
                  {secondaryRows.map((row) => (
                    <button
                      key={row.key}
                      type="button"
                      onClick={() => {
                        hapticTap();
                        row.onClick();
                      }}
                      style={{ color: 'var(--ink)' }}
                      className="h-9 px-2 text-[11.5px] font-medium inline-flex items-center justify-center gap-1.5 hover:bg-[var(--hover)] active:opacity-75 whitespace-nowrap cursor-pointer"
                    >
                      <span style={{ color: 'var(--ink-2)' }}>{row.icon}</span>
                      <span className="truncate">{row.key === 'move' ? 'Move' : row.label}</span>
                    </button>
                  ))}
                  {file.canTrash && (
                    <button
                      type="button"
                      onClick={() => {
                        hapticTap();
                        onTrash(file);
                      }}
                      style={{ color: 'var(--error)' }}
                      className="h-9 px-2 text-[11.5px] font-medium inline-flex items-center justify-center gap-1.5 hover:bg-red-500/10 active:opacity-75 whitespace-nowrap cursor-pointer"
                    >
                      <Trash2 size={rowIconSz} />
                      <span>Trash</span>
                    </button>
                  )}
                </div>
              </div>
            )}
          </div>
        )}

        <div style={{ background: groupBg }} className={`${groupClass} text-[11px]`}>
          <div className="px-3.5 py-2 b-b flex items-center justify-between gap-2">
            <span style={{ color: 'var(--ink-3)' }} className="shrink-0">Tags</span>
            <div className="flex items-center gap-1.5 flex-wrap justify-end min-w-0">
              {file.tags && file.tags.length > 0 ? (
                file.tags.map((t) => (
                  <span
                    key={t.id}
                    style={{ background: isSheet ? 'var(--card)' : 'var(--bg)' }}
                    className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full text-[10.5px] b-all"
                  >
                    <span className="w-1.5 h-1.5 rounded-full" style={{ background: t.color }} />
                    {t.name}
                  </span>
                ))
              ) : (
                <span style={{ color: 'var(--ink-3)' }}>None</span>
              )}
              {(!isMember || file.canRename) && (
                <button
                  type="button"
                  onClick={() => {
                    hapticTap();
                    onEditTags(file);
                  }}
                  style={{ color: 'var(--primary)' }}
                  className="font-medium hover:underline cursor-pointer shrink-0 ml-0.5"
                >
                  Edit
                </button>
              )}
            </div>
          </div>

          {file.createdTime && (
            <div className={`flex items-center justify-between gap-2 px-3.5 py-2 ${file.modifiedTime || file.md5Checksum ? 'b-b' : ''}`}>
              <span style={{ color: 'var(--ink-3)' }} className="shrink-0">
                {file.fileType === 'image' || file.fileType === 'video' ? 'Captured' : 'Created'}
              </span>
              <span className="mono text-right truncate">{formatDateFull(file.createdTime)}</span>
            </div>
          )}

          <div className={`flex items-center justify-between gap-2 px-3.5 py-2 ${file.md5Checksum ? 'b-b' : ''}`}>
            <span style={{ color: 'var(--ink-3)' }} className="shrink-0">
              {file.fileType === 'image' || file.fileType === 'video' ? 'Uploaded' : 'Modified'}
            </span>
            <span className="mono text-right truncate">{formatDateFull(file.modifiedTime)}</span>
          </div>

          {file.md5Checksum && (
            <div className="flex items-center justify-between gap-2 px-3.5 py-2">
              <span style={{ color: 'var(--ink-3)' }} className="shrink-0">MD5</span>
              <span className="mono text-right truncate" style={{ color: 'var(--ink-2)' }}>
                {file.md5Checksum.slice(0, 12)}…
              </span>
            </div>
          )}
        </div>
      </div>

      {file.trashed && (
        <div className="space-y-2">
          {file.canTrash && (
            <button
              type="button"
              onClick={() => {
                hapticTap();
                onRestore(file);
              }}
              style={{ background: 'var(--primary)', color: 'var(--primary-ink)' }}
              className={`w-full ${primaryBtnClass}`}
            >
              <RotateCcw size={14} />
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
      )}
    </div>
  );
}
