import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Camera,
  ChevronLeft,
  ChevronRight,
  FileText,
  ImagePlus,
  Loader2,
  RotateCw,
  ScanText,
  Trash2,
  X,
} from 'lucide-react';
import { api } from '../../lib/api';
import { formatBytes } from '../../lib/format';
import { hapticMedium, hapticTap } from '../../lib/haptics';
import {
  buildPdfFromJpegs,
  renderEnhancedScanPage,
  type ScanFilter,
} from '../../lib/pdfBuilder';
import { playDrop } from '../../lib/sounds';
import { Modal } from '../../ui/Modal';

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
  const [pages, setPages] = useState<ScanPage[]>([]);
  const [activeIdx, setActiveIdx] = useState(0);
  const [fileName, setFileName] = useState(defaultScanName);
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

  const runOcrOnPages = useCallback(async (targetPages: ScanPage[]): Promise<string> => {
    if (targetPages.length === 0) return '';
    setOcrRunning(true);
    setOcrProgress(0);
    setOcrStatus('Loading OCR engine...');

    let worker: Awaited<ReturnType<(typeof import('tesseract.js'))['createWorker']>> | null = null;
    try {
      const { createWorker } = await import('tesseract.js');
      let currentPage = 0;
      const logger = (m: { status?: string; progress?: number }) => {
        if (m.status === 'recognizing text' && typeof m.progress === 'number') {
          const overall = ((currentPage + m.progress) / targetPages.length) * 100;
          setOcrProgress(Math.round(overall));
          setOcrStatus(`Reading page ${currentPage + 1}/${targetPages.length} (${Math.round(m.progress * 100)}%)`);
        } else if (m.status) {
          setOcrStatus(m.status === 'loading language traineddata' ? 'Downloading language data...' : 'Preparing OCR...');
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
        const input = p.previewUrl || p.sourceUrl;
        const result = await worker.recognize(input);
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
      setOcrStatus(combined ? `${combined.length} characters extracted` : 'No readable text detected');
      return combined;
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'OCR failed';
      setOcrStatus(msg);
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
  }, [onToast]);

  const handleSavePdf = useCallback(async () => {
    const readyPages = pagesRef.current;
    if (readyPages.length === 0 || readyPages.some((p) => p.rendering || !p.jpegBytes)) return;

    hapticMedium();
    setSaving(true);
    try {
      let finalOcr = ocrText.trim();
      if (autoOcr && ocrDoneSignature !== pagesSignature && !finalOcr) {
        setSaveStage('Extracting text...');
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

      setSaveStage('Uploading 0%...');
      const uploaded = await api.uploadFileResumable({
        accountId,
        parentId: targetFolderId || 'root',
        file: pdfFile,
        fileName: finalName,
        mimeType: 'application/pdf',
        onProgress: (pct) => {
          setSaveStage(`Uploading ${pct}%...`);
        },
      });

      let indexedOcr = false;
      if (uploaded?.id && finalOcr) {
        setSaveStage('Indexing text...');
        try {
          await api.saveFileOCR(accountId, uploaded.id, finalOcr);
          indexedOcr = true;
        } catch {
          onToast('PDF saved, but OCR index could not be stored');
        }
      }

      playDrop();
      onSaved(finalName, indexedOcr);
      onClose();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to save scanned PDF');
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

  const busy = saving || ocrRunning || pages.some((p) => p.rendering);

  return (
    <Modal open={open} onClose={() => { if (!saving) onClose(); }} maxWidth="sm:max-w-xl">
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

      <div className="p-4 sm:p-5 space-y-4">
        <div className="flex items-center justify-between gap-2">
          <div className="min-w-0">
            <h3 className="text-[15px] font-semibold">Scan Document</h3>
            <p className="text-[11px] truncate" style={{ color: 'var(--ink-3)' }}>
              Saves PDF to {targetFolderName || 'My Drive'}
            </p>
          </div>
          <button
            type="button"
            disabled={saving}
            onClick={onClose}
            aria-label="Close"
            style={{ background: 'var(--surface)', color: 'var(--ink-2)' }}
            className="w-7 h-7 rounded-full flex items-center justify-center cursor-pointer disabled:opacity-40"
          >
            <X size={14} />
          </button>
        </div>

        {pages.length === 0 ? (
          <div className="py-5 space-y-4">
            <div className="grid grid-cols-2 gap-2.5">
              <button
                type="button"
                onClick={() => {
                  hapticTap();
                  cameraInputRef.current?.click();
                }}
                style={{ background: 'var(--surface)' }}
                className="rounded-2xl b-all py-7 px-3 flex flex-col items-center justify-center gap-2.5 hover:bg-[var(--hover)] active:scale-[0.98] transition cursor-pointer"
              >
                <span
                  className="w-11 h-11 rounded-2xl flex items-center justify-center"
                  style={{ background: 'var(--primary-soft)', color: 'var(--primary)' }}
                >
                  <Camera size={21} />
                </span>
                <div className="text-center">
                  <div className="text-[13px] font-semibold">Take Photo</div>
                  <div className="text-[11px] mt-0.5" style={{ color: 'var(--ink-3)' }}>
                    Rear camera
                  </div>
                </div>
              </button>

              <button
                type="button"
                onClick={() => {
                  hapticTap();
                  galleryInputRef.current?.click();
                }}
                style={{ background: 'var(--surface)' }}
                className="rounded-2xl b-all py-7 px-3 flex flex-col items-center justify-center gap-2.5 hover:bg-[var(--hover)] active:scale-[0.98] transition cursor-pointer"
              >
                <span
                  className="w-11 h-11 rounded-2xl flex items-center justify-center"
                  style={{ background: 'var(--primary-soft)', color: 'var(--primary)' }}
                >
                  <ImagePlus size={21} />
                </span>
                <div className="text-center">
                  <div className="text-[13px] font-semibold">From Photos</div>
                  <div className="text-[11px] mt-0.5" style={{ color: 'var(--ink-3)' }}>
                    Multi-page supported
                  </div>
                </div>
              </button>
            </div>

            <p className="text-center text-xs leading-relaxed px-2" style={{ color: 'var(--ink-3)' }}>
              Enhances receipts, IDs, and documents into a clean PDF with searchable on-device OCR text.
            </p>
          </div>
        ) : (
          <div className="space-y-3.5">
            <div
              style={{ background: 'var(--bg)' }}
              className="relative rounded-2xl b-all overflow-hidden flex items-center justify-center min-h-[220px] max-h-[38dvh]"
            >
              {activePage && (
                <img
                  src={activePage.previewUrl}
                  alt={`Page ${activeIdx + 1}`}
                  className="max-h-[38dvh] w-auto object-contain select-none"
                />
              )}
              {activePage?.rendering && (
                <div className="absolute inset-0 bg-black/45 flex items-center justify-center gap-2 text-xs text-white font-medium">
                  <Loader2 size={15} className="animate-spin" />
                  <span>Enhancing...</span>
                </div>
              )}
              <div className="absolute top-2.5 left-2.5 px-2 py-0.5 rounded-full bg-black/65 text-white text-[11px] mono">
                Page {activeIdx + 1} / {pages.length}
              </div>
              <div className="absolute top-2.5 right-2.5 flex items-center gap-1.5">
                {pages.length > 1 && (
                  <>
                    <button
                      type="button"
                      disabled={activeIdx === 0 || busy}
                      onClick={() => moveActivePage(-1)}
                      title="Move page left"
                      className="w-7 h-7 rounded-full bg-black/65 text-white flex items-center justify-center disabled:opacity-35 cursor-pointer"
                    >
                      <ChevronLeft size={14} />
                    </button>
                    <button
                      type="button"
                      disabled={activeIdx >= pages.length - 1 || busy}
                      onClick={() => moveActivePage(1)}
                      title="Move page right"
                      className="w-7 h-7 rounded-full bg-black/65 text-white flex items-center justify-center disabled:opacity-35 cursor-pointer"
                    >
                      <ChevronRight size={14} />
                    </button>
                  </>
                )}
                <button
                  type="button"
                  disabled={busy}
                  onClick={() =>
                    activePage && updateActivePage({ rotation: (activePage.rotation + 90) % 360 })
                  }
                  title="Rotate 90°"
                  className="w-7 h-7 rounded-full bg-black/65 text-white flex items-center justify-center disabled:opacity-40 cursor-pointer"
                >
                  <RotateCw size={13} />
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={removeActivePage}
                  title="Remove page"
                  className="w-7 h-7 rounded-full bg-black/65 text-red-400 flex items-center justify-center disabled:opacity-40 cursor-pointer"
                >
                  <Trash2 size={13} />
                </button>
              </div>
            </div>

            <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
              {FILTERS.map((f) => {
                const selected = activePage?.filter === f.key;
                return (
                  <button
                    key={f.key}
                    type="button"
                    disabled={busy}
                    onClick={() => updateActivePage({ filter: f.key })}
                    style={{
                      background: selected ? 'var(--primary)' : 'var(--surface)',
                      color: selected ? 'var(--primary-ink)' : 'var(--ink-2)',
                    }}
                    className="h-7 px-3 rounded-full text-xs font-medium shrink-0 cursor-pointer transition-colors disabled:opacity-50"
                  >
                    {f.label}
                  </button>
                );
              })}
            </div>

            <div className="flex items-center gap-2 overflow-x-auto no-scrollbar py-0.5">
              {pages.map((p, idx) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => {
                    hapticTap();
                    setActiveIdx(idx);
                  }}
                  style={{
                    borderColor: idx === activeIdx ? 'var(--primary)' : 'var(--border)',
                  }}
                  className="relative w-12 h-14 rounded-xl overflow-hidden border-2 shrink-0 bg-zinc-900 cursor-pointer"
                >
                  <img src={p.previewUrl} alt="" className="w-full h-full object-cover" />
                  <span className="absolute bottom-0.5 right-0.5 px-1 rounded bg-black/70 text-[9px] text-white mono">
                    {idx + 1}
                  </span>
                </button>
              ))}
              <button
                type="button"
                disabled={busy}
                onClick={() => cameraInputRef.current?.click()}
                title="Add page from camera"
                style={{ background: 'var(--surface)', color: 'var(--ink-2)' }}
                className="w-12 h-14 rounded-xl b-all shrink-0 flex flex-col items-center justify-center gap-0.5 text-[10px] hover:bg-[var(--hover)] cursor-pointer disabled:opacity-40"
              >
                <Camera size={14} />
                <span>Cam</span>
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => galleryInputRef.current?.click()}
                title="Add page from photos"
                style={{ background: 'var(--surface)', color: 'var(--ink-2)' }}
                className="w-12 h-14 rounded-xl b-all shrink-0 flex flex-col items-center justify-center gap-0.5 text-[10px] hover:bg-[var(--hover)] cursor-pointer disabled:opacity-40"
              >
                <ImagePlus size={14} />
                <span>Add</span>
              </button>
            </div>

            <div className="space-y-1.5">
              <label className="text-[11px] font-medium block" style={{ color: 'var(--ink-3)' }}>
                PDF Name
              </label>
              <div
                style={{ background: 'var(--surface)' }}
                className="flex items-center gap-2 rounded-xl b-all px-3 h-9"
              >
                <FileText size={14} style={{ color: 'var(--ink-3)' }} className="shrink-0" />
                <input
                  type="text"
                  value={fileName}
                  disabled={saving}
                  onChange={(e) => setFileName(e.target.value)}
                  className="w-full bg-transparent border-0 text-xs focus:outline-none"
                  style={{ color: 'var(--ink)' }}
                />
              </div>
            </div>

            <div style={{ background: 'var(--surface)' }} className="rounded-xl b-all p-3 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <ScanText size={14} style={{ color: 'var(--primary)' }} className="shrink-0" />
                  <span className="text-xs font-medium truncate">Searchable Text (OCR)</span>
                </div>
                <div className="flex items-center gap-2 shrink-0">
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
                    style={{ background: 'var(--card)', color: 'var(--ink)' }}
                    className="h-6.5 px-2.5 rounded-full b-all text-[11px] font-medium hover:bg-[var(--hover)] disabled:opacity-40 cursor-pointer"
                  >
                    {ocrRunning ? 'Reading...' : ocrText ? 'Re-scan' : 'Preview Text'}
                  </button>
                </div>
              </div>

              {ocrRunning && (
                <div className="space-y-1">
                  <div className="text-[11px]" style={{ color: 'var(--ink-2)' }}>
                    {ocrStatus}
                  </div>
                  <div className="w-full h-1.5 rounded-full overflow-hidden" style={{ background: 'var(--border)' }}>
                    <div
                      className="h-full rounded-full transition-all"
                      style={{ width: `${Math.max(8, ocrProgress)}%`, background: 'var(--primary)' }}
                    />
                  </div>
                </div>
              )}

              {!ocrRunning && ocrStatus && !ocrText && (
                <div className="text-[11px]" style={{ color: 'var(--ink-3)' }}>
                  {ocrStatus}
                </div>
              )}

              {ocrText && (
                <textarea
                  value={ocrText}
                  disabled={saving}
                  onChange={(e) => setOcrText(e.target.value)}
                  rows={3}
                  style={{ background: 'var(--card)', color: 'var(--ink)' }}
                  className="w-full rounded-lg b-all p-2 text-[11px] leading-relaxed resize-y focus:outline-none"
                  placeholder="Extracted text..."
                />
              )}
            </div>

            <div className="flex items-center justify-between gap-2 pt-1">
              <span className="text-xs mono" style={{ color: 'var(--ink-3)' }}>
                {pages.length} {pages.length === 1 ? 'page' : 'pages'}
                {estimatedBytes > 0 ? ` · ~${formatBytes(estimatedBytes)}` : ''}
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={saving}
                  onClick={onClose}
                  style={{ background: 'var(--surface)', color: 'var(--ink)' }}
                  className="h-9 px-3.5 rounded-xl text-xs font-medium cursor-pointer disabled:opacity-40"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleSavePdf()}
                  style={{ background: 'var(--primary)', color: 'var(--primary-ink)' }}
                  className="h-9 px-4 rounded-xl text-xs font-semibold inline-flex items-center gap-1.5 hover:brightness-95 disabled:opacity-50 cursor-pointer"
                >
                  {saving && <Loader2 size={13} className="animate-spin" />}
                  <span>{saving ? saveStage || 'Saving...' : 'Save PDF'}</span>
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </Modal>
  );
}
