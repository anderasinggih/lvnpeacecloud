import { api } from './api';
import type { QueuedUploadItem } from './folderUpload';
import type { FileRecord } from './types';

export interface ClipboardBuffer {
  mode: 'copy' | 'cut';
  files: FileRecord[];
  createdAt: number;
  osBlobSize?: number;
}

function blobToPng(blob: Blob): Promise<Blob> {
  if (blob.type === 'image/png') return Promise.resolve(blob);
  return new Promise((resolve, reject) => {
    const img = new Image();
    const url = URL.createObjectURL(blob);
    img.onload = () => {
      try {
        const canvas = document.createElement('canvas');
        canvas.width = img.naturalWidth;
        canvas.height = img.naturalHeight;
        const ctx = canvas.getContext('2d');
        if (!ctx) throw new Error('canvas unsupported');
        ctx.drawImage(img, 0, 0);
        canvas.toBlob((out) => {
          URL.revokeObjectURL(url);
          if (out) resolve(out);
          else reject(new Error('PNG conversion failed'));
        }, 'image/png');
      } catch (err) {
        URL.revokeObjectURL(url);
        reject(err);
      }
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('image decode failed'));
    };
    img.src = url;
  });
}

/**
 * Writes an image (as PNG ClipboardItem) or text file to the macOS/iOS system clipboard
 * so the user can immediately Cmd+V into WhatsApp, Notes, Figma, Mail, or Telegram.
 */
export async function copyFileToOSClipboard(
  accountId: number,
  file: FileRecord
): Promise<{ kind: 'image' | 'text' | 'internal'; osBlobSize?: number }> {
  if (file.isFolder || !navigator.clipboard) return { kind: 'internal' };

  try {
    if (file.fileType === 'image' && typeof ClipboardItem !== 'undefined' && navigator.clipboard.write) {
      const res = await fetch(api.streamUrl(accountId, file.id), { credentials: 'include' });
      if (!res.ok) return { kind: 'internal' };
      const pngBlob = await blobToPng(await res.blob());
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': pngBlob })]);
      return { kind: 'image', osBlobSize: pngBlob.size };
    }

    if (file.fileType === 'code' && file.size <= 2 * 1024 * 1024 && navigator.clipboard.writeText) {
      const res = await fetch(api.streamUrl(accountId, file.id), { credentials: 'include' });
      if (!res.ok) return { kind: 'internal' };
      const txt = await res.text();
      await navigator.clipboard.writeText(txt);
      return { kind: 'text' };
    }
  } catch {
    // Browser clipboard write permission denied or unsupported format — internal clipboard still works
  }

  return { kind: 'internal' };
}

/**
 * Extracts files or screenshots pasted from macOS Finder / Screenshot (Cmd+V).
 */
export function extractPastedFiles(e: ClipboardEvent): QueuedUploadItem[] {
  const dt = e.clipboardData;
  if (!dt) return [];

  const collected: File[] = [];
  if (dt.files && dt.files.length > 0) {
    collected.push(...Array.from(dt.files));
  } else if (dt.items) {
    for (const item of Array.from(dt.items)) {
      if (item.kind === 'file') {
        const f = item.getAsFile();
        if (f) collected.push(f);
      }
    }
  }

  if (collected.length === 0) return [];

  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  return collected.map((raw, idx) => {
    const needsName = !raw.name || raw.name === 'image.png' || raw.name === 'blob';
    if (!needsName) {
      return { file: raw, relativeDir: '' };
    }
    const ext = raw.type.split('/')[1]?.replace('jpeg', 'jpg') || 'png';
    const suffix = collected.length > 1 ? `-${idx + 1}` : '';
    const renamed = new File([raw], `Pasted-${stamp}${suffix}.${ext}`, {
      type: raw.type || 'image/png',
      lastModified: Date.now(),
    });
    return { file: renamed, relativeDir: '' };
  });
}
