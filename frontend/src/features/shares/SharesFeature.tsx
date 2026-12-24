import { useEffect, useState } from 'react';
import { Cloud, Copy, Download, Lock, Trash2 } from 'lucide-react';
import { api } from '../../lib/api';
import { formatBytes, formatDate } from '../../lib/format';
import type { FileRecord, PublicShareMeta, ShareLink } from '../../lib/types';
import { FileIcon } from '../../ui/FileIcon';
import { Modal } from '../../ui/Modal';

interface SharesViewProps {
  shares: ShareLink[];
  onRevoke: (id: number) => void;
  onToast: (msg: string) => void;
}

export function SharesView({ shares, onRevoke, onToast }: SharesViewProps) {
  if (shares.length === 0) {
    return (
      <div
        style={{ background: 'var(--card)', color: 'var(--ink-3)' }}
        className="rounded-xl b-all p-12 text-center space-y-1.5"
      >
        <div className="text-sm font-medium" style={{ color: 'var(--ink)' }}>
          No shared links yet
        </div>
        <div className="text-xs">Select any file and click Share to create a clean link on your own domain.</div>
      </div>
    );
  }

  return (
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
              <div className="text-sm font-medium truncate">{s.fileName || s.fileId}</div>
              <div className="flex flex-wrap items-center gap-2 text-xs" style={{ color: 'var(--ink-2)' }}>
                <a href={`/s/${s.slug}`} target="_blank" rel="noreferrer" className="mono hover:underline" style={{ color: 'var(--primary)' }}>
                  /s/{s.slug}
                </a>
                <span>·</span>
                <span>{s.hasPassword ? 'PIN protected' : 'Public'}</span>
                <span>·</span>
                <span>{s.expiresAt ? `Expires ${formatDate(s.expiresAt)}` : 'Never expires'}</span>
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
                onClick={() => onRevoke(s.id)}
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
          <div className="text-sm font-semibold">Create Share Link</div>
          <div className="text-xs mt-0.5 truncate" style={{ color: 'var(--ink-3)' }}>
            {file?.name}
          </div>
        </div>

        {error && (
          <div className="text-xs px-3 py-2 rounded-lg" style={{ background: 'rgba(220,38,38,0.1)', color: 'var(--error)' }}>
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
              className="w-full h-9 px-2 rounded-xl b-all focus:outline-none"
            >
              <option value={0}>Never</option>
              <option value={24}>24 hours</option>
              <option value={168}>7 days</option>
              <option value={720}>30 days</option>
            </select>
          </div>
        </div>

        <div className="flex justify-end gap-2 text-xs pt-1">
          <button type="button" onClick={onClose} className="px-3.5 py-2 rounded-lg b-all cursor-pointer">
            Cancel
          </button>
          <button
            type="submit"
            disabled={busy}
            style={{ background: 'var(--primary)', color: 'var(--primary-ink)' }}
            className="px-4 py-2 rounded-lg font-medium cursor-pointer disabled:opacity-60"
          >
            {busy ? 'Creating...' : 'Create & Copy'}
          </button>
        </div>
      </form>
    </Modal>
  );
}

export function PublicSharePage({ slug }: { slug: string }) {
  const [meta, setMeta] = useState<PublicShareMeta | null>(null);
  const [error, setError] = useState('');
  const [pin, setPin] = useState('');
  const [busy, setBusy] = useState(false);

  async function load() {
    setError('');
    try {
      const m = await api.publicShareMeta(slug);
      setMeta(m);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Link unavailable');
    }
  }

  useEffect(() => {
    void load();
  }, [slug]);

  async function handleUnlock(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      await api.unlockPublicShare(slug, pin);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Invalid PIN');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="h-[100dvh] flex items-center justify-center p-4" style={{ background: 'var(--bg)' }}>
      <div style={{ background: 'var(--card)' }} className="w-full max-w-sm rounded-2xl b-all p-6 text-center space-y-5 shadow-sm">
        <div className="flex items-center justify-center gap-2 text-xs" style={{ color: 'var(--ink-3)' }}>
          <Cloud size={15} style={{ color: 'var(--primary)' }} />
          <span>LVN Drive · Shared File</span>
        </div>

        {!meta && error && (
          <div className="py-4 text-sm" style={{ color: 'var(--error)' }}>
            {error}
          </div>
        )}

        {meta && (
          <>
            <div className="w-14 h-14 mx-auto rounded-2xl b-all flex items-center justify-center" style={{ background: 'var(--bg)' }}>
              {meta.requiresPassword ? <Lock size={24} style={{ color: 'var(--primary)' }} /> : <FileIcon fileType="other" size={28} />}
            </div>

            <div className="space-y-1">
              <div className="text-sm font-semibold break-words">{meta.fileName}</div>
              <div className="text-xs mono" style={{ color: 'var(--ink-3)' }}>
                {formatBytes(meta.fileSize)}
                {meta.expiresAt ? ` · Expires ${formatDate(meta.expiresAt)}` : ''}
              </div>
            </div>

            {error && (
              <div className="text-xs px-3 py-2 rounded-lg" style={{ background: 'rgba(220,38,38,0.1)', color: 'var(--error)' }}>
                {error}
              </div>
            )}

            {meta.requiresPassword ? (
              <form onSubmit={handleUnlock} className="space-y-2.5">
                <input
                  type="password"
                  required
                  value={pin}
                  onChange={(e) => setPin(e.target.value)}
                  placeholder="Enter PIN to unlock"
                  style={{ background: 'var(--bg)', color: 'var(--ink)' }}
                  className="w-full h-10 px-3 rounded-xl b-all text-xs text-center mono focus:outline-none focus:border-[var(--primary)]"
                />
                <button
                  type="submit"
                  disabled={busy}
                  style={{ background: 'var(--primary)', color: 'var(--primary-ink)' }}
                  className="w-full h-10 rounded-xl text-xs font-medium cursor-pointer"
                >
                  {busy ? 'Unlocking...' : 'Unlock File'}
                </button>
              </form>
            ) : (
              <a
                href={`/s/${encodeURIComponent(slug)}/download`}
                style={{ background: 'var(--primary)', color: 'var(--primary-ink)' }}
                className="w-full h-10 rounded-xl text-xs font-medium inline-flex items-center justify-center gap-2 hover:brightness-95"
              >
                <Download size={15} />
                <span>Download File</span>
              </a>
            )}
          </>
        )}
      </div>
    </div>
  );
}
