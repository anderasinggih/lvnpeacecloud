import { useState } from 'react';
import {
  CheckCircle2,
  ChevronRight,
  Eye,
  FolderOpen,
  Lock,
  Play,
  Trash2,
} from 'lucide-react';
import { api } from '../../lib/api';
import { formatBytes } from '../../lib/format';
import type { AnalyticsReport, FileRecord, FileTypeFilter } from '../../lib/types';
import { FileIcon, MacFolderIcon } from '../../ui/FileIcon';

interface DashboardViewProps {
  accountId: number;
  report?: AnalyticsReport;
  loading: boolean;
  onOpenFolder: (folderId: string) => void;
  onFilterByType: (type: FileTypeFilter) => void;
  onOpenTrash: () => void;
  onOpenShares: () => void;
  onPreviewFile: (f: FileRecord) => void;
  onTrashFile: (f: FileRecord) => void;
}

const TYPE_META: Record<string, { label: string; color: string; filter?: FileTypeFilter }> = {
  image: { label: 'Photos', color: '#0a84ff', filter: 'image' },
  video: { label: 'Videos', color: '#5ac8fa', filter: 'video' },
  pdf: { label: 'PDF', color: '#ff453a', filter: 'pdf' },
  doc: { label: 'Docs', color: '#ff9f0a', filter: 'doc' },
  audio: { label: 'Audio', color: '#30d158', filter: 'audio' },
  code: { label: 'Code', color: '#64d2ff', filter: 'code' },
  archive: { label: 'Archives', color: '#a1a1aa', filter: 'archive' },
  other: { label: 'Other', color: '#636366' },
};

function formatMonthLabel(ym: string): string {
  const [y, m] = ym.split('-').map(Number);
  if (!y || !m) return ym;
  return new Date(y, m - 1, 1).toLocaleDateString('en-US', { month: 'short' });
}

function FileRowThumb({ accountId, file }: { accountId: number; file: FileRecord }) {
  const [failed, setFailed] = useState(false);
  const canThumb = !failed && (Boolean(file.thumbnailLink) || file.fileType === 'image');
  const src = file.thumbnailLink ? api.thumbnailUrl(accountId, file.id) : api.streamUrl(accountId, file.id);

  if (canThumb) {
    return (
      <div className="relative w-9 h-9 rounded-lg overflow-hidden shrink-0 bg-zinc-900 b-all">
        <img
          src={src}
          alt=""
          loading="lazy"
          onError={() => setFailed(true)}
          className="w-full h-full object-cover"
        />
        {file.fileType === 'video' && (
          <span className="absolute inset-0 flex items-center justify-center bg-black/25 text-white">
            <Play size={11} fill="currentColor" />
          </span>
        )}
      </div>
    );
  }

  return (
    <div
      style={{ background: 'var(--bg)' }}
      className="w-9 h-9 rounded-lg b-all flex items-center justify-center shrink-0"
    >
      <FileIcon fileType={file.fileType} size={17} />
    </div>
  );
}

