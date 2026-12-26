import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Camera,
  ChevronLeft,
  ChevronRight,
  ImagePlus,
  Loader2,
  RotateCw,
  ScanText,
  Trash2,
  X,
} from 'lucide-react';
import { useBodyScrollLock } from '../../hooks/useBodyScrollLock';
import { api } from '../../lib/api';
import { formatBytes } from '../../lib/format';
import { hapticMedium, hapticTap } from '../../lib/haptics';
import {
  buildPdfFromJpegs,
  renderEnhancedScanPage,
  type ScanFilter,
} from '../../lib/pdfBuilder';
import { playDrop } from '../../lib/sounds';

interface DocumentScannerModalProps {
  open: boolean;
  accountId: number;
  targetFolderId: string;
  targetFolderName: string;
  onClose: () => void;
  onSaved: (fileName: string, hasOcr: boolean) => void;
  onToast: (msg: string) => void;
}

interface ScanPage {
  id: string;
  sourceUrl: string;
  previewUrl: string;
  jpegBytes: Uint8Array | null;
  width: number;
  height: number;
  filter: ScanFilter;
  rotation: number;
  rendering: boolean;
}

const FILTERS: Array<{ key: ScanFilter; label: string }> = [
  { key: 'doc', label: 'Document' },
  { key: 'bw', label: 'B&W' },
  { key: 'color', label: 'Color' },
  { key: 'original', label: 'Original' },
];

function defaultScanName(): string {
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  return `Scan_${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}_${pad(now.getHours())}${pad(now.getMinutes())}.pdf`;
}

