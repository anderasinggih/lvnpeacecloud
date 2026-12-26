import { useEffect, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Cloud,
  Copy,
  Download,
  Lock,
  Play,
  Trash2,
  X,
} from 'lucide-react';
import { api } from '../../lib/api';
import { formatBytes, formatDate } from '../../lib/format';
import type { FileRecord, PublicShareMeta, ShareLink } from '../../lib/types';
import { FileIcon, MacFolderIcon } from '../../ui/FileIcon';
import { ConfirmDialog } from '../../ui/ConfirmDialog';
import { Modal } from '../../ui/Modal';

interface SharesViewProps {
  shares: ShareLink[];
  loading?: boolean;
  onRevoke: (id: number) => Promise<void> | void;
  onToast: (msg: string) => void;
}

export function SharesView({ shares, loading = false, onRevoke, onToast }: SharesViewProps) {
  const [revokeTarget, setRevokeTarget] = useState<ShareLink | null>(null);

  if (loading && shares.length === 0) {
    return (
      <div className="space-y-2.5">
        {Array.from({ length: 4 }).map((_, i) => (
          <div key={i} style={{ background: 'var(--card)' }} className="p-3.5 rounded-xl b-all flex items-center justify-between gap-3">
            <div className="space-y-2 flex-1 min-w-0">
              <div className="h-4 w-44 rounded-md skeleton-shimmer" />
              <div className="h-3 w-56 max-w-full rounded-md skeleton-shimmer" />
            </div>
            <div className="flex gap-1.5 shrink-0">
              <div className="h-8 w-16 rounded-lg skeleton-shimmer" />
              <div className="h-8 w-16 rounded-lg skeleton-shimmer" />
            </div>
          </div>
        ))}
      </div>
    );
  }

  if (shares.length === 0) {
    return (
      <div
        style={{ color: 'var(--ink-3)' }}
        className="py-28 px-6 text-center space-y-1.5"
      >
        <div className="text-[15px] font-semibold tracking-[-0.01em]" style={{ color: 'var(--ink-2)' }}>
          No Shared Links
        </div>
        <div className="text-xs max-w-[260px] mx-auto leading-relaxed">
          Share any file or folder to create a link.
        </div>
      </div>
    );
  }

  return (
    <>
      <div className="space-y-2.5">
        {shares.map((s) => {
          const fullUrl = `${window.location.origin}/s/${s.slug}`;
          return (
            <div
              key={s.id}
              style={{ background: 'var(--card)' }}
              className="p-3.5 rounded-xl b-all flex flex-col sm:flex-row sm:items-center justify-between gap-3"
            >
              <div className="min-w-0 space-y-0.5">
                <div className="text-sm font-medium truncate flex items-center gap-2">
                  {s.isFolder && <MacFolderIcon size={16} />}
                  <span className="truncate">{s.fileName || s.fileId}</span>
                </div>
                <div className="flex flex-wrap items-center gap-2 text-xs" style={{ color: 'var(--ink-2)' }}>
                  <a href={`/s/${s.slug}`} target="_blank" rel="noreferrer" className="mono hover:underline" style={{ color: 'var(--primary)' }}>
                    /s/{s.slug}
                  </a>
                  <span>·</span>
                  <span>{s.isFolder ? 'Folder' : 'File'}</span>
                  <span>·</span>
                  <span>{s.hasPassword ? 'PIN' : 'Public'}</span>
                  <span>·</span>
                  <span>{s.expiresAt ? `Expires ${formatDate(s.expiresAt)}` : 'No expiry'}</span>
                  <span>·</span>
                  <span className="mono">{s.downloadCount} downloads</span>
                </div>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={() => {
                    navigator.clipboard?.writeText(fullUrl).catch(() => {});
                    onToast('Link copied');
                  }}
                  style={{ background: 'var(--surface)', color: 'var(--ink)' }}
                  className="px-2.5 py-1.5 rounded-lg text-xs font-medium inline-flex items-center gap-1 hover:opacity-80 cursor-pointer"
                >
                  <Copy size={12} />
                  <span>Copy</span>
                </button>
                <button
                  type="button"
                  onClick={() => setRevokeTarget(s)}
                  style={{ color: 'var(--error)' }}
                  className="px-2 py-1.5 rounded-lg text-xs inline-flex items-center gap-1 hover:opacity-80 cursor-pointer"
                >
                  <Trash2 size={13} />
                  <span>Revoke</span>
                </button>
              </div>
            </div>
          );
        })}
      </div>

      <ConfirmDialog
        open={Boolean(revokeTarget)}
        title="Revoke link?"
        message={`People with /s/${revokeTarget?.slug || ''} won't be able to open it.`}
        confirmLabel="Revoke"
        onClose={() => setRevokeTarget(null)}
        onConfirm={async () => {
          if (revokeTarget) await onRevoke(revokeTarget.id);
        }}
      />
    </>
  );
}

