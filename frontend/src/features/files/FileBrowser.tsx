import { MoreVertical, Play, Star } from 'lucide-react';
import { api } from '../../lib/api';
import { formatBytes, formatDate, getExt } from '../../lib/format';
import type { FileRecord, ViewMode } from '../../lib/types';
import { FileIcon, MacFolderIcon } from '../../ui/FileIcon';

interface FileBrowserProps {
  accountId: number;
  files: FileRecord[];
  view: ViewMode;
  gridScale: number;
  loading: boolean;
  selectedIds: Set<string>;
  onSelect: (file: FileRecord, e: React.MouseEvent | null, openSheet: boolean) => void;
  onOpenFolder: (folderId: string) => void;
  onPreview: (file: FileRecord) => void;
  onToggleStar: (file: FileRecord) => void;
  onHoverFolder?: (folderId: string) => void;
  onContextMenu: (e: React.MouseEvent, file: FileRecord) => void;
}

const SCALE_PRESETS: Record<number, { folderIcon: number; folderCol: number; mediaCol: number; docCol: number; docPreviewH: string }> = {
  1: { folderIcon: 44, folderCol: 88, mediaCol: 112, docCol: 136, docPreviewH: 'h-16' },
  2: { folderIcon: 52, folderCol: 102, mediaCol: 148, docCol: 162, docPreviewH: 'h-20' },
  3: { folderIcon: 60, folderCol: 116, mediaCol: 186, docCol: 188, docPreviewH: 'h-24' },
  4: { folderIcon: 72, folderCol: 136, mediaCol: 232, docCol: 220, docPreviewH: 'h-28' },
  5: { folderIcon: 86, folderCol: 158, mediaCol: 288, docCol: 256, docPreviewH: 'h-32' },
};