function normalizePdfName(raw: string): string {
  const trimmed = raw.trim().replace(/[/\\:*?"<>|]/g, '_');
  if (!trimmed) return defaultScanName();
  return trimmed.toLowerCase().endsWith('.pdf') ? trimmed : `${trimmed}.pdf`;
}

export function DocumentScannerModal({
  open,
  accountId,
  targetFolderId,
  targetFolderName,
  onClose,
  onSaved,
  onToast,
}: DocumentScannerModalProps) {
  useBodyScrollLock(open);

  const [pages, setPages] = useState<ScanPage[]>([]);
  const [activeIdx, setActiveIdx] = useState(0);
  const [fileName, setFileName] = useState(defaultScanName);
  const [ocrDrawerOpen, setOcrDrawerOpen] = useState(false);
  const [autoOcr, setAutoOcr] = useState(true);
  const [ocrText, setOcrText] = useState('');
  const [ocrDoneSignature, setOcrDoneSignature] = useState('');
  const [ocrRunning, setOcrRunning] = useState(false);
  const [ocrStatus, setOcrStatus] = useState('');
  const [ocrProgress, setOcrProgress] = useState(0);
  const [saving, setSaving] = useState(false);
  const [saveStage, setSaveStage] = useState('');

  const cameraInputRef = useRef<HTMLInputElement>(null);
  const galleryInputRef = useRef<HTMLInputElement>(null);
  const swipeStartX = useRef<number | null>(null);
  const pagesRef = useRef<ScanPage[]>([]);
  pagesRef.current = pages;

  const revokePageUrls = useCallback((list: ScanPage[]) => {
    for (const p of list) {
      if (p.sourceUrl) URL.revokeObjectURL(p.sourceUrl);
      if (p.previewUrl && p.previewUrl !== p.sourceUrl) URL.revokeObjectURL(p.previewUrl);
    }
  }, []);

  useEffect(() => {
    if (!open) {
      revokePageUrls(pagesRef.current);
      setPages([]);
      setActiveIdx(0);
      setFileName(defaultScanName());
      setOcrDrawerOpen(false);
      setOcrText('');
      setOcrDoneSignature('');
      setOcrRunning(false);
      setOcrStatus('');
      setOcrProgress(0);
      setSaving(false);
      setSaveStage('');
    }
  }, [open, revokePageUrls]);

  useEffect(() => {
    return () => {
      revokePageUrls(pagesRef.current);
    };
  }, [revokePageUrls]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !saving) onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, saving, onClose]);

  const pagesSignature = useMemo(
    () => pages.map((p) => `${p.id}:${p.filter}:${p.rotation}`).join('|'),
    [pages]
  );

  const estimatedBytes = useMemo(
    () => pages.reduce((sum, p) => sum + (p.jpegBytes?.length || 0), 0),
    [pages]
  );

  const activePage = pages[activeIdx] || null;

  const processPageRender = useCallback(
    async (pageId: string, sourceUrl: string, filter: ScanFilter, rotation: number) => {
      try {
        const rendered = await renderEnhancedScanPage(sourceUrl, filter, rotation);
        setPages((prev) =>
          prev.map((p) => {
            if (p.id !== pageId) return p;
            if (p.previewUrl && p.previewUrl !== p.sourceUrl) {
              URL.revokeObjectURL(p.previewUrl);
            }
            return {
              ...p,
              previewUrl: rendered.previewUrl,
              jpegBytes: rendered.jpegBytes,
              width: rendered.width,
              height: rendered.height,
              rendering: false,
            };
          })
        );
      } catch {
        setPages((prev) => prev.map((p) => (p.id === pageId ? { ...p, rendering: false } : p)));
        onToast('Could not process image');
      }
    },
    [onToast]
  );

  const addImageFiles = useCallback(
    async (fileList: FileList | null) => {
      if (!fileList || fileList.length === 0) return;
      const incoming: ScanPage[] = [];
      for (const file of Array.from(fileList)) {
        if (!file.type.startsWith('image/')) continue;
        const sourceUrl = URL.createObjectURL(file);
        incoming.push({
          id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
          sourceUrl,
          previewUrl: sourceUrl,
          jpegBytes: null,
          width: 0,
          height: 0,
          filter: 'doc',
          rotation: 0,
          rendering: true,
        });
      }
      if (incoming.length === 0) return;

      hapticTap();
      const startIndex = pagesRef.current.length;
      setPages((prev) => [...prev, ...incoming]);
      setActiveIdx(startIndex);
      setOcrDoneSignature('');

      for (const item of incoming) {
        await processPageRender(item.id, item.sourceUrl, item.filter, item.rotation);
      }
    },
    [processPageRender]
  );

  const updateActivePage = useCallback(
    (patch: { filter?: ScanFilter; rotation?: number }) => {
      const target = pagesRef.current[activeIdx];
      if (!target || target.rendering || saving || ocrRunning) return;
      const nextFilter = patch.filter ?? target.filter;
      const nextRotation = patch.rotation ?? target.rotation;
      if (nextFilter === target.filter && nextRotation === target.rotation) return;

      hapticTap();
      setPages((prev) =>
        prev.map((p) =>
          p.id === target.id
            ? { ...p, filter: nextFilter, rotation: nextRotation, rendering: true }
            : p
        )
      );
      setOcrDoneSignature('');
      void processPageRender(target.id, target.sourceUrl, nextFilter, nextRotation);
    },
    [activeIdx, ocrRunning, processPageRender, saving]
  );

  const removeActivePage = useCallback(() => {
    const target = pagesRef.current[activeIdx];
    if (!target || saving || ocrRunning) return;
    hapticTap();
    if (target.sourceUrl) URL.revokeObjectURL(target.sourceUrl);
    if (target.previewUrl && target.previewUrl !== target.sourceUrl) {
      URL.revokeObjectURL(target.previewUrl);
    }
    setPages((prev) => prev.filter((p) => p.id !== target.id));
    setActiveIdx((idx) => Math.max(0, Math.min(idx, pagesRef.current.length - 2)));
    setOcrDoneSignature('');
  }, [activeIdx, ocrRunning, saving]);

  const moveActivePage = useCallback(
    (dir: -1 | 1) => {
      const next = activeIdx + dir;
      if (next < 0 || next >= pagesRef.current.length || saving || ocrRunning) return;
      hapticTap();
      setPages((prev) => {
        const copy = [...prev];
        const [item] = copy.splice(activeIdx, 1);
        copy.splice(next, 0, item);
        return copy;
      });
      setActiveIdx(next);
    },
    [activeIdx, ocrRunning, saving]
  );

  const runOcrOnPages = useCallback(
    async (targetPages: ScanPage[]): Promise<string> => {
      if (targetPages.length === 0) return '';
      setOcrRunning(true);
      setOcrProgress(0);
      setOcrStatus('Preparing OCR...');

      let worker: Awaited<ReturnType<(typeof import('tesseract.js'))['createWorker']>> | null =
        null;
      try {
        const { createWorker } = await import('tesseract.js');
        let currentPage = 0;
        const logger = (m: { status?: string; progress?: number }) => {
          if (m.status === 'recognizing text' && typeof m.progress === 'number') {
            const overall = ((currentPage + m.progress) / targetPages.length) * 100;
            setOcrProgress(Math.round(overall));
            setOcrStatus(
              `Reading page ${currentPage + 1}/${targetPages.length} · ${Math.round(m.progress * 100)}%`
            );
          } else if (m.status === 'loading language traineddata') {
            setOcrStatus('Loading language data...');
          }
        };

        try {
          worker = await createWorker(['ind', 'eng'], 1, { logger });
        } catch {
          worker = await createWorker('eng', 1, { logger });
        }

        const chunks: string[] = [];
        for (let i = 0; i < targetPages.length; i++) {
          currentPage = i;
          setOcrStatus(`Reading page ${i + 1}/${targetPages.length}...`);
          const p = targetPages[i];
          const result = await worker.recognize(p.previewUrl || p.sourceUrl);
          const cleaned = (result.data?.text || '')
            .replace(/[ \t]+\n/g, '\n')
            .replace(/\n{3,}/g, '\n\n')
            .trim();
          if (cleaned) chunks.push(cleaned);
        }

        const combined = chunks.join('\n\n').trim();
        setOcrText(combined);
        setOcrDoneSignature(targetPages.map((p) => `${p.id}:${p.filter}:${p.rotation}`).join('|'));
        setOcrProgress(100);
        setOcrStatus(combined ? `${combined.length} chars` : 'No text detected');
        return combined;
      } catch {
        setOcrStatus('OCR skipped');
        onToast('OCR skipped — PDF can still be saved');
        return '';
      } finally {
        if (worker) {
          try {
            await worker.terminate();
          } catch {}
        }
        setOcrRunning(false);
      }
    },
    [onToast]
  );

  const handleSavePdf = useCallback(async () => {
    const readyPages = pagesRef.current;
    if (readyPages.length === 0 || readyPages.some((p) => p.rendering || !p.jpegBytes)) return;

    hapticMedium();
    setSaving(true);
    try {
      let finalOcr = ocrText.trim();
      if (autoOcr && ocrDoneSignature !== pagesSignature && !finalOcr) {
        setSaveStage('Reading text...');
        finalOcr = await runOcrOnPages(readyPages);
      }

      setSaveStage('Building PDF...');
      const pdfBlob = buildPdfFromJpegs(
        readyPages.map((p) => ({
          jpegBytes: p.jpegBytes!,
          width: p.width,
          height: p.height,
        }))
      );
      const finalName = normalizePdfName(fileName);
      const pdfFile = new File([pdfBlob], finalName, { type: 'application/pdf' });

      setSaveStage('Uploading 0%');
      const uploaded = await api.uploadFileResumable({
        accountId,
        parentId: targetFolderId || 'root',
        file: pdfFile,
        fileName: finalName,
        mimeType: 'application/pdf',
        onProgress: (pct) => {
          setSaveStage(`Uploading ${pct}%`);
        },
      });

      let indexedOcr = false;
      if (uploaded?.id && finalOcr) {
        setSaveStage('Indexing...');
        try {
          await api.saveFileOCR(accountId, uploaded.id, finalOcr);
          indexedOcr = true;
        } catch {
          onToast('PDF saved, but text index failed');
        }
      }

      playDrop();
      onSaved(finalName, indexedOcr);
      onClose();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to save PDF');
    } finally {
      setSaving(false);
      setSaveStage('');
    }
  }, [
    accountId,
    autoOcr,
    fileName,
    ocrDoneSignature,
    ocrText,
    onClose,
    onSaved,
    onToast,
    pagesSignature,
    runOcrOnPages,
    targetFolderId,
  ]);

  if (!open) return null;

  const busy = saving || ocrRunning || pages.some((p) => p.rendering);

  const hiddenInputs = (
    <>
      <input
        ref={cameraInputRef}
        type="file"
        accept="image/*"
        capture="environment"
        className="hidden"
        onChange={(e) => {
          void addImageFiles(e.target.files);
          e.target.value = '';
        }}
      />
      <input
        ref={galleryInputRef}
        type="file"
        accept="image/*"
        multiple
        className="hidden"
        onChange={(e) => {
          void addImageFiles(e.target.files);
          e.target.value = '';
        }}
      />
    </>
  );

  if (pages.length === 0) {
    return (
      <div
        className="fixed inset-0 z-50 bg-black/50 backdrop-blur-[2px] flex items-end sm:items-center justify-center sm:p-4 ios-backdrop-in"
        onClick={(e) => {
          if (e.target === e.currentTarget) onClose();
        }}
      >
        {hiddenInputs}
        <div
          style={{ background: 'var(--card)' }}
          className="w-full sm:max-w-[340px] rounded-t-[22px] sm:rounded-2xl b-t sm:b-all shadow-2xl overflow-hidden pb-safe-sheet sm:pb-2 ios-sheet-up sm:ios-pop-in"
        >
          <div className="sm:hidden flex justify-center pt-2 pb-1">
            <div className="w-9 h-1 rounded-full" style={{ background: 'var(--border)' }} />
          </div>

          <div className="px-4 pt-2 pb-3 flex items-center justify-between gap-2 b-b">
            <div className="min-w-0">
              <div className="text-[14px] font-semibold">Scan Document</div>
              <div className="text-[11px] truncate" style={{ color: 'var(--ink-3)' }}>
                {targetFolderName || 'My Drive'}
              </div>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close"
              style={{ background: 'var(--surface)', color: 'var(--ink-2)' }}
              className="w-7 h-7 rounded-full flex items-center justify-center cursor-pointer shrink-0"
            >
              <X size={14} />
            </button>
          </div>

          <div className="divide-y divide-[var(--border)]">
            <button
              type="button"
              onClick={() => {
                hapticTap();
                cameraInputRef.current?.click();
              }}
              className="w-full px-4 py-3.5 flex items-center justify-between gap-3 hover:bg-[var(--hover)] active:bg-[var(--hover)] transition-colors cursor-pointer text-left"
            >
              <span className="flex items-center gap-3 min-w-0">
                <Camera size={18} style={{ color: 'var(--primary)' }} className="shrink-0" />
                <span className="text-[13.5px] font-medium">Take Photo</span>
              </span>
              <ChevronRight size={15} style={{ color: 'var(--ink-3)' }} className="shrink-0" />
            </button>

            <button
              type="button"
              onClick={() => {
                hapticTap();
                galleryInputRef.current?.click();
              }}
              className="w-full px-4 py-3.5 flex items-center justify-between gap-3 hover:bg-[var(--hover)] active:bg-[var(--hover)] transition-colors cursor-pointer text-left"
            >
              <span className="flex items-center gap-3 min-w-0">
                <ImagePlus size={18} style={{ color: 'var(--primary)' }} className="shrink-0" />
                <span className="text-[13.5px] font-medium">Choose from Photos</span>
              </span>
              <ChevronRight size={15} style={{ color: 'var(--ink-3)' }} className="shrink-0" />
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div
      className="fixed inset-0 z-50 sm:bg-black/60 sm:backdrop-blur-[2px] flex items-center justify-center sm:p-5 ios-backdrop-in"
      onClick={(e) => {
        if (e.target === e.currentTarget && !saving) onClose();
      }}
    >
      {hiddenInputs}
      <div
        style={{ background: 'var(--bg)' }}
        className="w-full h-[100dvh] sm:w-full sm:max-w-[520px] sm:h-[min(86dvh,740px)] sm:rounded-2xl sm:b-all sm:shadow-2xl flex flex-col overflow-hidden"
      >
        <header
          style={{ background: 'var(--card)' }}
          className="shrink-0 pt-safe-lightbox sm:pt-3 pb-2.5 px-3.5 b-b flex items-center justify-between gap-2"
        >
          <button
            type="button"
            disabled={saving}
            onClick={onClose}
            style={{ color: 'var(--ink-2)' }}
            className="text-[13px] px-1 py-1 cursor-pointer disabled:opacity-40 shrink-0"
          >
            Cancel
          </button>

          <div className="flex-1 min-w-0 text-center">
            <input
              type="text"
              value={fileName}
              disabled={saving}
              onChange={(e) => setFileName(e.target.value)}
              aria-label="Document name"
              style={{ color: 'var(--ink)' }}
              className="w-full text-center text-[13.5px] font-semibold bg-transparent border-0 focus:outline-none truncate"
            />
            <div className="text-[10.5px] mono truncate" style={{ color: 'var(--ink-3)' }}>
              {saving
                ? saveStage || 'Saving...'
                : `${pages.length === 1 ? '1 page' : `Page ${activeIdx + 1} of ${pages.length}`}${estimatedBytes > 0 ? ` · ${formatBytes(estimatedBytes)}` : ''}`}
            </div>
          </div>

          <button
            type="button"
            disabled={busy}
            onClick={() => void handleSavePdf()}
            style={{ color: 'var(--primary)' }}
            className="text-[13.5px] font-semibold px-1 py-1 inline-flex items-center gap-1 cursor-pointer disabled:opacity-40 shrink-0"
          >
            {saving && <Loader2 size={13} className="animate-spin" />}
            <span>Save</span>
          </button>
        </header>

        <div
          className="flex-1 min-h-0 relative flex items-center justify-center overflow-hidden px-4 py-3 select-none"
          onTouchStart={(e) => {
            if (e.touches.length === 1) swipeStartX.current = e.touches[0].clientX;
          }}
          onTouchEnd={(e) => {
            if (swipeStartX.current === null || pages.length < 2) return;
            const dx = e.changedTouches[0].clientX - swipeStartX.current;
            swipeStartX.current = null;
            if (Math.abs(dx) < 42) return;
            if (dx < 0 && activeIdx < pages.length - 1) {
              hapticTap();
              setActiveIdx(activeIdx + 1);
            } else if (dx > 0 && activeIdx > 0) {
              hapticTap();
              setActiveIdx(activeIdx - 1);
            }
          }}
        >
          {activePage && (
            <img
              src={activePage.previewUrl}
              alt={`Page ${activeIdx + 1}`}
              className="max-w-full max-h-full object-contain rounded-md shadow-md"
            />
          )}
          {activePage?.rendering && (
            <div className="absolute inset-0 bg-black/30 flex items-center justify-center">
              <Loader2 size={20} className="animate-spin text-white" />
            </div>
          )}
        </div>

        {(ocrDrawerOpen || ocrRunning) && (
          <div style={{ background: 'var(--card)' }} className="shrink-0 b-t px-4 py-2.5 space-y-2">
            <div className="flex items-center justify-between gap-2 text-xs">
              <span className="font-medium" style={{ color: 'var(--ink)' }}>
                {ocrRunning ? ocrStatus : ocrText ? `Extracted Text (${ocrText.length})` : 'Searchable Text (OCR)'}
              </span>
              <div className="flex items-center gap-3 shrink-0">
                <label className="inline-flex items-center gap-1.5 text-[11px] cursor-pointer" style={{ color: 'var(--ink-2)' }}>
                  <input
                    type="checkbox"
                    checked={autoOcr}
                    disabled={saving}
                    onChange={(e) => setAutoOcr(e.target.checked)}
                    className="accent-[var(--primary)]"
                  />
                  <span>Auto</span>
                </label>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void runOcrOnPages(pages)}
                  style={{ color: 'var(--primary)' }}
                  className="text-[11.5px] font-medium cursor-pointer disabled:opacity-40"
                >
                  {ocrRunning ? `${ocrProgress}%` : ocrText ? 'Re-scan' : 'Scan Now'}
                </button>
              </div>
            </div>

            {ocrRunning && (
              <div className="w-full h-1 rounded-full overflow-hidden" style={{ background: 'var(--surface)' }}>
                <div
                  className="h-full rounded-full transition-all"
                  style={{ width: `${Math.max(8, ocrProgress)}%`, background: 'var(--primary)' }}
                />
              </div>
            )}

            {!ocrRunning && (ocrText || ocrStatus) && (
              <textarea
                value={ocrText}
                disabled={saving}
                onChange={(e) => setOcrText(e.target.value)}
                rows={3}
                style={{ background: 'var(--bg)', color: 'var(--ink)' }}
                className="w-full rounded-xl px-3 py-2 text-xs leading-relaxed resize-none focus:outline-none"
                placeholder={ocrStatus || 'No text detected'}
              />
            )}
          </div>
        )}

        <footer style={{ background: 'var(--card)' }} className="shrink-0 b-t pb-safe sm:pb-2.5">
          {pages.length > 1 && (
            <div className="px-3.5 pt-2.5 flex items-center gap-2 overflow-x-auto no-scrollbar">
              {pages.map((p, idx) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => {
                    hapticTap();
                    setActiveIdx(idx);
                  }}
                  style={{
                    borderColor: idx === activeIdx ? 'var(--primary)' : 'transparent',
                  }}
                  className="relative w-9 h-12 rounded-md overflow-hidden border-2 shrink-0 bg-zinc-900 cursor-pointer"
                >
                  <img src={p.previewUrl} alt="" className="w-full h-full object-cover" />
                  <span className="absolute bottom-0.5 right-0.5 px-1 rounded bg-black/70 text-[8.5px] text-white mono leading-tight">
                    {idx + 1}
                  </span>
                </button>
              ))}
              <div className="ml-auto flex items-center gap-1 shrink-0 pl-1">
                <button
                  type="button"
                  disabled={activeIdx === 0 || busy}
                  onClick={() => moveActivePage(-1)}
                  aria-label="Move page left"
                  style={{ color: 'var(--ink-2)' }}
                  className="p-1.5 rounded-full hover:bg-[var(--hover)] disabled:opacity-30 cursor-pointer"
                >
                  <ChevronLeft size={15} />
                </button>
                <button
                  type="button"
                  disabled={activeIdx >= pages.length - 1 || busy}
                  onClick={() => moveActivePage(1)}
                  aria-label="Move page right"
                  style={{ color: 'var(--ink-2)' }}
                  className="p-1.5 rounded-full hover:bg-[var(--hover)] disabled:opacity-30 cursor-pointer"
                >
                  <ChevronRight size={15} />
                </button>
              </div>
            </div>
          )}

          <div className="px-3.5 pt-2.5 pb-1.5">
            <div
              style={{ background: 'var(--surface)' }}
              className="grid grid-cols-4 p-0.5 rounded-[10px]"
            >
              {FILTERS.map((f) => {
                const selected = activePage?.filter === f.key;
                return (
                  <button
                    key={f.key}
                    type="button"
                    disabled={busy}
                    onClick={() => updateActivePage({ filter: f.key })}
                    style={
                      selected
                        ? { background: 'var(--card)', color: 'var(--ink)' }
                        : { color: 'var(--ink-2)' }
                    }
                    className={`h-7 rounded-[8px] text-[11.5px] font-medium cursor-pointer transition-all disabled:opacity-50 ${
                      selected ? 'shadow-xs' : ''
                    }`}
                  >
                    {f.label}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="grid grid-cols-5 px-1 pt-0.5">
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                hapticTap();
                cameraInputRef.current?.click();
              }}
              style={{ color: 'var(--ink-2)' }}
              className="py-1.5 flex flex-col items-center justify-center gap-0.5 text-[10px] font-medium active:opacity-60 disabled:opacity-35 cursor-pointer"
            >
              <Camera size={17} />
              <span>Camera</span>
            </button>

            <button
              type="button"
              disabled={busy}
              onClick={() => {
                hapticTap();
                galleryInputRef.current?.click();
              }}
              style={{ color: 'var(--ink-2)' }}
              className="py-1.5 flex flex-col items-center justify-center gap-0.5 text-[10px] font-medium active:opacity-60 disabled:opacity-35 cursor-pointer"
            >
              <ImagePlus size={17} />
              <span>Photos</span>
            </button>

            <button
              type="button"
              disabled={busy}
              onClick={() =>
                activePage && updateActivePage({ rotation: (activePage.rotation + 90) % 360 })
              }
              style={{ color: 'var(--ink-2)' }}
              className="py-1.5 flex flex-col items-center justify-center gap-0.5 text-[10px] font-medium active:opacity-60 disabled:opacity-35 cursor-pointer"
            >
              <RotateCw size={17} />
              <span>Rotate</span>
            </button>

            <button
              type="button"
              disabled={saving}
              onClick={() => {
                hapticTap();
                setOcrDrawerOpen((v) => !v);
              }}
              style={{ color: ocrDrawerOpen || ocrText ? 'var(--primary)' : 'var(--ink-2)' }}
              className="py-1.5 flex flex-col items-center justify-center gap-0.5 text-[10px] font-medium active:opacity-60 disabled:opacity-35 cursor-pointer"
            >
              <ScanText size={17} />
              <span>Text</span>
            </button>

            <button
              type="button"
              disabled={busy}
              onClick={removeActivePage}
              style={{ color: 'var(--error)' }}
              className="py-1.5 flex flex-col items-center justify-center gap-0.5 text-[10px] font-medium active:opacity-60 disabled:opacity-35 cursor-pointer"
            >
              <Trash2 size={17} />
              <span>Delete</span>
            </button>
          </div>
        </footer>
      </div>
    </div>
  );
}
