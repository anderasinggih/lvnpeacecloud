import { useEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, Copy, Download, X } from 'lucide-react';
import { api } from '../../lib/api';
import { formatBytes, formatDate, getExt } from '../../lib/format';
import type { FileRecord } from '../../lib/types';
import { FileIcon } from '../../ui/FileIcon';

interface MediaPreviewModalProps {
  accountId: number;
  file: FileRecord | null;
  onClose: () => void;
  onStep: (dir: -1 | 1) => void;
  onToast: (msg: string) => void;
}

export function MediaPreviewModal({ accountId, file, onClose, onStep, onToast }: MediaPreviewModalProps) {
  const [textContent, setTextContent] = useState<string | null>(null);
  const [loadingText, setLoadingText] = useState(false);
  const swipeX = useRef(0);

  useEffect(() => {
    if (!file) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
      else if (e.key === 'ArrowRight') onStep(1);
      else if (e.key === 'ArrowLeft') onStep(-1);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [file, onClose, onStep]);

  useEffect(() => {
    setTextContent(null);
    if (!file || file.fileType !== 'code' || file.size > 2 * 1024 * 1024) return;
    let active = true;
    setLoadingText(true);
    fetch(api.streamUrl(accountId, file.id), { credentials: 'include' })
      .then((r) => r.text())
      .then((txt) => {
        if (active) setTextContent(txt);
      })
      .catch(() => {
        if (active) setTextContent('Failed to load file preview.');
      })
      .finally(() => {
        if (active) setLoadingText(false);
      });
    return () => {
      active = false;
    };
  }, [accountId, file]);

  if (!file) return null;

  const streamUrl = api.streamUrl(accountId, file.id);
  const dlUrl = api.downloadUrl(accountId, file.id);

  return (
    <div className="fixed inset-0 z-50 bg-black/92 flex flex-col">
      {/* Top Bar (Notch Safe) */}
      <div className="flex items-center justify-between px-3 sm:px-4 pb-3 pt-safe-lightbox text-white bg-black/40 border-b border-white/10">
        <div className="min-w-0 flex items-center gap-2.5">
          <span className="text-sm font-medium truncate">{file.name}</span>
          <span className="mono text-xs text-white/55 hidden sm:inline">
            {formatBytes(file.size)} · {formatDate(file.modifiedTime)}
          </span>
        </div>
        <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
          <button
            type="button"
            title="Previous"
            onClick={() => onStep(-1)}
            className="h-8 w-8 rounded-full bg-white/10 hover:bg-white/20 flex items-center justify-center cursor-pointer"
          >
            <ChevronLeft size={16} />
          </button>
          <button
            type="button"
            title="Next"
            onClick={() => onStep(1)}
            className="h-8 w-8 rounded-full bg-white/10 hover:bg-white/20 flex items-center justify-center cursor-pointer"
          >
            <ChevronRight size={16} />
          </button>
          <a
            href={dlUrl}
            className="h-8 px-3 rounded-full text-xs font-medium bg-white text-black inline-flex items-center gap-1.5 hover:opacity-90"
          >
            <Download size={13} />
            <span className="hidden sm:inline">Download</span>
          </a>
          <button
            type="button"
            aria-label="Close"
            onClick={onClose}
            className="h-8 w-8 rounded-full bg-white/10 hover:bg-white/20 flex items-center justify-center cursor-pointer"
          >
            <X size={16} />
          </button>
        </div>
      </div>

      {/* Swipeable Stage */}
      <div
        className="flex-1 flex items-center justify-center p-3 sm:p-8 overflow-auto"
        onTouchStart={(e) => {
          swipeX.current = e.changedTouches[0].screenX;
        }}
        onTouchEnd={(e) => {
          const diff = e.changedTouches[0].screenX - swipeX.current;
          if (Math.abs(diff) > 50) onStep(diff < 0 ? 1 : -1);
        }}
      >
        {file.fileType === 'image' ? (
          <img
            src={streamUrl}
            alt={file.name}
            className="max-h-[82dvh] max-w-full rounded-lg shadow-2xl object-contain select-none"
          />
        ) : file.fileType === 'video' ? (
          <video
            key={file.id}
            src={streamUrl}
            controls
            autoPlay
            playsInline
            className="max-h-[82dvh] max-w-full rounded-xl shadow-2xl bg-black"
          />
        ) : file.fileType === 'pdf' ? (
          <iframe
            title={file.name}
            src={streamUrl}
            className="w-full max-w-4xl h-[82dvh] rounded-xl bg-white shadow-2xl border-0"
          />
        ) : file.fileType === 'code' ? (
          <div className="max-w-3xl w-full rounded-xl overflow-hidden bg-zinc-950 border border-white/15 shadow-2xl">
            <div className="flex items-center justify-between px-4 py-2.5 border-b border-white/10 text-xs text-zinc-400 mono">
              <span>{file.name}</span>
              {textContent !== null && (
                <button
                  type="button"
                  onClick={() => {
                    navigator.clipboard?.writeText(textContent).catch(() => {});
                    onToast('Copied to clipboard');
                  }}
                  className="px-2.5 py-1 rounded bg-white/10 text-white hover:bg-white/20 inline-flex items-center gap-1 cursor-pointer"
                >
                  <Copy size={12} />
                  <span>Copy</span>
                </button>
              )}
            </div>
            <pre className="p-4 sm:p-5 text-xs sm:text-sm mono text-zinc-100 overflow-x-auto max-h-[72dvh] leading-relaxed m-0">
              {loadingText ? 'Loading preview...' : textContent || 'File too large for inline text preview.'}
            </pre>
          </div>
        ) : (
          <div className="bg-zinc-900 border border-white/10 rounded-xl p-8 text-center text-white space-y-3 max-w-sm w-full">
            <div className="flex justify-center">
              <FileIcon fileType={file.fileType} size={42} />
            </div>
            <div className="font-medium break-words">{file.name}</div>
            <div className="text-xs text-zinc-400 mono">
              {getExt(file.name)} · {formatBytes(file.size)}
            </div>
            <a
              href={dlUrl}
              className="inline-block px-4 py-2 rounded-lg bg-blue-600 text-white text-xs font-medium hover:brightness-95"
            >
              Download File
            </a>
          </div>
        )}
      </div>
    </div>
  );
}