export function FileBrowser({
  accountId,
  files,
  view,
  gridScale,
  loading,
  selectedIds,
  onSelect,
  onOpenFolder,
  onPreview,
  onToggleStar,
  onHoverFolder,
  onContextMenu,
}: FileBrowserProps) {
  if (loading && files.length === 0) {
    return (
      <div className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-4 gap-3">
        {Array.from({ length: 8 }).map((_, i) => (
          <div
            key={i}
            style={{ background: 'var(--card)' }}
            className="h-32 rounded-xl b-all animate-pulse"
          />
        ))}
      </div>
    );
  }

  if (files.length === 0) {
    return (
      <div
        style={{ background: 'var(--card)', color: 'var(--ink-3)' }}
        className="flex flex-col items-center justify-center py-16 text-center space-y-2 rounded-xl b-all"
      >
        <div className="text-sm font-medium" style={{ color: 'var(--ink)' }}>
          Nothing here yet
        </div>
        <div className="text-xs">Drag &amp; drop files anywhere to upload, or try another filter.</div>
      </div>
    );
  }

  const handleClick = (f: FileRecord, e: React.MouseEvent) => {
    e.stopPropagation();
    if (window.innerWidth < 1024) {
      if (f.isFolder && !f.trashed) {
        onOpenFolder(f.id);
        return;
      }
      if (!f.isFolder && !f.trashed) {
        onSelect(f, e, false);
        onPreview(f);
        return;
      }
      onSelect(f, e, true);
      return;
    }
    onSelect(f, e, false);
  };

  const handleDoubleClick = (f: FileRecord) => {
    if (f.isFolder && !f.trashed) onOpenFolder(f.id);
    else if (!f.isFolder) onPreview(f);
  };

  if (view === 'list') {
    return (
      <div style={{ background: 'var(--card)' }} className="rounded-xl b-all overflow-hidden select-none">
        <table className="w-full text-left border-collapse text-[13px]">
          <thead className="hidden sm:table-header-group">
            <tr className="b-b text-xs" style={{ background: 'var(--bg)', color: 'var(--ink-3)' }}>
              <th className="py-2.5 px-3.5 font-medium">Name</th>
              <th className="py-2.5 px-3 font-medium w-36">Modified</th>
              <th className="py-2.5 px-3 font-medium text-right w-24">Size</th>
              <th className="py-2.5 px-3 w-16 text-right" />
            </tr>
          </thead>
          <tbody>
            {files.map((f, idx) => (
              <tr
                key={f.id}
                onClick={(e) => handleClick(f, e)}
                onDoubleClick={() => handleDoubleClick(f)}
                onContextMenu={(e) => onContextMenu(e, f)}
                onMouseEnter={() => f.isFolder && onHoverFolder?.(f.id)}
                style={{
                  background: selectedIds.has(f.id) ? 'var(--selected)' : undefined,
                }}
                className={`${idx < files.length - 1 ? 'b-b' : ''} hover:bg-[var(--hover)] transition-colors cursor-pointer group`}
              >
                <td className="py-2.5 px-3.5 min-w-0">
                  <div className="flex items-center gap-2.5 min-w-0">
                    {!f.isFolder && (f.thumbnailLink || f.fileType === 'image') ? (
                      <div className="relative w-8 h-8 rounded-md overflow-hidden shrink-0 bg-zinc-900">
                        <img
                          src={f.thumbnailLink ? api.thumbnailUrl(accountId, f.id) : api.streamUrl(accountId, f.id)}
                          alt=""
                          loading="lazy"
                          className="w-full h-full object-cover"
                        />
                        {f.fileType === 'video' && (
                          <span className="absolute inset-0 flex items-center justify-center bg-black/25 text-white">
                            <Play size={10} fill="currentColor" />
                          </span>
                        )}
                      </div>
                    ) : (
                      <FileIcon fileType={f.fileType} size={18} locked={f.isFolder && f.protected} />
                    )}
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <span className="truncate font-medium">{f.name}</span>
                        {f.tags && f.tags.length > 0 && (
                          <span className="inline-flex items-center gap-1 shrink-0">
                            {f.tags.map((t) => (
                              <span
                                key={t.id}
                                title={`#${t.name}`}
                                className="w-2 h-2 rounded-full"
                                style={{ background: t.color }}
                              />
                            ))}
                          </span>
                        )}
                      </div>
                      <div className="text-xs truncate sm:hidden mt-0.5 mono" style={{ color: 'var(--ink-3)' }}>
                        {f.isFolder ? 'Folder' : formatBytes(f.size)} · {formatDate(f.modifiedTime)}
                      </div>
                    </div>
                  </div>
                </td>
                <td className="py-2.5 px-3 mono text-xs hidden sm:table-cell whitespace-nowrap" style={{ color: 'var(--ink-2)' }}>
                  {formatDate(f.modifiedTime)}
                </td>
                <td className="py-2.5 px-3 mono text-xs text-right hidden sm:table-cell whitespace-nowrap" style={{ color: 'var(--ink-2)' }}>
                  {formatBytes(f.size)}
                </td>
                <td className="py-2.5 px-3 text-right whitespace-nowrap">
                  <div className="inline-flex items-center gap-1">
                    <button
                      type="button"
                      title="Star"
                      onClick={(e) => {
                        e.stopPropagation();
                        onToggleStar(f);
                      }}
                      style={{ color: f.starred ? 'var(--warning)' : 'var(--ink-3)' }}
                      className={`hidden sm:inline-flex p-1 rounded cursor-pointer ${
                        f.starred ? 'opacity-100' : 'opacity-0 group-hover:opacity-100'
                      } transition-opacity`}
                    >
                      <Star size={14} fill={f.starred ? 'currentColor' : 'none'} />
                    </button>
                    <button
                      type="button"
                      aria-label="Details"
                      onClick={(e) => {
                        e.stopPropagation();
                        onSelect(f, null, true);
                      }}
                      style={{ color: 'var(--ink-3)' }}
                      className="p-1.5 rounded-md lg:hidden cursor-pointer"
                    >
                      <MoreVertical size={15} />
                    </button>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    );
  }

  // Grid View: Compact folders + FRAMELESS full-bleed Photos & Videos + Clean Document cards
  const scale = SCALE_PRESETS[gridScale] || SCALE_PRESETS[3];
  const folders = files.filter((f) => f.isFolder);
  const media = files.filter((f) => !f.isFolder && (f.fileType === 'image' || f.fileType === 'video'));
  const others = files.filter((f) => !f.isFolder && f.fileType !== 'image' && f.fileType !== 'video');
  const multiSection = [folders.length > 0, media.length > 0, others.length > 0].filter(Boolean).length > 1;

  return (
    <div className="space-y-5 select-none">
      {folders.length > 0 && (
        <section className="space-y-2">
          {multiSection && (
            <div className="text-[11px] font-medium" style={{ color: 'var(--ink-3)' }}>
              Folders
            </div>
          )}
          {/* macOS Finder Icon View for Folders (scales smoothly with Finder Zoom Slider) */}
          <div
            className="grid gap-1.5 sm:gap-2.5"
            style={{ gridTemplateColumns: `repeat(auto-fill, minmax(min(${scale.folderCol}px, 30vw), 1fr))` }}
          >
            {folders.map((f) => {
              const selected = selectedIds.has(f.id);
              return (
                <div
                  key={f.id}
                  onClick={(e) => handleClick(f, e)}
                  onDoubleClick={() => handleDoubleClick(f)}
                  onContextMenu={(e) => onContextMenu(e, f)}
                  onMouseEnter={() => onHoverFolder?.(f.id)}
                  className="group relative flex flex-col items-center gap-1 p-2 rounded-xl cursor-pointer transition-colors hover:bg-[var(--hover)]"
                >
                  {/* Subtle icon selection backdrop (Finder style) */}
                  <div
                    className="p-1.5 rounded-xl transition-transform duration-150 group-active:scale-95"
                    style={{
                      background: selected ? 'var(--selected)' : 'transparent',
                    }}
                  >
                    <MacFolderIcon size={scale.folderIcon} locked={f.protected} />
                  </div>

                  {/* macOS Finder centered blue pill label when selected */}
                  <span
                    title={f.name}
                    style={
                      selected
                        ? { background: 'var(--primary)', color: 'var(--primary-ink)' }
                        : { color: 'var(--ink)' }
                    }
                    className="text-[12px] font-medium text-center leading-tight px-1.5 py-0.5 rounded-md max-w-full line-clamp-2 break-words"
                  >
                    {f.name}
                  </span>

                  {/* Mobile quick action dot */}
                  <button
                    type="button"
                    aria-label="Details"
                    onClick={(e) => {
                      e.stopPropagation();
                      onSelect(f, null, true);
                    }}
                    className="absolute top-1 right-1 p-1 rounded-full lg:hidden cursor-pointer opacity-70 hover:opacity-100"
                    style={{ color: 'var(--ink-3)' }}
                  >
                    <MoreVertical size={13} />
                  </button>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* FRAMELESS Photo & Video Grid */}
      {media.length > 0 && (
        <section className="space-y-2">
          {multiSection && (
            <div className="text-[11px] font-medium" style={{ color: 'var(--ink-3)' }}>
              Photos &amp; Videos
            </div>
          )}
          <div
            className="grid gap-2"
            style={{ gridTemplateColumns: `repeat(auto-fill, minmax(min(${scale.mediaCol}px, 45vw), 1fr))` }}
          >
            {media.map((f) => {
              const hasThumb = Boolean(f.thumbnailLink) || f.fileType === 'image';
              const src = f.thumbnailLink ? api.thumbnailUrl(accountId, f.id) : api.streamUrl(accountId, f.id);
              return (
                <div
                  key={f.id}
                  data-selected={selectedIds.has(f.id)}
                  onClick={(e) => handleClick(f, e)}
                  onDoubleClick={() => handleDoubleClick(f)}
                  onContextMenu={(e) => onContextMenu(e, f)}
                  className="photo-tile group bg-zinc-900"
                >
                  {hasThumb ? (
                    <img src={src} alt={f.name} loading="lazy" className="photo-img" />
                  ) : (
                    <div className="w-full h-full flex items-center justify-center">
                      <FileIcon fileType={f.fileType} size={32} />
                    </div>
                  )}

                  {f.fileType === 'video' && (
                    <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
                      <span className="w-10 h-10 rounded-full bg-black/50 text-white flex items-center justify-center pl-0.5">
                        <Play size={16} fill="currentColor" />
                      </span>
                    </div>
                  )}

                  <div className="absolute top-2 right-2 flex items-center gap-1">
                    {f.starred && (
                      <span className="w-6 h-6 rounded-full bg-black/45 text-amber-400 flex items-center justify-center text-xs">
                        ★
                      </span>
                    )}
                    <button
                      type="button"
                      aria-label="Details"
                      onClick={(e) => {
                        e.stopPropagation();
                        onSelect(f, null, true);
                      }}
                      className="lg:hidden w-7 h-7 rounded-full bg-black/50 text-white flex items-center justify-center cursor-pointer"
                    >
                      <MoreVertical size={14} />
                    </button>
                  </div>

                  {/* Frameless hover-only scrim */}
                  <div className="photo-scrim absolute inset-x-0 bottom-0 px-2.5 pt-8 pb-2 text-white opacity-0 group-hover:opacity-100 transition-opacity duration-150 pointer-events-none">
                    <div className="text-xs font-medium truncate">{f.name}</div>
                    <div className="mono text-[10px] text-white/75">{formatBytes(f.size)}</div>
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* Documents, PDFs, Audio, Code, Archives */}
      {others.length > 0 && (
        <section className="space-y-2">
          {multiSection && (
            <div className="text-[11px] font-medium" style={{ color: 'var(--ink-3)' }}>
              Files
            </div>
          )}
          <div
            className="grid gap-2.5"
            style={{ gridTemplateColumns: `repeat(auto-fill, minmax(min(${scale.docCol}px, 45vw), 1fr))` }}
          >
            {others.map((f) => (
              <div
                key={f.id}
                onClick={(e) => handleClick(f, e)}
                onDoubleClick={() => handleDoubleClick(f)}
                onContextMenu={(e) => onContextMenu(e, f)}
                style={{
                  background: selectedIds.has(f.id) ? 'var(--selected)' : 'var(--card)',
                  borderColor: selectedIds.has(f.id) ? 'var(--primary)' : 'var(--border)',
                }}
                className="rounded-xl border overflow-hidden flex flex-col cursor-pointer transition-colors"
              >
                <div
                  style={{ background: 'var(--bg)' }}
                  className={`${scale.docPreviewH} b-b flex flex-col items-center justify-center gap-1 relative overflow-hidden`}
                >
                  {f.thumbnailLink ? (
                    <img
                      src={api.thumbnailUrl(accountId, f.id)}
                      alt={f.name}
                      loading="lazy"
                      className="w-full h-full object-cover object-top"
                    />
                  ) : (
                    <>
                      <FileIcon fileType={f.fileType} size={28} />
                      <span className="mono text-[10px] font-medium" style={{ color: 'var(--ink-3)' }}>
                        {getExt(f.name)}
                      </span>
                    </>
                  )}
                  {f.starred && (
                    <span className="absolute top-2 right-2.5 text-xs" style={{ color: 'var(--warning)' }}>
                      ★
                    </span>
                  )}
                </div>
                <div className="p-2.5 space-y-1 min-w-0">
                  <div className="flex items-center justify-between gap-1">
                    <span className="text-xs font-medium truncate">{f.name}</span>
                    <button
                      type="button"
                      aria-label="Details"
                      onClick={(e) => {
                        e.stopPropagation();
                        onSelect(f, null, true);
                      }}
                      className="p-0.5 rounded lg:hidden shrink-0 cursor-pointer"
                      style={{ color: 'var(--ink-3)' }}
                    >
                      <MoreVertical size={14} />
                    </button>
                  </div>
                  <div className="flex items-center justify-between text-[11px] mono" style={{ color: 'var(--ink-3)' }}>
                    <span>{formatBytes(f.size)}</span>
                    <span>{formatDate(f.modifiedTime).slice(0, 6)}</span>
                  </div>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
