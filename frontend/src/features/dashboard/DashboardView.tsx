import {
  CheckCircle2,
  Copy,
  Eye,
  FolderOpen,
  HardDrive,
  Link2,
  Lock,
  Trash2,
} from 'lucide-react';
import { formatBytes } from '../../lib/format';
import type { AnalyticsReport, FileRecord, FileTypeFilter } from '../../lib/types';
import { FileIcon, MacFolderIcon } from '../../ui/FileIcon';

interface DashboardViewProps {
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
  video: { label: 'Videos', color: '#30d158', filter: 'video' },
  audio: { label: 'Audio', color: '#bf5af2', filter: 'audio' },
  pdf: { label: 'PDF', color: '#ff453a', filter: 'pdf' },
  doc: { label: 'Docs', color: '#ff9f0a', filter: 'doc' },
  code: { label: 'Code', color: '#5ac8fa', filter: 'code' },
  archive: { label: 'Archives', color: '#64d2ff', filter: 'archive' },
  other: { label: 'Other', color: '#8e8e93' },
};

function formatMonthLabel(ym: string): string {
  const [y, m] = ym.split('-').map(Number);
  if (!y || !m) return ym;
  return new Date(y, m - 1, 1).toLocaleDateString('en-US', { month: 'short' });
}

export function DashboardView({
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
      <div className="space-y-4">
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          {Array.from({ length: 4 }).map((_, i) => (
            <div key={i} style={{ background: 'var(--card)' }} className="h-24 rounded-2xl b-all animate-pulse" />
          ))}
        </div>
        <div style={{ background: 'var(--card)' }} className="h-32 rounded-2xl b-all animate-pulse" />
      </div>
    );
  }

  if (!report) return null;

  const { overview, byType, largestFiles, topFolders, duplicates, monthlyActivity, topShares } = report;
  const usedPct =
    overview.storageLimit > 0 ? Math.min(100, (overview.storageUsed / overview.storageLimit) * 100) : 0;
  const reclaimableBytes = overview.trashBytes + overview.duplicateWastedBytes;
  const totalTypeBytes = byType.reduce((sum, t) => sum + t.bytes, 0) || 1;
  const maxFolderBytes = topFolders.reduce((m, f) => Math.max(m, f.totalBytes), 0) || 1;
  const maxMonthCount = monthlyActivity.reduce((m, b) => Math.max(m, b.count), 0) || 1;

  return (
    <div className="space-y-5 pb-4">
      {/* KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5 sm:gap-3">
        <div style={{ background: 'var(--card)' }} className="p-4 rounded-2xl b-all space-y-1">
          <div className="text-[11px] font-medium flex items-center justify-between" style={{ color: 'var(--ink-3)' }}>
            <span>Storage Used</span>
            <HardDrive size={13} style={{ color: 'var(--primary)' }} />
          </div>
          <div className="text-lg font-semibold mono tracking-tight">{formatBytes(overview.storageUsed)}</div>
          <div className="text-[11px] mono" style={{ color: 'var(--ink-3)' }}>
            {usedPct.toFixed(1)}% of {formatBytes(overview.storageLimit)}
          </div>
        </div>

        <div style={{ background: 'var(--card)' }} className="p-4 rounded-2xl b-all space-y-1">
          <div className="text-[11px] font-medium" style={{ color: 'var(--ink-3)' }}>
            My Drive Index
          </div>
          <div className="text-lg font-semibold mono tracking-tight">
            {overview.totalFiles.toLocaleString()}
          </div>
          <div className="text-[11px]" style={{ color: 'var(--ink-3)' }}>
            {overview.totalFolders} folders · {formatBytes(overview.indexedBytes)}
          </div>
        </div>

        <button
          type="button"
          onClick={onOpenTrash}
          style={{ background: 'var(--card)' }}
          className="p-4 rounded-2xl b-all space-y-1 text-left hover:opacity-90 transition-opacity cursor-pointer"
        >
          <div className="text-[11px] font-medium flex items-center justify-between" style={{ color: 'var(--ink-3)' }}>
            <span>Reclaimable</span>
            <Trash2 size={13} style={{ color: reclaimableBytes > 0 ? 'var(--warning)' : 'var(--success)' }} />
          </div>
          <div className="text-lg font-semibold mono tracking-tight">{formatBytes(reclaimableBytes)}</div>
          <div className="text-[11px]" style={{ color: 'var(--ink-3)' }}>
            {overview.trashCount} in Trash · {overview.duplicateGroupsCount} dup groups
          </div>
        </button>

        <button
          type="button"
          onClick={onOpenShares}
          style={{ background: 'var(--card)' }}
          className="p-4 rounded-2xl b-all space-y-1 text-left hover:opacity-90 transition-opacity cursor-pointer"
        >
          <div className="text-[11px] font-medium flex items-center justify-between" style={{ color: 'var(--ink-3)' }}>
            <span>Vault &amp; Shares</span>
            <Lock size={13} style={{ color: 'var(--primary)' }} />
          </div>
          <div className="text-lg font-semibold mono tracking-tight">
            {overview.protectedFoldersCount} locked
          </div>
          <div className="text-[11px]" style={{ color: 'var(--ink-3)' }}>
            {overview.shareLinksCount} links · {overview.totalShareDownloads} downloads
          </div>
        </button>
      </div>

      {/* Apple-Style Multi-Segment Storage Breakdown */}
      <section style={{ background: 'var(--card)' }} className="p-4 sm:p-5 rounded-2xl b-all space-y-4">
        <div className="flex items-center justify-between gap-2">
          <div>
            <h2 className="text-xs font-semibold">Storage Breakdown</h2>
            <p className="text-[11px]" style={{ color: 'var(--ink-3)' }}>
              Click any category to browse those files
            </p>
          </div>
          <span className="mono text-xs font-medium">{formatBytes(overview.indexedBytes)}</span>
        </div>

        {/* Segmented Bar */}
        <div
          className="w-full h-3 rounded-full overflow-hidden flex gap-0.5 p-0.5"
          style={{ background: 'var(--surface)' }}
        >
          {byType.map((t) => {
            const pct = Math.max((t.bytes / totalTypeBytes) * 100, t.bytes > 0 ? 1.5 : 0);
            const meta = TYPE_META[t.fileType] || TYPE_META.other;
            return (
              <div
                key={t.fileType}
                title={`${meta.label}: ${formatBytes(t.bytes)} (${t.count} files)`}
                style={{ width: `${pct}%`, background: meta.color }}
                className="h-full first:rounded-l-full last:rounded-r-full transition-all"
              />
            );
          })}
        </div>

        {/* Clickable Category Pills */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
          {byType.map((t) => {
            const meta = TYPE_META[t.fileType] || TYPE_META.other;
            const clickable = Boolean(meta.filter);
            return (
              <button
                key={t.fileType}
                type="button"
                disabled={!clickable}
                onClick={() => meta.filter && onFilterByType(meta.filter)}
                style={{ background: 'var(--bg)' }}
                className={`p-2.5 rounded-xl b-all text-left flex items-center justify-between gap-2 ${
                  clickable ? 'hover:opacity-85 cursor-pointer' : 'cursor-default'
                }`}
              >
                <div className="flex items-center gap-2 min-w-0">
                  <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ background: meta.color }} />
                  <div className="min-w-0">
                    <div className="text-xs font-medium truncate">{meta.label}</div>
                    <div className="text-[10px] mono" style={{ color: 'var(--ink-3)' }}>
                      {t.count} files
                    </div>
                  </div>
                </div>
                <span className="mono text-[11px] font-medium shrink-0">{formatBytes(t.bytes)}</span>
              </button>
            );
          })}
        </div>
      </section>

      {/* Main 2-Column Actionable Panels */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {/* Largest Files (Actionable Cleanup) */}
        <section style={{ background: 'var(--card)' }} className="rounded-2xl b-all overflow-hidden flex flex-col">
          <div className="px-4 py-3 b-b flex items-center justify-between">
            <h2 className="text-xs font-semibold">Largest Files</h2>
            <span className="text-[11px]" style={{ color: 'var(--ink-3)' }}>
              Top {largestFiles.length}
            </span>
          </div>
          {largestFiles.length === 0 ? (
            <div className="p-8 text-center text-xs" style={{ color: 'var(--ink-3)' }}>
              No files indexed yet.
            </div>
          ) : (
            <div className="divide-y divide-[var(--border)]">
              {largestFiles.map((f) => (
                <div
                  key={f.id}
                  className="px-4 py-2.5 flex items-center justify-between gap-2.5 hover:bg-[var(--hover)] transition-colors"
                >
                  <button
                    type="button"
                    onClick={() => onPreviewFile(f)}
                    className="flex items-center gap-2.5 min-w-0 flex-1 text-left cursor-pointer"
                  >
                    <FileIcon fileType={f.fileType} size={17} />
                    <div className="min-w-0">
                      <div className="text-xs font-medium truncate">{f.name}</div>
                      <div className="text-[10px] truncate" style={{ color: 'var(--ink-3)' }}>
                        {f.parentName || 'My Drive'}
                      </div>
                    </div>
                  </button>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <span className="mono text-[11px] font-medium mr-1">{formatBytes(f.size)}</span>
                    <button
                      type="button"
                      title="Open folder"
                      onClick={() => onOpenFolder(f.parentId || 'root')}
                      className="p-1.5 rounded-lg hover:bg-[var(--surface)] cursor-pointer"
                      style={{ color: 'var(--ink-2)' }}
                    >
                      <FolderOpen size={13} />
                    </button>
                    {f.canTrash && (
                      <button
                        type="button"
                        title="Move to Trash"
                        onClick={() => onTrashFile(f)}
                        className="p-1.5 rounded-lg hover:bg-red-500/10 cursor-pointer"
                        style={{ color: 'var(--error)' }}
                      >
                        <Trash2 size={13} />
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>

        {/* Exact Duplicate Files (MD5 Checksum) */}
        <section style={{ background: 'var(--card)' }} className="rounded-2xl b-all overflow-hidden flex flex-col">
          <div className="px-4 py-3 b-b flex items-center justify-between">
            <div className="flex items-center gap-1.5">
              <Copy size={13} style={{ color: 'var(--primary)' }} />
              <h2 className="text-xs font-semibold">Duplicate Files (Exact MD5)</h2>
            </div>
            {overview.duplicateWastedBytes > 0 && (
              <span className="mono text-[11px] font-medium" style={{ color: 'var(--warning)' }}>
                {formatBytes(overview.duplicateWastedBytes)} wasted
              </span>
            )}
          </div>
          {duplicates.length === 0 ? (
            <div className="p-8 text-center space-y-2 flex-1 flex flex-col items-center justify-center">
              <CheckCircle2 size={22} style={{ color: 'var(--success)' }} />
              <div className="text-xs font-medium">No duplicates detected</div>
              <div className="text-[11px]" style={{ color: 'var(--ink-3)' }}>
                Every file in My Drive has a unique MD5 checksum.
              </div>
            </div>
          ) : (
            <div className="divide-y divide-[var(--border)] max-h-[420px] overflow-y-auto">
              {duplicates.map((grp) => (
                <div key={grp.md5} className="p-3.5 space-y-2">
                  <div className="flex items-center justify-between text-[11px]">
                    <span className="font-medium">
                      {grp.count} identical copies · {formatBytes(grp.size)} each
                    </span>
                    <span className="mono" style={{ color: 'var(--warning)' }}>
                      Save {formatBytes(grp.wastedBytes)}
                    </span>
                  </div>
                  <div className="space-y-1">
                    {grp.files.map((f, idx) => (
                      <div
                        key={f.id}
                        style={{ background: 'var(--bg)' }}
                        className="px-2.5 py-1.5 rounded-lg flex items-center justify-between gap-2 text-xs"
                      >
                        <div className="min-w-0 flex-1">
                          <div className="truncate font-medium flex items-center gap-1.5">
                            <span className="truncate">{f.name}</span>
                            {idx === 0 && (
                              <span
                                className="text-[9px] px-1.5 py-0.5 rounded-full font-medium shrink-0"
                                style={{ background: 'var(--primary-soft)', color: 'var(--primary)' }}
                              >
                                Keep
                              </span>
                            )}
                          </div>
                          <div className="text-[10px] truncate" style={{ color: 'var(--ink-3)' }}>
                            {f.parentName || 'My Drive'}
                          </div>
                        </div>
                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            title="Quick Look"
                            onClick={() => onPreviewFile(f)}
                            className="p-1 rounded hover:bg-[var(--surface)] cursor-pointer"
                            style={{ color: 'var(--ink-2)' }}
                          >
                            <Eye size={13} />
                          </button>
                          {f.canTrash && (
                            <button
                              type="button"
                              title="Move copy to Trash"
                              onClick={() => onTrashFile(f)}
                              className="p-1 rounded hover:bg-red-500/10 cursor-pointer"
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
              ))}
            </div>
          )}
        </section>

        {/* Largest Folders */}
        <section style={{ background: 'var(--card)' }} className="rounded-2xl b-all overflow-hidden">
          <div className="px-4 py-3 b-b flex items-center justify-between">
            <h2 className="text-xs font-semibold">Top Folders by Size</h2>
            <span className="text-[11px]" style={{ color: 'var(--ink-3)' }}>
              My Drive
            </span>
          </div>
          {topFolders.length === 0 ? (
            <div className="p-8 text-center text-xs" style={{ color: 'var(--ink-3)' }}>
              No folders yet.
            </div>
          ) : (
            <div className="p-3 space-y-2">
              {topFolders.map((fld) => {
                const pct = Math.max(4, (fld.totalBytes / maxFolderBytes) * 100);
                return (
                  <button
                    key={fld.id}
                    type="button"
                    onClick={() => onOpenFolder(fld.id)}
                    className="w-full p-2 rounded-xl hover:bg-[var(--hover)] text-left space-y-1.5 transition-colors cursor-pointer"
                  >
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span className="flex items-center gap-2 min-w-0">
                        <MacFolderIcon size={18} locked={fld.protected} />
                        <span className="font-medium truncate">{fld.name}</span>
                      </span>
                      <span className="mono text-[11px] shrink-0" style={{ color: 'var(--ink-2)' }}>
                        {formatBytes(fld.totalBytes)} · {fld.fileCount}
                      </span>
                    </div>
                    <div className="w-full h-1.5 rounded-full overflow-hidden" style={{ background: 'var(--surface)' }}>
                      <div
                        className="h-full rounded-full"
                        style={{ width: `${pct}%`, background: 'var(--primary)' }}
                      />
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </section>

        {/* Monthly Activity + Top Shares */}
        <section style={{ background: 'var(--card)' }} className="rounded-2xl b-all overflow-hidden flex flex-col">
          <div className="px-4 py-3 b-b flex items-center justify-between">
            <h2 className="text-xs font-semibold">Recent Activity (6 Months)</h2>
            <span className="text-[11px]" style={{ color: 'var(--ink-3)' }}>
              Files modified
            </span>
          </div>
          <div className="p-4 flex-1 flex flex-col justify-between gap-4">
            {monthlyActivity.length === 0 ? (
              <div className="py-8 text-center text-xs" style={{ color: 'var(--ink-3)' }}>
                No activity recorded yet.
              </div>
            ) : (
              <div className="grid grid-cols-6 gap-2 items-end h-32 pt-4">
                {monthlyActivity.map((m) => {
                  const hPct = Math.max(10, Math.round((m.count / maxMonthCount) * 100));
                  return (
                    <div key={m.month} className="flex flex-col items-center gap-1.5 h-full justify-end">
                      <span className="mono text-[10px]" style={{ color: 'var(--ink-3)' }}>
                        {m.count}
                      </span>
                      <div
                        title={`${m.month}: ${m.count} files (${formatBytes(m.bytes)})`}
                        className="w-full max-w-[34px] rounded-t-lg transition-all"
                        style={{ height: `${hPct}%`, background: 'var(--primary)' }}
                      />
                      <span className="text-[10px] font-medium" style={{ color: 'var(--ink-2)' }}>
                        {formatMonthLabel(m.month)}
                      </span>
                    </div>
                  );
                })}
              </div>
            )}

            {topShares.length > 0 && (
              <div className="pt-3 b-t space-y-1.5">
                <div className="flex items-center justify-between text-[11px]">
                  <span className="font-medium flex items-center gap-1.5" style={{ color: 'var(--ink-2)' }}>
                    <Link2 size={12} style={{ color: 'var(--primary)' }} />
                    <span>Active Share Links</span>
                  </span>
                  <button
                    type="button"
                    onClick={onOpenShares}
                    style={{ color: 'var(--primary)' }}
                    className="hover:underline cursor-pointer"
                  >
                    Manage all
                  </button>
                </div>
                {topShares.slice(0, 3).map((sh) => (
                  <div key={sh.id} className="flex items-center justify-between text-xs gap-2">
                    <span className="truncate">{sh.fileName || sh.slug}</span>
                    <span className="mono text-[11px] shrink-0" style={{ color: 'var(--ink-3)' }}>
                      {sh.downloadCount} dl
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </section>
      </div>
    </div>
  );
}