interface ShareCreateModalProps {
  accountId: number;
  file: FileRecord | null;
  onClose: () => void;
  onCreated: (url: string) => void;
}

export function ShareCreateModal({ accountId, file, onClose, onCreated }: ShareCreateModalProps) {
  const [slug, setSlug] = useState('');
  const [pin, setPin] = useState('');
  const [expiresHours, setExpiresHours] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (file) {
      const guess = file.name
        .toLowerCase()
        .replace(/\.[^.]+$/, '')
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '')
        .slice(0, 18);
      setSlug(guess);
      setPin('');
      setExpiresHours(0);
      setError('');
    }
  }, [file]);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!file) return;
    setBusy(true);
    setError('');
    try {
      const link = await api.createShare(accountId, {
        fileId: file.id,
        slug: slug.trim() || undefined,
        pin: pin.trim() || undefined,
        expiresHours,
      });
      const url = `${window.location.origin}/s/${link.slug}`;
      navigator.clipboard?.writeText(url).catch(() => {});
      onCreated(url);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create share link');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal open={Boolean(file)} onClose={onClose}>
      <form onSubmit={handleSubmit} className="p-5 space-y-4">
        <div>
          <div className="text-sm font-semibold">Share Link</div>
          <div className="text-xs mt-0.5 truncate" style={{ color: 'var(--ink-3)' }}>
            {file?.name}
          </div>
        </div>

        {error && (
          <div className="text-xs px-3 py-2 rounded-lg" style={{ background: 'rgba(255,69,58,0.12)', color: 'var(--error)' }}>
            {error}
          </div>
        )}

        <div className="space-y-1">
          <label className="text-xs" style={{ color: 'var(--ink-2)' }}>
            Custom URL
          </label>
          <div className="flex items-center rounded-xl b-all overflow-hidden text-xs" style={{ background: 'var(--bg)' }}>
            <span className="px-2.5 py-2.5 mono b-r shrink-0" style={{ color: 'var(--ink-3)' }}>
              /s/
            </span>
            <input
              type="text"
              value={slug}
              onChange={(e) => setSlug(e.target.value.toLowerCase().replace(/[^a-z0-9-_]/g, ''))}
              placeholder="auto-generated"
              className="flex-1 px-2.5 py-2.5 bg-transparent focus:outline-none mono"
            />
          </div>
        </div>

        <div className="grid grid-cols-2 gap-2.5 text-xs">
          <div className="space-y-1">
            <label style={{ color: 'var(--ink-2)' }}>PIN (optional)</label>
            <input
              type="text"
              value={pin}
              onChange={(e) => setPin(e.target.value)}
              placeholder="Blank = public"
              style={{ background: 'var(--bg)' }}
              className="w-full h-9 px-2.5 rounded-xl b-all focus:outline-none"
            />
          </div>
          <div className="space-y-1">
            <label style={{ color: 'var(--ink-2)' }}>Expiration</label>
            <select
              value={expiresHours}
              onChange={(e) => setExpiresHours(Number(e.target.value))}
              style={{ background: 'var(--bg)' }}
              className="w-full h-9 px-2.5 rounded-xl b-all focus:outline-none"
            >
              <option value={0}>Never</option>
              <option value={24}>24 hours</option>
              <option value={168}>7 days</option>
              <option value={720}>30 days</option>
            </select>
          </div>
        </div>

        <div className="flex justify-end gap-2 text-xs pt-1">
          <button
            type="button"
            onClick={onClose}
            style={{ background: 'var(--surface)', color: 'var(--ink)' }}
            className="h-9 px-3.5 rounded-xl font-medium whitespace-nowrap shrink-0 cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={busy}
            style={{ background: 'var(--primary)', color: 'var(--primary-ink)' }}
            className="h-9 px-4 rounded-xl font-medium whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-60"
          >
            {busy ? 'Creating...' : 'Create & Copy'}
          </button>
        </div>
      </form>
    </Modal>
  );
}

