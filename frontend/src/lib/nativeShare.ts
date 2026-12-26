import { api } from './api';
import type { FileRecord } from './types';

const MAX_NATIVE_SHARE_BYTES = 100 * 1024 * 1024;

export interface NativeShareOutcome {
  ok: boolean;
  cancelled?: boolean;
  fallbackDownloaded?: boolean;
  message: string;
}

function resolveShareFileName(f: FileRecord, contentType: string): string {
  if (
    f.mimeType.startsWith('application/vnd.google-apps.') &&
    contentType.toLowerCase().includes('pdf') &&
    !f.name.toLowerCase().endsWith('.pdf')
  ) {
    return `${f.name}.pdf`;
  }
  return f.name;
}

function inferMediaMime(name: string, declared: string): string {
  const clean = (declared || '').split(';')[0].trim().toLowerCase();
  if (clean && clean !== 'application/octet-stream') return clean;
  const lower = name.toLowerCase();
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg';
  if (lower.endsWith('.heic')) return 'image/heic';
  if (lower.endsWith('.heif')) return 'image/heif';
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.webp')) return 'image/webp';
  if (lower.endsWith('.gif')) return 'image/gif';
  if (lower.endsWith('.mov')) return 'video/quicktime';
  if (lower.endsWith('.mp4') || lower.endsWith('.m4v')) return 'video/mp4';
  return clean || 'application/octet-stream';
}

export async function shareNativeFiles(
  accountId: number,
  records: FileRecord[],
  onProgress?: (msg: string) => void
): Promise<NativeShareOutcome> {
  const targets = records.filter((f) => !f.isFolder);
  if (targets.length === 0) {
    return { ok: false, message: 'Select at least one file (folders cannot be shared directly — compress to .zip first).' };
  }

  const totalBytes = targets.reduce((sum, f) => sum + (f.size || 0), 0);
  if (totalBytes > MAX_NATIVE_SHARE_BYTES) {
    return { ok: false, message: 'Selected files exceed 100 MB limit for direct AirDrop/App sharing.' };
  }

  onProgress?.(targets.length === 1 ? `Preparing "${targets[0].name}"...` : `Preparing ${targets.length} files...`);

  const files: File[] = [];
  for (const rec of targets) {
    const res = await fetch(api.streamUrl(accountId, rec.id), { credentials: 'include' });
    if (!res.ok) {
      return { ok: false, message: `Failed to fetch "${rec.name}" (${res.status})` };
    }
    const blob = await res.blob();
    const rawCt = blob.type || rec.mimeType || 'application/octet-stream';
    const name = resolveShareFileName(rec, rawCt);
    const ct = inferMediaMime(name, rawCt);
    files.push(new File([blob], name, { type: ct }));
  }

  const nav = navigator as Navigator & {
    canShare?: (data?: ShareData) => boolean;
  };

  if (typeof nav.share === 'function' && typeof nav.canShare === 'function' && nav.canShare({ files })) {
    try {
      await nav.share({
        files,
        title: files.length === 1 ? files[0].name : `${files.length} files from LVN Drive`,
      });
      return { ok: true, message: files.length === 1 ? `Shared "${files[0].name}"` : `Shared ${files.length} files` };
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') {
        return { ok: true, cancelled: true, message: '' };
      }
      return { ok: false, message: err instanceof Error ? err.message : 'Share cancelled or failed' };
    }
  }

  // Fallback for browsers without Level-2 file share (e.g. Desktop Chrome): download actual file locally
  for (const file of files) {
    const url = URL.createObjectURL(file);
    const a = document.createElement('a');
    a.href = url;
    a.download = file.name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 5000);
  }
  return {
    ok: true,
    fallbackDownloaded: true,
    message: 'Downloaded file (use Safari or iPhone PWA for 1-tap AirDrop & WhatsApp file sheet)',
  };
}