export function DashboardView({
  accountId,
  report,
  loading,
  onOpenFolder,
  onFilterByType,
  onOpenTrash,
  onOpenShares,
  onPreviewFile,
  onTrashFile,
}: DashboardViewProps) {
  if (loading && !report) {
    return (
      <div className="w-full space-y-5">
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
          <div style={{ background: 'var(--card)' }} className="xl:col-span-7 h-44 rounded-2xl b-all animate-pulse" />
          <div style={{ background: 'var(--card)' }} className="xl:col-span-5 h-44 rounded-2xl b-all animate-pulse" />
        </div>
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
          <div style={{ background: 'var(--card)' }} className="xl:col-span-7 h-64 rounded-2xl b-all animate-pulse" />
          <div style={{ background: 'var(--card)' }} className="xl:col-span-5 h-64 rounded-2xl b-all animate-pulse" />
        </div>
      </div>
    );
  }

  if (!report) return null;

  const { overview, byType, largestFiles, topFolders, duplicates, monthlyActivity, topShares } = report;
  const usedPct =
    overview.storageLimit > 0 ? Math.min(100, (overview.storageUsed / overview.storageLimit) * 100) : 0;
  const totalTypeBytes = byType.reduce((sum, t) => sum + t.bytes, 0) || 1;
  const maxFolderBytes = topFolders.reduce((m, f) => Math.max(m, f.totalBytes), 0) || 1;
  const maxMonthCount = monthlyActivity.reduce((m, b) => Math.max(m, b.count), 0) || 1;

  const sectionLabel = 'px-1 text-[11px] font-medium uppercase tracking-wider';

  return (
    <div className="w-full space-y-5 pb-4">
      {/* Row 1: Storage Overview (7 cols) + 6-Month Activity (5 cols) */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-stretch">
        <section className="xl:col-span-7 flex flex-col gap-2">
          <div className={sectionLabel} style={{ color: 'var(--ink-3)' }}>
            Storage
          </div>
          <div style={{ background: 'var(--card)' }} className="flex-1 rounded-2xl b-all overflow-hidden flex flex-col justify-between">
            <div className="p-4 sm:p-5 space-y-3.5">
              <div className="flex items-baseline justify-between gap-3">
                <div className="text-sm font-semibold">My Drive</div>
                <div className="mono text-xs" style={{ color: 'var(--ink-2)' }}>
                  <span className="font-semibold" style={{ color: 'var(--ink)' }}>
                    {formatBytes(overview.storageUsed)}
                  </span>{' '}
                  of {formatBytes(overview.storageLimit)} ({usedPct.toFixed(1)}%)
                </div>
              </div>

              <div
                className="w-full h-2.5 rounded-full overflow-hidden flex gap-[2px]"
                style={{ background: 'var(--surface)' }}
              >
                {byType.map((t) => {
                  const pct = t.bytes > 0 ? Math.max((t.bytes / totalTypeBytes) * 100, 1.5) : 0;
                  const meta = TYPE_META[t.fileType] || TYPE_META.other;
                  return (
                    <div
                      key={t.fileType}
                      title={`${meta.label}: ${formatBytes(t.bytes)} (${t.count} files)`}
                      style={{ width: `${pct}%`, background: meta.color }}
                      className="h-full first:rounded-l-full last:rounded-r-full"
                    />
                  );
                })}
              </div>

              <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 pt-0.5">
                {byType.map((t) => {
                  const meta = TYPE_META[t.fileType] || TYPE_META.other;
                  const clickable = Boolean(meta.filter);
                  return (
                    <button
                      key={t.fileType}
                      type="button"
                      disabled={!clickable}
                      onClick={() => meta.filter && onFilterByType(meta.filter)}
                      className={`inline-flex items-center gap-1.5 text-xs ${
                        clickable ? 'hover:opacity-75 cursor-pointer' : 'cursor-default'
                      }`}
                    >
                      <span className="w-2 h-2 rounded-full shrink-0" style={{ background: meta.color }} />
                      <span style={{ color: 'var(--ink)' }}>{meta.label}</span>
                      <span className="mono" style={{ color: 'var(--ink-3)' }}>
                        {formatBytes(t.bytes)}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="grid grid-cols-3 divide-x divide-[var(--border)] b-t text-xs">
              <div className="px-4 py-3">
                <div className="text-[11px]" style={{ color: 'var(--ink-3)' }}>
                  Indexed
                </div>
                <div className="mono font-semibold mt-0.5 truncate">
                  {overview.totalFiles} files · {overview.totalFolders} folders
                </div>
              </div>

              <button
                type="button"
                onClick={onOpenTrash}
                className="px-4 py-3 text-left hover:bg-[var(--hover)] transition-colors cursor-pointer"
              >
                <div className="text-[11px] flex items-center justify-between" style={{ color: 'var(--ink-3)' }}>
                  <span>Trash</span>
                  <ChevronRight size={12} />
                </div>
                <div className="mono font-semibold mt-0.5 truncate">
                  {formatBytes(overview.trashBytes)}{' '}
                  <span className="font-normal" style={{ color: 'var(--ink-3)' }}>
                    ({overview.trashCount})
                  </span>
                </div>
              </button>

              <button
                type="button"
                onClick={onOpenShares}
                className="px-4 py-3 text-left hover:bg-[var(--hover)] transition-colors cursor-pointer"
              >
                <div className="text-[11px] flex items-center justify-between" style={{ color: 'var(--ink-3)' }}>
                  <span>Vault &amp; Shares</span>
                  <ChevronRight size={12} />
                </div>
                <div className="mono font-semibold mt-0.5 flex items-center gap-1.5 truncate">
                  <Lock size={11} style={{ color: 'var(--primary)' }} className="shrink-0" />
                  <span className="truncate">
                    {overview.protectedFoldersCount} · {overview.shareLinksCount} links
                  </span>
                </div>
              </button>
            </div>
          </div>
        </section>

        <section className="xl:col-span-5 flex flex-col gap-2">
          <div className="flex items-center justify-between px-1">
            <span className="text-[11px] font-medium uppercase tracking-wider" style={{ color: 'var(--ink-3)' }}>
              Activity
            </span>
            <span className="text-[11px]" style={{ color: 'var(--ink-3)' }}>
              Files modified / month
            </span>
          </div>
          <div
            style={{ background: 'var(--card)' }}
            className="flex-1 rounded-2xl b-all px-4 py-5 sm:px-5 flex items-center"
          >
            {monthlyActivity.length === 0 ? (
              <div className="w-full text-center text-xs" style={{ color: 'var(--ink-3)' }}>
                No activity recorded yet.
              </div>
            ) : (
              <div className="w-full grid grid-cols-6 gap-2.5">
                {monthlyActivity.map((m) => {
                  const hPct = Math.max(8, Math.round((m.count / maxMonthCount) * 100));
                  return (
                    <div
                      key={m.month}
                      title={`${m.month}: ${m.count} files (${formatBytes(m.bytes)})`}
                      className="flex flex-col items-center gap-2 min-w-0"
                    >
                      <span className="mono text-[11px] leading-none" style={{ color: 'var(--ink-2)' }}>
                        {m.count}
                      </span>
                      <div
                        className="w-full max-w-[28px] h-24 rounded-lg overflow-hidden flex items-end"
                        style={{ background: 'var(--surface)' }}
                      >
                        <div
                          className="w-full rounded-t-md transition-all"
                          style={{ height: `${hPct}%`, background: 'var(--primary)' }}
                        />
                      </div>
                      <span className="text-[11px] leading-none" style={{ color: 'var(--ink-3)' }}>
                        {formatMonthLabel(m.month)}
                      </span>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </section>
      </div>

      {/* Row 2: Largest Files (7 cols) + Folders / Duplicates / Shares (5 cols) */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
        <section className="xl:col-span-7 space-y-2">
          <div className="flex items-center justify-between px-1">
            <span className="text-[11px] font-medium uppercase tracking-wider" style={{ color: 'var(--ink-3)' }}>
              Largest Files
            </span>
            <span className="mono text-[11px]" style={{ color: 'var(--ink-3)' }}>
              Top {Math.min(largestFiles.length, 10)}
            </span>
          </div>
          <div style={{ background: 'var(--card)' }} className="rounded-2xl b-all divide-y divide-[var(--border)] overflow-hidden">
            {largestFiles.length === 0 ? (
              <div className="px-4 py-8 text-center text-xs" style={{ color: 'var(--ink-3)' }}>
                No files indexed yet.
              </div>
            ) : (
              largestFiles.map((f) => (
                <div
                  key={f.id}
                  className="px-3.5 sm:px-4 py-2.5 flex items-center justify-between gap-3 hover:bg-[var(--hover)] transition-colors"
                >
                  <button
                    type="button"
                    onClick={() => onPreviewFile(f)}
                    className="flex items-center gap-3 min-w-0 flex-1 text-left cursor-pointer"
                  >
                    <FileRowThumb accountId={accountId} file={f} />
                    <div className="min-w-0">
                      <div className="text-[13px] font-medium truncate">{f.name}</div>
                      <div className="text-[11px] truncate" style={{ color: 'var(--ink-3)' }}>
                        {f.parentName || 'My Drive'}
                      </div>
                    </div>
                  </button>
                  <div className="flex items-center gap-1 shrink-0">
                    <span className="mono text-xs mr-1.5" style={{ color: 'var(--ink-2)' }}>
                      {formatBytes(f.size)}
                    </span>
                    <button
                      type="button"
                      title="Open folder"
                      onClick={() => onOpenFolder(f.parentId || 'root')}
                      className="p-1.5 rounded-lg hover:bg-[var(--surface)] cursor-pointer"
                      style={{ color: 'var(--ink-3)' }}
                    >
                      <FolderOpen size={14} />
                    </button>
                    {f.canTrash && (
                      <button
                        type="button"
                        title="Move to Trash"
                        onClick={() => onTrashFile(f)}
                        className="p-1.5 rounded-lg hover:bg-red-500/10 cursor-pointer"
                        style={{ color: 'var(--error)' }}
                      >
                        <Trash2 size={14} />
                      </button>
                    )}
                  </div>
                </div>
              ))
            )}
          </div>
        </section>

        <div className="xl:col-span-5 space-y-5">
          {/* Top Folders */}
          {topFolders.length > 0 && (
            <section className="space-y-2">
              <div className={sectionLabel} style={{ color: 'var(--ink-3)' }}>
                Folders
              </div>
              <div style={{ background: 'var(--card)' }} className="rounded-2xl b-all divide-y divide-[var(--border)] overflow-hidden">
                {topFolders.map((fld) => {
                  const pct = Math.max(3, (fld.totalBytes / maxFolderBytes) * 100);
                  return (
                    <button
                      key={fld.id}
                      type="button"
                      onClick={() => onOpenFolder(fld.id)}
                      className="w-full px-4 py-3 hover:bg-[var(--hover)] text-left flex items-center gap-3 transition-colors cursor-pointer"
                    >
                      <MacFolderIcon size={20} locked={fld.protected} />
                      <div className="flex-1 min-w-0 space-y-1.5">
                        <div className="flex items-center justify-between gap-2 text-[13px]">
                          <span className="font-medium truncate">{fld.name}</span>
                          <span className="mono text-xs shrink-0" style={{ color: 'var(--ink-2)' }}>
                            {formatBytes(fld.totalBytes)}{' '}
                            <span style={{ color: 'var(--ink-3)' }}>({fld.fileCount})</span>
                          </span>
                        </div>
                        <div className="w-full h-1 rounded-full overflow-hidden" style={{ background: 'var(--surface)' }}>
                          <div
                            className="h-full rounded-full"
                            style={{ width: `${pct}%`, background: 'var(--primary)' }}
                          />
                        </div>
                      </div>
                      <ChevronRight size={14} className="shrink-0" style={{ color: 'var(--ink-3)' }} />
                    </button>
                  );
                })}
              </div>
            </section>
          )}

          {/* Duplicates (Exact MD5) */}
          <section className="space-y-2">
            <div className="flex items-center justify-between px-1">
              <span className="text-[11px] font-medium uppercase tracking-wider" style={{ color: 'var(--ink-3)' }}>
                Duplicates (MD5)
              </span>
              {overview.duplicateWastedBytes > 0 && (
                <span className="mono text-[11px] font-medium" style={{ color: 'var(--warning)' }}>
                  {formatBytes(overview.duplicateWastedBytes)} reclaimable
                </span>
              )}
            </div>
            <div style={{ background: 'var(--card)' }} className="rounded-2xl b-all divide-y divide-[var(--border)] overflow-hidden">
              {duplicates.length === 0 ? (
                <div className="px-4 py-3.5 flex items-center gap-2.5 text-xs">
                  <CheckCircle2 size={15} style={{ color: 'var(--success)' }} className="shrink-0" />
                  <span className="font-medium">No duplicate files</span>
                  <span className="truncate" style={{ color: 'var(--ink-3)' }}>
                    · All checksums unique
                  </span>
                </div>
              ) : (
                duplicates.map((grp) => (
                  <div key={grp.md5} className="px-4 py-3 space-y-2">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-medium">
                        {grp.count} copies · {formatBytes(grp.size)}
                      </span>
                      <span className="mono text-[11px]" style={{ color: 'var(--warning)' }}>
                        Save {formatBytes(grp.wastedBytes)}
                      </span>
                    </div>
                    <div className="space-y-1.5">
                      {grp.files.map((f, idx) => (
                        <div key={f.id} className="flex items-center justify-between gap-2.5 text-xs">
                          <div className="min-w-0 flex-1 flex items-center gap-2.5">
                            <FileRowThumb accountId={accountId} file={f} />
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center gap-1.5 min-w-0">
                                <span className="truncate font-medium">{f.name}</span>
                                {idx === 0 && (
                                  <span
                                    className="text-[10px] px-1.5 py-0.5 rounded-full font-medium shrink-0"
                                    style={{ background: 'var(--primary-soft)', color: 'var(--primary)' }}
                                  >
                                    Keep
                                  </span>
                                )}
                              </div>
                              <div className="text-[11px] truncate" style={{ color: 'var(--ink-3)' }}>
                                {f.parentName || 'My Drive'}
                              </div>
                            </div>
                          </div>
                          <div className="flex items-center gap-1 shrink-0">
                            <button
                              type="button"
                              title="Quick Look"
                              onClick={() => onPreviewFile(f)}
                              className="p-1.5 rounded hover:bg-[var(--surface)] cursor-pointer"
                              style={{ color: 'var(--ink-3)' }}
                            >
                              <Eye size={13} />
                            </button>
                            {f.canTrash && (
                              <button
                                type="button"
                                title="Move copy to Trash"
                                onClick={() => onTrashFile(f)}
                                className="p-1.5 rounded hover:bg-red-500/10 cursor-pointer"
                                style={{ color: 'var(--error)' }}
                              >
                                <Trash2 size={13} />
                              </button>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                ))
              )}
            </div>
          </section>

          {/* Active Share Links */}
          {topShares.length > 0 && (
            <section className="space-y-2">
              <div className="flex items-center justify-between px-1">
                <span className="text-[11px] font-medium uppercase tracking-wider" style={{ color: 'var(--ink-3)' }}>
                  Shared Links
                </span>
                <button
                  type="button"
                  onClick={onOpenShares}
                  style={{ color: 'var(--primary)' }}
                  className="text-[11px] font-medium hover:underline cursor-pointer"
                >
                  Manage all
                </button>
              </div>
              <div style={{ background: 'var(--card)' }} className="rounded-2xl b-all divide-y divide-[var(--border)] overflow-hidden">
                {topShares.map((sh) => (
                  <div key={sh.id} className="px-4 py-2.5 flex items-center justify-between gap-3 text-xs">
                    <span className="font-medium truncate">{sh.fileName || sh.slug}</span>
                    <span className="mono shrink-0" style={{ color: 'var(--ink-3)' }}>
                      {sh.downloadCount} downloads
                    </span>
                  </div>
                ))}
              </div>
            </section>
          )}
        </div>
      </div>
    </div>
  );
}
