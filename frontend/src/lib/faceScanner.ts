import { api } from './api';
import type { FaceBox, FileRecord } from './types';

const CDN_BASE = 'https://cdn.jsdelivr.net/npm/@vladmandic/face-api@1.7.15';
const MODULE_URL = `${CDN_BASE}/dist/face-api.esm.js`;
const MODEL_URL = `${CDN_BASE}/model`;
const PREFETCH_WINDOW = 4;
const MIN_FACE_PX = 28;

type FaceApiModule = {
  nets: {
    ssdMobilenetv1: { loadFromUri: (uri: string) => Promise<void> };
    faceLandmark68Net: { loadFromUri: (uri: string) => Promise<void> };
    faceRecognitionNet: { loadFromUri: (uri: string) => Promise<void> };
  };
  SsdMobilenetv1Options: new (opts: { minConfidence: number; maxResults: number }) => unknown;
  detectAllFaces: (
    input: HTMLImageElement,
    options: unknown
  ) => {
    withFaceLandmarks: () => {
      withFaceDescriptors: () => Promise<
        Array<{
          detection: { score: number; box: { x: number; y: number; width: number; height: number } };
          descriptor: Float32Array;
        }>
      >;
    };
  };
};

let enginePromise: Promise<FaceApiModule> | null = null;

async function loadFaceEngine(): Promise<FaceApiModule> {
  if (!enginePromise) {
    enginePromise = (async () => {
      const mod = (await import(/* @vite-ignore */ MODULE_URL)) as FaceApiModule;
      await Promise.all([
        mod.nets.ssdMobilenetv1.loadFromUri(MODEL_URL),
        mod.nets.faceLandmark68Net.loadFromUri(MODEL_URL),
        mod.nets.faceRecognitionNet.loadFromUri(MODEL_URL),
      ]);
      return mod;
    })().catch((err) => {
      enginePromise = null;
      throw err;
    });
  }
  return enginePromise;
}

function loadImage(src: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.decoding = 'async';
    img.onload = () => resolve(img.naturalWidth > 0 && img.naturalHeight > 0 ? img : null);
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

export interface ScanFacesOptions {
  accountId: number;
  photos: FileRecord[];
  signal: AbortSignal;
  onStatus: (status: string) => void;
  onProgress: (done: number, total: number) => void;
  onBatchSaved: () => void;
}

export async function scanPhotosForFaces({
  accountId,
  photos,
  signal,
  onStatus,
  onProgress,
  onBatchSaved,
}: ScanFacesOptions): Promise<{ scanned: number; facesFound: number }> {
  if (photos.length === 0) return { scanned: 0, facesFound: 0 };

  onStatus('Loading face models...');
  const faceapi = await loadFaceEngine();
  if (signal.aborted) return { scanned: 0, facesFound: 0 };

  const detectorOpts = new faceapi.SsdMobilenetv1Options({
    minConfidence: 0.56,
    maxResults: 8,
  });

  let scanned = 0;
  let facesFound = 0;
  let batch: Array<{ fileId: string; faces: Array<{ box: FaceBox; descriptor: number[] }> }> = [];

  const flush = async () => {
    if (batch.length === 0) return;
    const payload = batch;
    batch = [];
    await api.upsertFaceBatch(accountId, payload);
    onBatchSaved();
  };

  onStatus('Scanning photos on device...');

  const prefetched = new Map<number, Promise<HTMLImageElement | null>>();
  const queuePrefetch = (idx: number) => {
    if (idx < photos.length && !prefetched.has(idx)) {
      prefetched.set(idx, loadImage(api.thumbnailUrl(accountId, photos[idx].id, 'sm')));
    }
  };

  for (let k = 0; k < Math.min(PREFETCH_WINDOW, photos.length); k++) {
    queuePrefetch(k);
  }

  for (let i = 0; i < photos.length; i++) {
    if (signal.aborted) break;
    queuePrefetch(i + PREFETCH_WINDOW);
    const imgPromise = prefetched.get(i) || loadImage(api.thumbnailUrl(accountId, photos[i].id, 'sm'));
    prefetched.delete(i);
    const img = await imgPromise;
    if (signal.aborted) break;

    const faces: Array<{ box: FaceBox; descriptor: number[] }> = [];
    if (img) {
      try {
        const detections = await faceapi
          .detectAllFaces(img, detectorOpts)
          .withFaceLandmarks()
          .withFaceDescriptors();

        const iw = img.naturalWidth || 1;
        const ih = img.naturalHeight || 1;
        for (const d of detections) {
          const b = d.detection.box;
          if (b.width < MIN_FACE_PX || b.height < MIN_FACE_PX) continue;
          const desc = Array.from(d.descriptor, (n) => Math.round(n * 10000) / 10000);
          faces.push({
            box: {
              x: Math.max(0, Math.min(1, b.x / iw)),
              y: Math.max(0, Math.min(1, b.y / ih)),
              w: Math.max(0.01, Math.min(1, b.width / iw)),
              h: Math.max(0.01, Math.min(1, b.height / ih)),
            },
            descriptor: desc,
          });
        }
      } catch {
        continue;
      }
    }

    facesFound += faces.length;
    scanned++;
    batch.push({ fileId: photos[i].id, faces });
    onProgress(scanned, photos.length);

    if (batch.length >= 8) {
      await flush();
    }
    await new Promise((r) => setTimeout(r, 10));
  }

  if (batch.length > 0) {
    await flush();
  }

  return { scanned, facesFound };
}
