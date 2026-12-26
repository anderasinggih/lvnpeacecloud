import { useEffect, useRef, useState } from 'react';
import {
  Archive,
  ChevronLeft,
  ChevronRight,
  Copy,
  Download,
  ExternalLink,
  File as FileGlyph,
  Minus,
  Music,
  PackageOpen,
  PictureInPicture2,
  Plus,
  Share,
  X,
} from 'lucide-react';
import { api } from '../../lib/api';
import { formatBytes, formatDate, getExt, isExtractableArchive } from '../../lib/format';
import { hapticTap } from '../../lib/haptics';
import type { ArchiveInspectResult, DocumentPreview, FileRecord } from '../../lib/types';
import { FileIcon, MacFolderIcon } from '../../ui/FileIcon';
import { LivePhotoIcon } from '../../ui/LivePhotoIcon';

interface MediaPreviewModalProps {
  accountId: number;
  file: FileRecord | null;
  liveVideoFile?: FileRecord | null;
  prevFile?: FileRecord | null;
  nextFile?: FileRecord | null;
  onClose: () => void;
  onStep: (dir: -1 | 1) => void;
  onDownload?: (f: FileRecord) => void;
  onNativeShare?: (f: FileRecord) => void;
  onExtract?: (f: FileRecord) => void;
  onToast: (msg: string) => void;
}

const GOOGLE_PDF_MIMES = new Set([
  'application/vnd.google-apps.document',
  'application/vnd.google-apps.spreadsheet',
  'application/vnd.google-apps.presentation',
  'application/vnd.google-apps.drawing',
]);

function isAudioFile(f: FileRecord): boolean {
  if (f.fileType === 'audio' || f.mimeType.startsWith('audio/')) return true;
  return /\.(mp3|wav|m4a|ogg|flac|aac|opus)$/i.test(f.name);
}

function isOfficeDoc(f: FileRecord): boolean {
  return /\.(docx|xlsx|pptx|csv)$/i.test(f.name) ||
    f.mimeType === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' ||
    f.mimeType === 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' ||
    f.mimeType === 'application/vnd.openxmlformats-officedocument.presentationml.presentation' ||
    f.mimeType === 'text/csv';
}

const VIDEO_POS_KEY = 'lvn-video-pos-v1';
const PLAYBACK_SPEEDS = [1, 1.25, 1.5, 2] as const;

function readVideoPosition(fileId: string): number {
  try {
    const raw = localStorage.getItem(VIDEO_POS_KEY);
    if (!raw) return 0;
    const map = JSON.parse(raw) as Record<string, { t: number; ts: number }>;
    return typeof map[fileId]?.t === 'number' ? map[fileId].t : 0;
  } catch {
    return 0;
  }
}

function saveVideoPosition(fileId: string, seconds: number) {
  try {
    const raw = localStorage.getItem(VIDEO_POS_KEY);
    const map: Record<string, { t: number; ts: number }> = raw ? JSON.parse(raw) : {};
    if (seconds <= 0) {
      delete map[fileId];
    } else {
      map[fileId] = { t: Math.floor(seconds), ts: Date.now() };
      const keys = Object.keys(map);
      if (keys.length > 80) {
        keys
          .sort((a, b) => (map[a]?.ts || 0) - (map[b]?.ts || 0))
          .slice(0, keys.length - 80)
          .forEach((k) => delete map[k]);
      }
    }
    localStorage.setItem(VIDEO_POS_KEY, JSON.stringify(map));
  } catch {}
}