function inferShareFileType(mime: string, name: string): string {
  const m = (mime || '').toLowerCase();
  const ext = name.toLowerCase().slice(name.lastIndexOf('.'));
  if (m.startsWith('image/')) return 'image';
  if (m.startsWith('video/')) return 'video';
  if (m.startsWith('audio/') || /\.(mp3|wav|m4a|ogg|flac|aac|opus)$/.test(ext)) return 'audio';
  if (
    m === 'application/pdf' ||
    ext === '.pdf' ||
    m === 'application/vnd.google-apps.document' ||
    m === 'application/vnd.google-apps.spreadsheet' ||
    m === 'application/vnd.google-apps.presentation' ||
    m === 'application/vnd.google-apps.drawing'
  ) {
    return 'pdf';
  }
  if (m.startsWith('text/') || m.includes('json') || /\.(txt|md|json|yaml|yml|xml|sql|go|ts|tsx|js|jsx|py|php|css|html|sh)$/.test(ext)) {
    return 'code';
  }
  if (/\.(zip|tar|gz|tgz|rar|7z)$/.test(ext)) return 'archive';
  if (/\.(doc|docx|xls|xlsx|ppt|pptx|csv)$/.test(ext)) return 'doc';
  return 'other';
}

export function PublicSharePage({ slug }: { slug: string }) {
  const [meta, setMeta] = useState<PublicShareMeta | null>(null);
  const [folderId, setFolderId] = useState<string | undefined>(undefined);
  const [error, setError] = useState('');
  const [pin, setPin] = useState('');
  const [busy, setBusy] = useState(false);
  const [textPreview, setTextPreview] = useState<string | null>(null);
  const [lightboxItem, setLightboxItem] = useState<FileRecord | null>(null);

  useEffect(() => {
    const saved = localStorage.getItem('lvn-theme') || 'system';
    const dark =
      saved === 'dark' || (saved === 'system' && window.matchMedia('(prefers-color-scheme: dark)').matches);
    document.documentElement.classList.toggle('dark', dark);
  }, []);

  async function load(targetFolder?: string) {
    setError('');
    try {
      const m = await api.publicShareMeta(slug, targetFolder);
      setMeta(m);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Link unavailable');
    }
  }

  useEffect(() => {
    void load(folderId);
  }, [slug, folderId]);

  const fileType = meta ? inferShareFileType(meta.fileMimeType, meta.fileName) : 'other';
  const baseShare = `/s/${encodeURIComponent(slug)}`;
  const streamUrl = `${baseShare}/stream`;
  const downloadUrl = `${baseShare}/download`;
  const hasRichPreview = Boolean(
    meta && !meta.requiresPassword && (meta.isFolder || ['image', 'video', 'audio', 'pdf', 'code'].includes(fileType))
  );

  useEffect(() => {
    setTextPreview(null);
    if (!meta || meta.requiresPassword || meta.isFolder || fileType !== 'code' || meta.fileSize > 2 * 1024 * 1024) return;
    let active = true;
    fetch(streamUrl, { credentials: 'include' })
      .then((r) => (r.ok ? r.text() : ''))
      .then((txt) => {
        if (active) setTextPreview(txt);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [meta, fileType, streamUrl]);

  async function handleUnlock(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      await api.unlockPublicShare(slug, pin);
      await load(folderId);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Invalid PIN');
    } finally {
      setBusy(false);
    }
  }

  const items = meta?.items || [];
  const folders = items.filter((f) => f.isFolder);
  const media = items.filter((f) => !f.isFolder && (f.fileType === 'image' || f.fileType === 'video'));
  const others = items.filter((f) => !f.isFolder && f.fileType !== 'image' && f.fileType !== 'video');
  const previewables = items.filter((f) => !f.isFolder);

  const stepLightbox = (dir: -1 | 1) => {
    if (!lightboxItem || previewables.length <= 1) return;
    const idx = previewables.findIndex((f) => f.id === lightboxItem.id);
    if (idx === -1) return;
    setLightboxItem(previewables[(idx + dir + previewables.length) % previewables.length]);
  };

  return (
    <div
      className="min-h-[100svh] md:h-full md:overflow-y-auto flex items-center justify-center p-3 sm:p-6 pt-safe-sidebar pb-safe-sheet"
      style={{ background: 'var(--bg)' }}
    >
      <div
        style={{ background: 'var(--card)' }}
        className={`w-full ${meta?.isFolder && !meta.requiresPassword ? 'max-w-4xl' : hasRichPreview ? 'max-w-2xl' : 'max-w-sm'} rounded-2xl b-all overflow-hidden shadow-sm`}
      >
        <div className="px-4 sm:px-5 py-3.5 b-b flex items-center justify-between gap-3">
          <div className="flex items-center gap-2 text-xs min-w-0">
            <Cloud size={15} style={{ color: 'var(--primary)' }} className="shrink-0" />
            <span className="font-semibold truncate">{meta?.fileName || 'Shared'}</span>
          </div>
          {meta && !meta.requiresPassword && (
            <a
              href={downloadUrl}
              style={{ background: 'var(--primary)', color: 'var(--primary-ink)' }}
              className="h-8 px-3 rounded-full text-xs font-medium inline-flex items-center gap-1.5 hover:brightness-95 shrink-0 whitespace-nowrap"
            >
              <Download size={13} />
              <span>{meta.isFolder ? 'Download All (.zip)' : 'Download'}</span>
            </a>
          )}
        </div>

        <div className="p-4 sm:p-6 space-y-5">
          {!meta && error && (
            <div className="py-6 text-center text-sm" style={{ color: 'var(--error)' }}>
              {error}
            </div>
          )}

          {meta && meta.requiresPassword && (
            <div className="text-center space-y-4 py-2">
              <div
                className="w-14 h-14 mx-auto rounded-2xl b-all flex items-center justify-center"
                style={{ background: 'var(--bg)' }}
              >
                <Lock size={24} style={{ color: 'var(--primary)' }} />
              </div>
              <div className="space-y-1">
                <div className="text-sm font-semibold break-words">{meta.fileName}</div>
                <div className="text-xs mono" style={{ color: 'var(--ink-3)' }}>
                  {meta.isFolder ? 'Protected Folder' : formatBytes(meta.fileSize)}
                  {meta.expiresAt ? ` · Expires ${formatDate(meta.expiresAt)}` : ''}
                </div>
              </div>
              {error && (
                <div className="text-xs px-3 py-2 rounded-lg" style={{ background: 'rgba(255,69,58,0.12)', color: 'var(--error)' }}>
                  {error}
                </div>
              )}
              <form onSubmit={handleUnlock} className="space-y-2.5 max-w-xs mx-auto">
                <input
                  type="password"
                  required
                  autoFocus
                  value={pin}
                  onChange={(e) => setPin(e.target.value)}
                  placeholder="Enter PIN to unlock"
                  style={{ background: 'var(--bg)', color: 'var(--ink)' }}
                  className="w-full h-11 px-3 rounded-xl b-all text-xs text-center mono focus:outline-none focus:border-[var(--primary)]"
                />
                <button
                  type="submit"
                  disabled={busy}
                  style={{ background: 'var(--primary)', color: 'var(--primary-ink)' }}
                  className="w-full h-11 rounded-xl text-xs font-medium cursor-pointer"
                >
                  {busy ? 'Unlocking...' : 'Unlock'}
                </button>
              </form>
            </div>
          )}

          {meta && !meta.requiresPassword && meta.isFolder && (
            <div className="space-y-5">
              {meta.breadcrumbs && meta.breadcrumbs.length > 1 && (
                <nav className="flex items-center gap-1 text-xs overflow-x-auto no-scrollbar whitespace-nowrap">
                  {meta.breadcrumbs.map((b, idx) => (
                    <span key={b.id} className="inline-flex items-center gap-1">
                      {idx > 0 && <ChevronRight size={12} style={{ color: 'var(--ink-3)' }} />}
                      <button
                        type="button"
                        onClick={() => setFolderId(idx === 0 ? undefined : b.id)}
                        style={{ color: idx === meta.breadcrumbs!.length - 1 ? 'var(--ink)' : 'var(--ink-2)' }}
                        className={`px-1.5 py-0.5 rounded hover:bg-[var(--hover)] cursor-pointer ${
                          idx === meta.breadcrumbs!.length - 1 ? 'font-semibold' : ''
                        }`}
                      >
                        {b.name}
                      </button>
                    </span>
                  ))}
                </nav>
              )}

              {items.length === 0 ? (
                <div className="py-12 text-center text-xs" style={{ color: 'var(--ink-3)' }}>
                  This folder is empty.
                </div>
              ) : (
                <>
                  {folders.length > 0 && (
                    <div className="grid grid-cols-3 sm:grid-cols-5 gap-2">
                      {folders.map((fld) => (
                        <button
                          key={fld.id}
                          type="button"
                          onClick={() => setFolderId(fld.id)}
                          className="flex flex-col items-center gap-1 p-2 rounded-xl hover:bg-[var(--hover)] cursor-pointer"
                        >
                          <MacFolderIcon size={50} />
                          <span className="text-xs font-medium text-center line-clamp-2 break-words">{fld.name}</span>
                        </button>
                      ))}
                    </div>
                  )}

                  {media.length > 0 && (
                    <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-2">
                      {media.map((f) => (
                        <div
                          key={f.id}
                          onClick={() => setLightboxItem(f)}
                          className="photo-tile group bg-zinc-900"
                        >
                          <img
                            src={`${baseShare}/thumbnail?fileId=${encodeURIComponent(f.id)}`}
                            alt={f.name}
                            loading="lazy"
                            className="photo-img"
                          />
                          {f.fileType === 'video' && (
                            <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
                              <span className="w-9 h-9 rounded-full bg-black/50 text-white flex items-center justify-center pl-0.5">
                                <Play size={15} fill="currentColor" />
                              </span>
                            </div>
                          )}
                          <div className="photo-scrim absolute inset-x-0 bottom-0 px-2.5 pt-8 pb-2 text-white opacity-0 group-hover:opacity-100 transition-opacity pointer-events-none">
                            <div className="text-xs font-medium truncate">{f.name}</div>
                            <div className="mono text-[10px] text-white/75">{formatBytes(f.size)}</div>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}

                  {others.length > 0 && (
                    <div style={{ background: 'var(--bg)' }} className="rounded-xl b-all divide-y divide-[var(--border)] overflow-hidden">
                      {others.map((f) => (
                        <div key={f.id} className="px-3.5 py-2.5 flex items-center justify-between gap-3 text-xs">
                          <button
                            type="button"
                            onClick={() => setLightboxItem(f)}
                            className="flex items-center gap-2.5 min-w-0 flex-1 text-left cursor-pointer"
                          >
                            <FileIcon fileType={f.fileType} size={17} />
                            <span className="font-medium truncate">{f.name}</span>
                          </button>
                          <div className="flex items-center gap-2 shrink-0">
                            <span className="mono" style={{ color: 'var(--ink-3)' }}>
                              {formatBytes(f.size)}
                            </span>
                            <a
                              href={`${downloadUrl}?fileId=${encodeURIComponent(f.id)}`}
                              style={{ color: 'var(--primary)' }}
                              className="p-1.5 rounded-lg hover:bg-[var(--primary-soft)]"
                              title="Download"
                            >
                              <Download size={14} />
                            </a>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </>
              )}
            </div>
          )}

          {meta && !meta.requiresPassword && !meta.isFolder && (
            <>
              {fileType === 'image' ? (
                <div
                  style={{ background: 'var(--bg)' }}
                  className="rounded-xl b-all overflow-hidden flex items-center justify-center p-3 sm:p-4"
                >
                  <img
                    src={streamUrl}
                    alt={meta.fileName}
                    className="max-h-[62dvh] max-w-full rounded-lg object-contain"
                  />
                </div>
              ) : fileType === 'video' ? (
                <div className="rounded-xl overflow-hidden bg-black">
                  <video src={streamUrl} controls playsInline className="w-full max-h-[62dvh]" />
                </div>
              ) : fileType === 'audio' ? (
                <div style={{ background: 'var(--bg)' }} className="rounded-xl b-all p-6 space-y-4 text-center">
                  <div className="flex justify-center">
                    <FileIcon fileType="audio" size={38} />
                  </div>
                  <audio src={streamUrl} controls className="w-full" />
                </div>
              ) : fileType === 'pdf' ? (
                <iframe
                  title={meta.fileName}
                  src={streamUrl}
                  className="w-full h-[64dvh] rounded-xl b-all bg-white"
                />
              ) : fileType === 'code' && textPreview !== null ? (
                <pre
                  style={{ background: 'var(--bg)', color: 'var(--ink)' }}
                  className="p-4 rounded-xl b-all text-xs overflow-auto max-h-[58dvh] leading-relaxed selectable m-0"
                >
                  {textPreview}
                </pre>
              ) : (
                <div
                  style={{ background: 'var(--bg)' }}
                  className="w-16 h-16 mx-auto rounded-2xl b-all flex items-center justify-center"
                >
                  <FileIcon fileType={fileType} size={30} />
                </div>
              )}

              <div className="space-y-0.5 min-w-0 pt-1">
                <div className="text-sm font-semibold break-words">{meta.fileName}</div>
                <div className="text-xs mono" style={{ color: 'var(--ink-3)' }}>
                  {formatBytes(meta.fileSize)}
                  {meta.expiresAt ? ` · Expires ${formatDate(meta.expiresAt)}` : ''}
                  {' · '}
                  {meta.downloadCount} downloads
                </div>
              </div>
            </>
          )}
        </div>
      </div>

      {lightboxItem && (
        <div className="fixed inset-0 z-50 bg-black/92 flex flex-col">
          <div className="flex items-center justify-between px-3 sm:px-4 pb-3 pt-safe-lightbox text-white bg-black/40 border-b border-white/10">
            <span className="text-sm font-medium truncate">{lightboxItem.name}</span>
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() => stepLightbox(-1)}
                className="h-8 w-8 rounded-full bg-white/10 hover:bg-white/20 flex items-center justify-center cursor-pointer"
              >
                <ChevronLeft size={16} />
              </button>
              <button
                type="button"
                onClick={() => stepLightbox(1)}
                className="h-8 w-8 rounded-full bg-white/10 hover:bg-white/20 flex items-center justify-center cursor-pointer"
              >
                <ChevronRight size={16} />
              </button>
              <a
                href={`${downloadUrl}?fileId=${encodeURIComponent(lightboxItem.id)}`}
                className="h-8 px-3 rounded-full text-xs font-medium bg-white text-black inline-flex items-center gap-1.5"
              >
                <Download size={13} />
                <span className="hidden sm:inline">Download</span>
              </a>
              <button
                type="button"
                onClick={() => setLightboxItem(null)}
                className="h-8 w-8 rounded-full bg-white/10 hover:bg-white/20 flex items-center justify-center cursor-pointer"
              >
                <X size={16} />
              </button>
            </div>
          </div>
          <div className="flex-1 flex items-center justify-center p-4 pb-safe overflow-auto">
            {(() => {
              const itemType = inferShareFileType(lightboxItem.mimeType, lightboxItem.name);
              const itemStream = `${streamUrl}?fileId=${encodeURIComponent(lightboxItem.id)}`;
              if (itemType === 'image') {
                return <img src={itemStream} alt={lightboxItem.name} className="max-h-[82dvh] max-w-full rounded-lg object-contain" />;
              }
              if (itemType === 'video') {
                return <video key={lightboxItem.id} src={itemStream} controls autoPlay playsInline className="max-h-[82dvh] max-w-full rounded-xl bg-black" />;
              }
              if (itemType === 'audio') {
                return <audio key={lightboxItem.id} src={itemStream} controls autoPlay className="w-full max-w-md" />;
              }
              if (itemType === 'pdf') {
                return <iframe title={lightboxItem.name} src={itemStream} className="w-full max-w-4xl h-[82dvh] rounded-xl bg-white" />;
              }
              return (
                <div className="text-center text-white space-y-3">
                  <div className="flex justify-center">
                    <FileIcon fileType={lightboxItem.fileType} size={40} />
                  </div>
                  <div className="text-sm font-medium">{lightboxItem.name}</div>
                  <a
                    href={`${downloadUrl}?fileId=${encodeURIComponent(lightboxItem.id)}`}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#0a84ff] text-white text-xs font-medium"
                  >
                    <Download size={13} />
                    <span>Download File</span>
                  </a>
                </div>
              );
            })()}
          </div>
        </div>
      )}
    </div>
  );
}
