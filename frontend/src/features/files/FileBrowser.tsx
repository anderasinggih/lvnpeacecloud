import { MoreVertical, Play, Star } from 'lucide-react';
import { api } from '../../lib/api';
import { formatBytes, formatDate, getExt } from '../../lib/format';
import type { FileRecord, ViewMode } from '../../lib/types';
import { FileIcon, MacFolderIcon } from '../../ui/FileIcon';

interface FileBrowserProps {
  accountId: number;
  files: FileRecord[];
  view: ViewMode;
  loading: boolean;
  showParentPath: boolean;
  selectedIds: Set<string>;
  onSelect: (file: FileRecord, e: React.MouseEvent | null, openSheet: boolean) => void;
  onOpenFolder: (folderId: string) => void;
  onPreview: (file: FileRecord) => void;
  onToggleStar: (file: FileRecord) => void;
  onHoverFolder?: (folderId: string) => void;
  onContextMenu: (e: React.MouseEvent, file: FileRecord) => void;
}

export function FileBrowser({
  accountId,
  files,
  view,
  loading,
  showParentPath,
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
                    {f.fileType === 'image' && f.thumbnailLink ? (
                      <img
                        src={api.thumbnailUrl(accountId, f.id)}
                        alt=""
                        loading="lazy"
                        className="w-8 h-8 rounded-md object-cover shrink-0"
                      />
                    ) : (
                      <FileIcon fileType={f.fileType} size={18} />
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
                      {showParentPath && f.parentName && (
                        <div className="hidden sm:block text-xs truncate" style={{ color: 'var(--ink-3)' }}>
                          {f.parentName}
                        </div>
                      )}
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
  const folders = files.filter((f) => f.isFolder);
  const media = files.filter((f) => !f.isFolder && (f.fileType === 'image' || f.fileType === 'video'));
  const others = files.filter((f) => !f.isFolder && f.fileType !== 'image' && f.fileType !== 'video');
  const multiSection = [folders.length > 0, media.length > 0, others.length > 0].filter(Boolean).length > 1;

  return (
    <div className="space-y-6 select-none">
      {folders.length > 0 && (
        <section className="space-y-2.5">
          {multiSection && (
            <div className="text-xs font-medium" style={{ color: 'var(--ink-3)' }}>
              Folders
            </div>
          )}
          {/* macOS Finder Icon View for Folders */}
          <div className="grid grid-cols-3 sm:grid-cols-4 md:grid-cols-5 xl:grid-cols-6 gap-2 sm:gap-3">
            {folders.map((f) => {
              const selected = selectedIds.has(f.id);
              return (
                <div
                  key={f.id}
                  onClick={(e) => handleClick(f, e)}
                  onDoubleClick={() => handleDoubleClick(f)}
                  onContextMenu={(e) => onContextMenu(e, f)}
                  onMouseEnter={() => onHoverFolder?.(f.id)}
                  className="group relative flex flex-col items-center gap-1.5 p-2.5 rounded-2xl cursor-pointer transition-colors hover:bg-[var(--surface)]"
                >
                  {/* Subtle icon selection backdrop (Finder style) */}
                  <div
                    className="p-2 rounded-xl transition-transform duration-150 group-active:scale-95"
                    style={{
                      background: selected ? 'var(--selected)' : 'transparent',
                    }}
                  >
                    <MacFolderIcon size={60} />
                  </div>

                  {/* macOS Finder centered blue pill label when selected */}
                  <span
                    title={f.name}
                    style={
                      selected
                        ? { background: 'var(--primary)', color: 'var(--primary-ink)' }
                        : { color: 'var(--ink)' }
                    }
                    className="text-xs font-medium text-center leading-snug px-2 py-0.5 rounded-md max-w-full line-clamp-2 break-words"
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
                    className="absolute top-1.5 right-1.5 p-1 rounded-full lg:hidden cursor-pointer opacity-70 hover:opacity-100"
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
        <section className="space-y-2.5">
          {multiSection && (
            <div className="text-xs font-medium" style={{ color: 'var(--ink-3)' }}>
              Photos &amp; Videos
            </div>
          )}
          <div className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-4 gap-2 sm:gap-2.5">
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

      {/* Documents, PDFs, Code, Archives */}
      {others.length > 0 && (
        <section className="space-y-2.5">
          {multiSection && (
            <div className="text-xs font-medium" style={{ color: 'var(--ink-3)' }}>
              Files
            </div>
          )}
          <div className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-4 gap-3">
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
                  className="h-24 b-b flex flex-col items-center justify-center gap-1.5 relative"
                >
                  <FileIcon fileType={f.fileType} size={28} />
                  <span className="mono text-[10px] font-medium" style={{ color: 'var(--ink-3)' }}>
                    {getExt(f.name)}
                  </span>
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