function formatClock(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${m}:${String(r).padStart(2, '0')}`;
}

export function MediaPreviewModal({
  accountId,
  file,
  liveVideoFile = null,
  prevFile = null,
  nextFile = null,
  onClose,
  onStep,
  onDownload,
  onNativeShare,
  onExtract,
  onToast,
}: MediaPreviewModalProps) {
  const [textContent, setTextContent] = useState<string | null>(null);
  const [docPreview, setDocPreview] = useState<DocumentPreview | null>(null);
  const [activeSheet, setActiveSheet] = useState(0);
  const [archiveInfo, setArchiveInfo] = useState<ArchiveInspectResult | null>(null);
  const [imgZoom, setImgZoom] = useState(1);
  const [imgPan, setImgPan] = useState({ x: 0, y: 0 });
  const [imgInteracting, setImgInteracting] = useState(false);
  const [imgStageLoaded, setImgStageLoaded] = useState(false);
  const [hdFailed, setHdFailed] = useState(false);
  const [fullOriginalReady, setFullOriginalReady] = useState(false);
  const [liveMounted, setLiveMounted] = useState(false);
  const [livePlaying, setLivePlaying] = useState(false);
  const [liveReady, setLiveReady] = useState(false);
  const [dismissY, setDismissY] = useState(0);
  const [dismissDragging, setDismissDragging] = useState(false);
  const [videoSpeed, setVideoSpeed] = useState<number>(1);
  const [seekBadge, setSeekBadge] = useState<string>('');
  const [loading, setLoading] = useState(false);
  const [loadErr, setLoadErr] = useState('');
  const swipeX = useRef(0);
  const touchOrigin = useRef<{ x: number; y: number } | null>(null);
  const touchAxis = useRef<'dismiss' | 'swipe' | null>(null);
  const lastTapRef = useRef<{ ts: number; x: number }>({ ts: 0, x: 0 });
  const pinchStartDist = useRef<number | null>(null);
  const pinchStartZoom = useRef(1);
  const dragOrigin = useRef<{ x: number; y: number; panX: number; panY: number } | null>(null);
  const liveVideoRef = useRef<HTMLVideoElement | null>(null);
  const mainVideoRef = useRef<HTMLVideoElement | null>(null);
  const lastSavedSecRef = useRef(0);
  const seekBadgeTimerRef = useRef<number | undefined>(undefined);
  const liveHoldTimer = useRef<number | undefined>(undefined);
  const liveHoldActive = useRef(false);

  const flashSeekBadge = (label: string) => {
    setSeekBadge(label);
    window.clearTimeout(seekBadgeTimerRef.current);
    seekBadgeTimerRef.current = window.setTimeout(() => setSeekBadge(''), 900);
  };

  const handleCycleSpeed = () => {
    const idx = PLAYBACK_SPEEDS.indexOf(videoSpeed as (typeof PLAYBACK_SPEEDS)[number]);
    const next = PLAYBACK_SPEEDS[(idx + 1) % PLAYBACK_SPEEDS.length];
    setVideoSpeed(next);
    if (mainVideoRef.current) {
      mainVideoRef.current.playbackRate = next;
    }
    hapticTap();
  };

  const handleTogglePiP = async () => {
    const v = mainVideoRef.current as (HTMLVideoElement & {
      webkitSupportsPresentationMode?: (mode: string) => boolean;
      webkitSetPresentationMode?: (mode: string) => void;
      webkitPresentationMode?: string;
    }) | null;
    if (!v) return;
    hapticTap();
    try {
      if (document.pictureInPictureElement) {
        await document.exitPictureInPicture();
      } else if (typeof v.requestPictureInPicture === 'function') {
        await v.requestPictureInPicture();
      } else if (v.webkitSupportsPresentationMode?.('picture-in-picture')) {
        v.webkitSetPresentationMode?.(
          v.webkitPresentationMode === 'picture-in-picture' ? 'inline' : 'picture-in-picture'
        );
      } else {
        onToast('Picture-in-Picture is not supported on this browser');
      }
    } catch {
      onToast('Unable to open Picture-in-Picture');
    }
  };

  const playLiveClip = (isHold: boolean) => {
    if (!liveVideoFile) return;
    hapticTap();
    liveHoldActive.current = isHold;
    setLiveMounted(true);
    setLivePlaying(true);
    const v = liveVideoRef.current;
    if (v) {
      v.currentTime = 0;
      v.muted = false;
      void v.play().catch(() => {
        v.muted = true;
        void v.play().catch(() => {});
      });
    }
  };

  const stopLiveClip = () => {
    window.clearTimeout(liveHoldTimer.current);
    liveHoldActive.current = false;
    setLivePlaying(false);
    const v = liveVideoRef.current;
    if (v) {
      v.pause();
      v.currentTime = 0;
    }
  };

  const setZoomClamped = (next: number) => {
    const clamped = Math.max(1, Math.min(4, +next.toFixed(2)));
    setImgZoom(clamped);
    if (clamped <= 1) setImgPan({ x: 0, y: 0 });
  };

  const toggleDoubleZoom = () => {
    if (imgZoom > 1.05) {
      setImgZoom(1);
      setImgPan({ x: 0, y: 0 });
    } else {
      setImgZoom(2.5);
    }
  };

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
    setDocPreview(null);
    setActiveSheet(0);
    setArchiveInfo(null);
    setImgZoom(1);
    setImgPan({ x: 0, y: 0 });
    setImgInteracting(false);
    setImgStageLoaded(false);
    setHdFailed(false);
    setFullOriginalReady(false);
    setLiveMounted(false);
    setLivePlaying(false);
    setLiveReady(false);
    setDismissY(0);
    setDismissDragging(false);
    setVideoSpeed(1);
    setSeekBadge('');
    lastSavedSecRef.current = 0;
    window.clearTimeout(liveHoldTimer.current);
    window.clearTimeout(seekBadgeTimerRef.current);
    liveHoldActive.current = false;
    setLoadErr('');
    setLoading(false);
    if (!file) return;

    let active = true;

    if (isOfficeDoc(file)) {
      setLoading(true);
      api
        .previewDocument(accountId, file.id)
        .then((res) => {
          if (active) setDocPreview(res);
        })
        .catch((err) => {
          if (active) setLoadErr(err instanceof Error ? err.message : 'Unable to preview document.');
        })
        .finally(() => {
          if (active) setLoading(false);
        });
      return () => {
        active = false;
      };
    }

    if (isExtractableArchive(file.name)) {
      setLoading(true);
      api
        .inspectArchive(accountId, file.id)
        .then((res) => {
          if (active) setArchiveInfo(res);
        })
        .catch((err) => {
          if (active) setLoadErr(err instanceof Error ? err.message : 'Unable to inspect archive.');
        })
        .finally(() => {
          if (active) setLoading(false);
        });
      return () => {
        active = false;
      };
    }

    if (file.fileType === 'code' && file.size <= 2 * 1024 * 1024) {
      setLoading(true);
      fetch(api.streamUrl(accountId, file.id), { credentials: 'include' })
        .then((r) => r.text())
        .then((txt) => {
          if (active) setTextContent(txt);
        })
        .catch(() => {
          if (active) setLoadErr('Failed to load file preview.');
        })
        .finally(() => {
          if (active) setLoading(false);
        });
      return () => {
        active = false;
      };
    }

    return () => {
      active = false;
    };
  }, [accountId, file]);

  useEffect(() => {
    if (!file || file.fileType !== 'image' || hdFailed || fullOriginalReady || imgZoom <= 1.15) return;
    let active = true;
    const pre = new Image();
    pre.decoding = 'async';
    pre.onload = () => {
      if (active) setFullOriginalReady(true);
    };
    pre.src = api.streamUrl(accountId, file.id);
    return () => {
      active = false;
    };
  }, [accountId, file, hdFailed, fullOriginalReady, imgZoom]);

  useEffect(() => {
    if (!file || !imgStageLoaded) return;
    const neighbors = [nextFile, prevFile];
    for (const n of neighbors) {
      if (n && n.fileType === 'image' && n.id !== file.id) {
        const pre = new Image();
        pre.decoding = 'async';
        pre.src = api.thumbnailUrl(accountId, n.id, 'hd');
      }
    }
  }, [accountId, file, imgStageLoaded, nextFile, prevFile]);

  if (!file) return null;

  const streamUrl = api.streamUrl(accountId, file.id);
  const smThumbUrl = api.thumbnailUrl(accountId, file.id, 'sm');
  const hdThumbUrl = api.thumbnailUrl(accountId, file.id, 'hd');
  const activeImageSrc = fullOriginalReady || hdFailed ? streamUrl : hdThumbUrl;
  const dlUrl = api.downloadUrl(accountId, file.id);
  const isAudio = isAudioFile(file);
  const isPdfOrGoogleDoc = file.fileType === 'pdf' || GOOGLE_PDF_MIMES.has(file.mimeType);
  const isOffice = isOfficeDoc(file);
  const isArchive = isExtractableArchive(file.name);

  const backdropAlpha = Math.max(0.18, 0.94 - dismissY / 420);
  const canSwipeDismiss =
    (file.fileType === 'image' && imgZoom <= 1) || file.fileType === 'video' || isAudio;

  return (
    <div
      style={{
        backgroundColor: `rgba(0, 0, 0, ${backdropAlpha.toFixed(2)})`,
        transition: dismissDragging ? 'none' : 'background-color 220ms ease',
      }}
      className="fixed inset-0 z-50 flex flex-col"
    >
      <div
        style={{
          opacity: dismissY > 12 ? Math.max(0, 1 - dismissY / 140) : 1,
          transition: dismissDragging ? 'none' : 'opacity 200ms ease',
        }}
        className="flex items-center justify-between px-3 sm:px-4 pb-3 pt-safe-lightbox text-white bg-black/40 border-b border-white/10"
      >
        <div className="min-w-0 flex items-center gap-2.5">
          <span className="text-sm font-medium truncate">{file.name}</span>
          <span className="mono text-xs text-white/55 hidden sm:inline shrink-0">
            {formatBytes(file.size)} · {formatDate(file.modifiedTime)}
          </span>
        </div>
        <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
          <button
            type="button"
            title="Previous"
            onClick={() => onStep(-1)}
            className="hidden sm:flex h-8 w-8 rounded-full bg-white/10 hover:bg-white/20 items-center justify-center cursor-pointer"
          >
            <ChevronLeft size={16} />
          </button>
          <button
            type="button"
            title="Next"
            onClick={() => onStep(1)}
            className="hidden sm:flex h-8 w-8 rounded-full bg-white/10 hover:bg-white/20 items-center justify-center cursor-pointer"
          >
            <ChevronRight size={16} />
          </button>
          {file.fileType === 'image' && (
            <div className="inline-flex items-center h-8 rounded-full bg-white/10 px-1 gap-0.5">
              <button
                type="button"
                title="Zoom out"
                disabled={imgZoom <= 1}
                onClick={() => setZoomClamped(imgZoom - 0.5)}
                className="h-6 w-6 rounded-full hover:bg-white/15 disabled:opacity-35 flex items-center justify-center cursor-pointer"
              >
                <Minus size={13} />
              </button>
              <button
                type="button"
                title="Reset zoom"
                onClick={() => setZoomClamped(1)}
                className="mono text-[11px] px-1 text-white/85 hover:text-white cursor-pointer"
              >
                {Math.round(imgZoom * 100)}%
              </button>
              <button
                type="button"
                title="Zoom in"
                disabled={imgZoom >= 4}
                onClick={() => setZoomClamped(imgZoom + 0.5)}
                className="h-6 w-6 rounded-full hover:bg-white/15 disabled:opacity-35 flex items-center justify-center cursor-pointer"
              >
                <Plus size={13} />
              </button>
            </div>
          )}
          {file.fileType === 'video' && (
            <>
              <button
                type="button"
                title="Playback speed"
                onClick={handleCycleSpeed}
                className="h-8 px-2.5 rounded-full bg-white/10 hover:bg-white/20 mono text-[11px] font-medium flex items-center justify-center cursor-pointer"
              >
                {videoSpeed}x
              </button>
              <button
                type="button"
                title="Picture-in-Picture"
                onClick={() => void handleTogglePiP()}
                className="h-8 w-8 rounded-full bg-white/10 hover:bg-white/20 flex items-center justify-center cursor-pointer"
              >
                <PictureInPicture2 size={14.5} />
              </button>
            </>
          )}
          {onNativeShare && (
            <button
              type="button"
              title="Send"
              onClick={() => onNativeShare(file)}
              className="h-8 px-3 rounded-full text-xs font-medium bg-[#0a84ff] text-white inline-flex items-center gap-1.5 hover:brightness-110 cursor-pointer"
            >
              <Share size={13} />
              <span className="hidden sm:inline">Send</span>
            </button>
          )}
          {file.webViewLink && (isOffice || GOOGLE_PDF_MIMES.has(file.mimeType)) && (
            <a
              href={file.webViewLink}
              target="_blank"
              rel="noreferrer"
              title="Open in Google Drive"
              className="h-8 px-3 rounded-full text-xs font-medium bg-white/10 text-white inline-flex items-center gap-1.5 hover:bg-white/20"
            >
              <ExternalLink size={13} />
              <span className="hidden md:inline">Google Drive</span>
            </a>
          )}
          {onDownload ? (
            <button
              type="button"
              onClick={() => onDownload(file)}
              className="h-8 px-3 rounded-full text-xs font-medium bg-white text-black inline-flex items-center gap-1.5 hover:opacity-90 cursor-pointer"
            >
              <Download size={13} />
              <span className="hidden sm:inline">Download</span>
            </button>
          ) : (
            <a
              href={dlUrl}
              className="h-8 px-3 rounded-full text-xs font-medium bg-white text-black inline-flex items-center gap-1.5 hover:opacity-90"
            >
              <Download size={13} />
              <span className="hidden sm:inline">Download</span>
            </a>
          )}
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

      <div
        className={`flex-1 flex items-center justify-center p-3 sm:p-6 pb-safe ${
          file.fileType === 'image' ? 'overflow-hidden touch-none' : 'overflow-auto'
        }`}
        onWheel={(e) => {
          if (file.fileType !== 'image') return;
          if (e.ctrlKey || imgZoom > 1 || Math.abs(e.deltaY) > 0) {
            e.preventDefault();
            const step = e.deltaY < 0 ? 0.25 : -0.25;
            setZoomClamped(imgZoom + step);
          }
        }}
        onMouseDown={(e) => {
          if (file.fileType !== 'image') return;
          if (imgZoom > 1) {
            e.preventDefault();
            setImgInteracting(true);
            dragOrigin.current = { x: e.clientX, y: e.clientY, panX: imgPan.x, panY: imgPan.y };
            return;
          }
          if (liveVideoFile && e.button === 0) {
            window.clearTimeout(liveHoldTimer.current);
            liveHoldTimer.current = window.setTimeout(() => {
              playLiveClip(true);
            }, 220);
          }
        }}
        onMouseMove={(e) => {
          if (!dragOrigin.current) return;
          setImgPan({
            x: dragOrigin.current.panX + (e.clientX - dragOrigin.current.x),
            y: dragOrigin.current.panY + (e.clientY - dragOrigin.current.y),
          });
        }}
        onMouseUp={() => {
          dragOrigin.current = null;
          setImgInteracting(false);
          window.clearTimeout(liveHoldTimer.current);
          if (liveHoldActive.current) stopLiveClip();
        }}
        onMouseLeave={() => {
          dragOrigin.current = null;
          setImgInteracting(false);
          window.clearTimeout(liveHoldTimer.current);
          if (liveHoldActive.current) stopLiveClip();
        }}
        onTouchStart={(e) => {
          window.clearTimeout(liveHoldTimer.current);
          touchAxis.current = null;
          if (file.fileType === 'image' && e.touches.length === 2) {
            const dx = e.touches[0].clientX - e.touches[1].clientX;
            const dy = e.touches[0].clientY - e.touches[1].clientY;
            pinchStartDist.current = Math.hypot(dx, dy);
            pinchStartZoom.current = imgZoom;
            dragOrigin.current = null;
            setImgInteracting(true);
            return;
          }
          if (e.touches.length === 1) {
            const t = e.touches[0];
            touchOrigin.current = { x: t.clientX, y: t.clientY };
            swipeX.current = t.screenX;
            if (file.fileType === 'image' && imgZoom > 1) {
              setImgInteracting(true);
              dragOrigin.current = { x: t.clientX, y: t.clientY, panX: imgPan.x, panY: imgPan.y };
            } else if (file.fileType === 'image' && liveVideoFile) {
              liveHoldTimer.current = window.setTimeout(() => {
                playLiveClip(true);
              }, 220);
            }
            return;
          }
          swipeX.current = e.changedTouches[0].screenX;
        }}
        onTouchMove={(e) => {
          if (e.touches.length === 1 && touchOrigin.current) {
            const t = e.touches[0];
            const dx = t.clientX - touchOrigin.current.x;
            const dy = t.clientY - touchOrigin.current.y;
            if (Math.abs(dx) > 10 || Math.abs(dy) > 10) {
              window.clearTimeout(liveHoldTimer.current);
            }
            if (canSwipeDismiss && !liveHoldActive.current && !dragOrigin.current) {
              if (!touchAxis.current && (Math.abs(dx) > 10 || Math.abs(dy) > 10)) {
                if (dy > 0 && dy > Math.abs(dx) * 1.15) {
                  touchAxis.current = 'dismiss';
                  setDismissDragging(true);
                } else {
                  touchAxis.current = 'swipe';
                }
              }
              if (touchAxis.current === 'dismiss') {
                setDismissY(Math.max(0, dy));
                return;
              }
            }
          }
          if (file.fileType === 'image' && e.touches.length === 2 && pinchStartDist.current) {
            const dx = e.touches[0].clientX - e.touches[1].clientX;
            const dy = e.touches[0].clientY - e.touches[1].clientY;
            const ratio = Math.hypot(dx, dy) / pinchStartDist.current;
            setZoomClamped(pinchStartZoom.current * ratio);
            return;
          }
          if (file.fileType === 'image' && e.touches.length === 1 && dragOrigin.current) {
            const t = e.touches[0];
            setImgPan({
              x: dragOrigin.current.panX + (t.clientX - dragOrigin.current.x),
              y: dragOrigin.current.panY + (t.clientY - dragOrigin.current.y),
            });
          }
        }}
        onTouchEnd={(e) => {
          window.clearTimeout(liveHoldTimer.current);
          const wasDismiss = touchAxis.current === 'dismiss';
          touchAxis.current = null;
          touchOrigin.current = null;
          if (wasDismiss) {
            setDismissDragging(false);
            if (dismissY > 95) {
              hapticTap();
              setDismissY(0);
              onClose();
            } else {
              setDismissY(0);
            }
            return;
          }
          if (liveHoldActive.current) {
            stopLiveClip();
            return;
          }
          if (pinchStartDist.current && e.touches.length < 2) {
            pinchStartDist.current = null;
            setImgInteracting(false);
            return;
          }
          if (dragOrigin.current) {
            dragOrigin.current = null;
            setImgInteracting(false);
            return;
          }
          if (file.fileType === 'image' && e.changedTouches.length === 1) {
            const diff = e.changedTouches[0].screenX - swipeX.current;
            if (Math.abs(diff) < 12) {
              const now = Date.now();
              if (now - lastTapRef.current.ts < 280) {
                lastTapRef.current = { ts: 0, x: 0 };
                toggleDoubleZoom();
                return;
              }
              lastTapRef.current = { ts: now, x: e.changedTouches[0].clientX };
              return;
            }
            if (imgZoom <= 1 && Math.abs(diff) > 60) {
              onStep(diff < 0 ? 1 : -1);
            }
            return;
          }
          if (file.fileType === 'video' && e.changedTouches.length === 1) {
            const touch = e.changedTouches[0];
            const diff = touch.screenX - swipeX.current;
            if (Math.abs(diff) < 12) {
              const now = Date.now();
              const vw = window.innerWidth || 1;
              const isLeft = touch.clientX < vw * 0.35;
              const isRight = touch.clientX > vw * 0.65;
              if ((isLeft || isRight) && now - lastTapRef.current.ts < 300 && Math.abs(touch.clientX - lastTapRef.current.x) < 90) {
                lastTapRef.current = { ts: 0, x: 0 };
                const v = mainVideoRef.current;
                if (v) {
                  const delta = isRight ? 10 : -10;
                  v.currentTime = Math.max(0, Math.min(v.duration || v.currentTime + 10, v.currentTime + delta));
                  hapticTap();
                  flashSeekBadge(isRight ? '+10s' : '-10s');
                }
                return;
              }
              lastTapRef.current = { ts: now, x: touch.clientX };
              return;
            }
            if (Math.abs(diff) > 70) {
              onStep(diff < 0 ? 1 : -1);
            }
            return;
          }
          const diff = e.changedTouches[0].screenX - swipeX.current;
          if (Math.abs(diff) > 60 && !isOffice && !isArchive) onStep(diff < 0 ? 1 : -1);
        }}
        onTouchCancel={() => {
          window.clearTimeout(liveHoldTimer.current);
          touchAxis.current = null;
          touchOrigin.current = null;
          setDismissDragging(false);
          setDismissY(0);
          if (liveHoldActive.current) stopLiveClip();
        }}
      >
        {file.fileType === 'image' ? (
          <div
            style={{
              transform: dismissY > 0 ? `translate3d(0, ${dismissY}px, 0) scale(${Math.max(0.86, 1 - dismissY / 900)})` : undefined,
              transition: dismissDragging ? 'none' : 'transform 240ms cubic-bezier(0.22, 1, 0.36, 1)',
            }}
            className="relative inline-flex items-center justify-center max-h-[82dvh] max-w-full"
          >
            {!imgStageLoaded && (
              <img
                src={smThumbUrl}
                alt=""
                aria-hidden="true"
                draggable={false}
                className="max-h-[82dvh] max-w-full min-w-[220px] rounded-lg object-contain select-none blur-[2px] scale-[1.01] opacity-90 pointer-events-none"
              />
            )}
            <img
              key={`${file.id}-${hdFailed ? 'raw' : 'hd'}`}
              src={activeImageSrc}
              alt={file.name}
              draggable={false}
              decoding="async"
              fetchPriority="high"
              onLoad={() => setImgStageLoaded(true)}
              onError={() => {
                if (!hdFailed) {
                  setHdFailed(true);
                } else {
                  setImgStageLoaded(true);
                }
              }}
              onDoubleClick={toggleDoubleZoom}
              style={{
                transform: `translate3d(${imgPan.x}px, ${imgPan.y}px, 0) scale(${
                  livePlaying && liveReady ? imgZoom * 1.015 : imgZoom
                })`,
                transition: imgInteracting ? 'none' : 'transform 220ms ease-out, opacity 160ms ease',
                cursor: imgZoom > 1 ? (imgInteracting ? 'grabbing' : 'grab') : 'zoom-in',
              }}
              className={`${
                imgStageLoaded ? 'relative opacity-100' : 'absolute inset-0 w-full h-full opacity-0'
              } max-h-[82dvh] max-w-full rounded-lg shadow-2xl object-contain select-none`}
            />
            {liveVideoFile && liveMounted && (
              <video
                ref={liveVideoRef}
                key={liveVideoFile.id}
                src={api.streamUrl(accountId, liveVideoFile.id)}
                playsInline
                autoPlay
                onCanPlay={() => {
                  setLiveReady(true);
                  const v = liveVideoRef.current;
                  if (v && livePlaying) {
                    void v.play().catch(() => {
                      v.muted = true;
                      void v.play().catch(() => {});
                    });
                  }
                }}
                onPlaying={() => setLiveReady(true)}
                onEnded={() => stopLiveClip()}
                onError={() => stopLiveClip()}
                style={{
                  transform: `translate3d(${imgPan.x}px, ${imgPan.y}px, 0) scale(${
                    livePlaying && liveReady ? imgZoom * 1.015 : imgZoom
                  })`,
                  transition: 'opacity 180ms ease, transform 220ms ease-out',
                }}
                className={`absolute inset-0 w-full h-full object-contain rounded-lg pointer-events-none ${
                  livePlaying && liveReady ? 'opacity-100' : 'opacity-0'
                }`}
              />
            )}
            {liveVideoFile && (
              <button
                type="button"
                onMouseDown={(e) => e.stopPropagation()}
                onTouchStart={(e) => e.stopPropagation()}
                onClick={(e) => {
                  e.stopPropagation();
                  if (livePlaying) stopLiveClip();
                  else playLiveClip(false);
                }}
                title={livePlaying ? 'Stop Live Photo' : 'Play Live Photo (or press and hold)'}
                className={`absolute top-3 left-3 z-10 h-7 px-2.5 rounded-full backdrop-blur-md inline-flex items-center gap-1.5 text-[11px] font-semibold tracking-[0.03em] transition-all cursor-pointer select-none ${
                  livePlaying
                    ? 'bg-white text-black shadow-lg'
                    : 'bg-black/55 text-white/95 border border-white/15 hover:bg-black/75'
                }`}
              >
                <LivePhotoIcon size={13} className={livePlaying && !liveReady ? 'animate-spin' : ''} />
                <span>LIVE</span>
              </button>
            )}
          </div>
        ) : file.fileType === 'video' ? (
          <div
            style={{
              transform: dismissY > 0 ? `translate3d(0, ${dismissY}px, 0) scale(${Math.max(0.86, 1 - dismissY / 900)})` : undefined,
              transition: dismissDragging ? 'none' : 'transform 240ms cubic-bezier(0.22, 1, 0.36, 1)',
            }}
            className="relative inline-flex items-center justify-center max-h-[82dvh] max-w-full"
          >
            <video
              ref={mainVideoRef}
              key={file.id}
              src={streamUrl}
              controls
              autoPlay
              playsInline
              onLoadedMetadata={(e) => {
                const v = e.currentTarget;
                v.playbackRate = videoSpeed;
                const saved = readVideoPosition(file.id);
                if (saved > 5 && v.duration && saved < v.duration - 8) {
                  v.currentTime = saved;
                  flashSeekBadge(`Resumed ${formatClock(saved)}`);
                }
              }}
              onTimeUpdate={(e) => {
                const v = e.currentTarget;
                const cur = Math.floor(v.currentTime);
                if (Math.abs(cur - lastSavedSecRef.current) >= 2) {
                  lastSavedSecRef.current = cur;
                  if (v.duration && cur > 4 && cur < v.duration - 5) {
                    saveVideoPosition(file.id, cur);
                  }
                }
              }}
              onEnded={() => saveVideoPosition(file.id, 0)}
              className="max-h-[82dvh] max-w-full rounded-xl shadow-2xl bg-black"
            />
            {seekBadge && (
              <div className="pointer-events-none absolute top-4 left-1/2 -translate-x-1/2 px-3 py-1 rounded-full bg-black/70 backdrop-blur-md text-white text-xs font-medium mono ios-pop-in">
                {seekBadge}
              </div>
            )}
          </div>
        ) : isAudio ? (
          <div className="bg-zinc-900/95 border border-white/10 rounded-2xl p-6 sm:p-8 text-center text-white space-y-5 max-w-md w-full shadow-2xl">
            <div className="w-20 h-20 mx-auto rounded-2xl bg-blue-500/15 border border-blue-400/25 text-blue-400 flex items-center justify-center">
              <Music size={34} />
            </div>
            <div className="space-y-1 min-w-0">
              <div className="font-semibold text-sm break-words">{file.name}</div>
              <div className="text-xs text-zinc-400 mono">
                {getExt(file.name)} · {formatBytes(file.size)}
              </div>
            </div>
            <audio key={file.id} src={streamUrl} controls autoPlay className="w-full" />
          </div>
        ) : isPdfOrGoogleDoc ? (
          <iframe
            title={file.name}
            src={streamUrl}
            className="w-full max-w-4xl h-[82dvh] rounded-xl bg-white shadow-2xl border-0"
          />
        ) : isOffice ? (
          <div className="w-full max-w-4xl h-[82dvh] rounded-2xl overflow-hidden bg-zinc-950 border border-white/12 shadow-2xl flex flex-col text-zinc-100">
            {loading ? (
              <div className="flex-1 flex items-center justify-center text-xs text-zinc-400">
                Rendering document preview...
              </div>
            ) : loadErr || !docPreview ? (
              <div className="flex-1 flex flex-col items-center justify-center p-6 text-center space-y-3">
                <FileIcon fileType={file.fileType} size={36} />
                <div className="text-xs text-zinc-400 max-w-sm">{loadErr || 'Preview unavailable.'}</div>
                <a
                  href={dlUrl}
                  className="px-4 py-2 rounded-lg bg-blue-600 text-white text-xs font-medium hover:brightness-110"
                >
                  Download File
                </a>
              </div>
            ) : docPreview.kind === 'docx' ? (
              <div className="flex-1 overflow-y-auto p-6 sm:p-10 bg-white text-zinc-900 select-text">
                <div className="max-w-2xl mx-auto space-y-4">
                  {(docPreview.blocks || []).length === 0 ? (
                    <div className="text-xs text-zinc-500 text-center py-12">Document has no text content.</div>
                  ) : (
                    (docPreview.blocks || []).map((blk, i) =>
                      blk.type === 'heading' ? (
                        <h2 key={i} className="text-lg font-semibold tracking-tight text-zinc-950 pt-2">
                          {blk.text}
                        </h2>
                      ) : blk.type === 'table' && blk.rows ? (
                        <div key={i} className="overflow-x-auto rounded-lg border border-zinc-200 my-2">
                          <table className="w-full text-xs border-collapse text-left">
                            <tbody>
                              {blk.rows.map((row, ri) => (
                                <tr key={ri} className={ri === 0 ? 'bg-zinc-100 font-medium' : 'border-t border-zinc-200'}>
                                  {row.map((cell, ci) => (
                                    <td key={ci} className="px-3 py-2 border-r last:border-r-0 border-zinc-200 whitespace-pre-wrap">
                                      {cell}
                                    </td>
                                  ))}
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      ) : (
                        <p key={i} className="text-sm leading-relaxed text-zinc-800 whitespace-pre-wrap">
                          {blk.text}
                        </p>
                      )
                    )
                  )}
                </div>
              </div>
            ) : docPreview.kind === 'xlsx' || docPreview.kind === 'csv' ? (
              (() => {
                const sheets = docPreview.sheets || [];
                const sheet = sheets[activeSheet] || sheets[0];
                const rows = sheet?.rows || [];
                return (
                  <div className="flex-1 flex flex-col min-h-0">
                    {sheets.length > 1 && (
                      <div className="flex items-center gap-1 px-3 py-2 border-b border-white/10 bg-zinc-900 overflow-x-auto no-scrollbar shrink-0">
                        {sheets.map((sh, idx) => (
                          <button
                            key={`${sh.name}-${idx}`}
                            type="button"
                            onClick={() => setActiveSheet(idx)}
                            className={`px-3 py-1 rounded-full text-xs font-medium whitespace-nowrap cursor-pointer transition-colors ${
                              idx === activeSheet
                                ? 'bg-blue-600 text-white'
                                : 'text-zinc-400 hover:text-white hover:bg-white/10'
                            }`}
                          >
                            {sh.name}
                          </button>
                        ))}
                      </div>
                    )}
                    <div className="flex-1 overflow-auto select-text">
                      {rows.length === 0 ? (
                        <div className="text-xs text-zinc-400 text-center py-12">Empty sheet</div>
                      ) : (
                        <table className="w-full text-xs border-collapse text-left">
                          <thead className="sticky top-0 z-10 bg-zinc-900 text-zinc-200">
                            <tr className="border-b border-white/15">
                              <th className="py-2 px-2.5 mono text-[10px] text-zinc-500 w-10 text-right border-r border-white/10">
                                #
                              </th>
                              {rows[0].map((cell, ci) => (
                                <th
                                  key={ci}
                                  className="py-2 px-3 font-medium whitespace-nowrap border-r border-white/10 last:border-r-0"
                                >
                                  {cell || `Col ${ci + 1}`}
                                </th>
                              ))}
                            </tr>
                          </thead>
                          <tbody>
                            {rows.slice(1).map((row, ri) => (
                              <tr key={ri} className="border-b border-white/8 hover:bg-white/[0.03]">
                                <td className="py-1.5 px-2.5 mono text-[10px] text-zinc-500 text-right border-r border-white/10">
                                  {ri + 2}
                                </td>
                                {row.map((cell, ci) => (
                                  <td
                                    key={ci}
                                    className="py-1.5 px-3 text-zinc-200 whitespace-nowrap max-w-[280px] truncate border-r border-white/8 last:border-r-0"
                                    title={cell}
                                  >
                                    {cell}
                                  </td>
                                ))}
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      )}
                    </div>
                    {sheet?.truncated && (
                      <div className="px-3 py-1.5 border-t border-white/10 bg-zinc-900 text-[11px] text-zinc-400 shrink-0">
                        Showing first 500 rows. Download the file for complete data.
                      </div>
                    )}
                  </div>
                );
              })()
            ) : (
              /* PPTX Slide Deck */
              <div className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-4 bg-zinc-950 select-text">
                {(docPreview.slides || []).length === 0 ? (
                  <div className="text-xs text-zinc-400 text-center py-12">No slides found.</div>
                ) : (
                  (docPreview.slides || []).map((slide) => (
                    <div
                      key={slide.index}
                      className="max-w-2xl mx-auto rounded-xl bg-zinc-900 border border-white/10 p-6 space-y-3"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="mono text-[10px] uppercase tracking-wider px-2 py-0.5 rounded-full bg-white/10 text-zinc-300">
                          Slide {slide.index}
                        </span>
                      </div>
                      <h3 className="text-base font-semibold text-white">{slide.title}</h3>
                      {slide.lines && slide.lines.length > 0 && (
                        <ul className="space-y-1.5 text-sm text-zinc-300 list-disc pl-5">
                          {slide.lines.map((line, li) => (
                            <li key={li}>{line}</li>
                          ))}
                        </ul>
                      )}
                    </div>
                  ))
                )}
              </div>
            )}
          </div>
        ) : isArchive ? (
          <div className="w-full max-w-3xl h-[80dvh] rounded-2xl overflow-hidden bg-zinc-950 border border-white/12 shadow-2xl flex flex-col text-zinc-100">
            <div className="px-4 py-3 border-b border-white/10 bg-zinc-900/90 flex items-center justify-between gap-3 shrink-0">
              <div className="flex items-center gap-2.5 min-w-0">
                <Archive size={16} className="text-blue-400 shrink-0" />
                <div className="min-w-0">
                  <div className="text-xs font-semibold truncate">Archive Contents</div>
                  {archiveInfo && (
                    <div className="mono text-[11px] text-zinc-400">
                      {archiveInfo.format.toUpperCase()} · {archiveInfo.totalFiles} files
                      {archiveInfo.totalDirs > 0 ? ` · ${archiveInfo.totalDirs} folders` : ''} ·{' '}
                      {formatBytes(archiveInfo.totalSize)} uncompressed
                    </div>
                  )}
                </div>
              </div>
              {onExtract && (
                <button
                  type="button"
                  onClick={() => onExtract(file)}
                  className="px-3 py-1.5 rounded-lg bg-blue-600 text-white text-xs font-medium inline-flex items-center gap-1.5 hover:brightness-110 cursor-pointer shrink-0"
                >
                  <PackageOpen size={13} />
                  <span>Extract</span>
                </button>
              )}
            </div>

            {loading ? (
              <div className="flex-1 flex items-center justify-center text-xs text-zinc-400">
                Reading archive table of contents...
              </div>
            ) : loadErr || !archiveInfo ? (
              <div className="flex-1 flex items-center justify-center p-6 text-xs text-zinc-400 text-center">
                {loadErr || 'Unable to read archive contents.'}
              </div>
            ) : (
              <div className="flex-1 overflow-y-auto divide-y divide-white/8">
                {archiveInfo.entries.length === 0 ? (
                  <div className="text-xs text-zinc-400 text-center py-12">Archive is empty.</div>
                ) : (
                  archiveInfo.entries.map((entry, idx) => (
                    <div
                      key={`${entry.path}-${idx}`}
                      className="px-4 py-2 flex items-center justify-between gap-3 text-xs hover:bg-white/[0.03]"
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        {entry.isDir ? (
                          <MacFolderIcon size={16} />
                        ) : (
                          <FileGlyph size={14} className="text-zinc-400 shrink-0" />
                        )}
                        <span className="truncate font-mono text-[12px] text-zinc-200">{entry.path}</span>
                      </div>
                      <span className="mono text-[11px] text-zinc-400 shrink-0">
                        {entry.isDir ? 'Folder' : formatBytes(entry.size)}
                      </span>
                    </div>
                  ))
                )}
              </div>
            )}

            {archiveInfo?.truncated && (
              <div className="px-4 py-2 border-t border-white/10 bg-zinc-900 text-[11px] text-zinc-400 shrink-0">
                Showing first 500 entries of {archiveInfo.totalFiles + archiveInfo.totalDirs} total items.
              </div>
            )}
          </div>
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
              {loading ? 'Loading preview...' : loadErr || textContent || 'File too large for inline text preview.'}
            </pre>
          </div>
        ) : (
          <div className="bg-zinc-900 border border-white/10 rounded-xl p-8 text-center text-white space-y-4 max-w-sm w-full">
            {file.thumbnailLink ? (
              <img
                src={api.thumbnailUrl(accountId, file.id)}
                alt={file.name}
                className="max-h-56 mx-auto rounded-lg object-contain bg-black/40"
              />
            ) : (
              <div className="flex justify-center">
                <FileIcon fileType={file.fileType} size={42} />
              </div>
            )}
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
