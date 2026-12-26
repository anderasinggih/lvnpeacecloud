export type ScanFilter = 'doc' | 'bw' | 'color' | 'original';

export interface RenderedScanPage {
  previewUrl: string;
  jpegBytes: Uint8Array;
  width: number;
  height: number;
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Failed to decode image'));
    img.src = src;
  });
}

function clampByte(v: number): number {
  return v < 0 ? 0 : v > 255 ? 255 : v | 0;
}

function applyDocumentFilter(data: Uint8ClampedArray, filter: ScanFilter) {
  if (filter === 'original') return;

  const totalPixels = data.length >>> 2;
  const hist = new Uint32Array(256);
  const stride = Math.max(1, Math.floor(totalPixels / 18000));
  let sampled = 0;

  for (let p = 0; p < totalPixels; p += stride) {
    const i = p << 2;
    const lum = (data[i] * 77 + data[i + 1] * 150 + data[i + 2] * 29) >> 8;
    hist[lum]++;
    sampled++;
  }

  const whiteTarget = Math.floor(sampled * 0.86);
  const blackTarget = Math.floor(sampled * 0.04);
  let acc = 0;
  let blackPt = 18;
  let whitePt = 232;

  for (let b = 0; b < 256; b++) {
    acc += hist[b];
    if (acc >= blackTarget) {
      blackPt = Math.min(70, b);
      break;
    }
  }
  acc = 0;
  for (let b = 0; b < 256; b++) {
    acc += hist[b];
    if (acc >= whiteTarget) {
      whitePt = Math.max(150, b);
      break;
    }
  }

  const span = Math.max(45, whitePt - blackPt);
  const invSpan = 255 / span;

  if (filter === 'bw') {
    for (let i = 0; i < data.length; i += 4) {
      const lum = (data[i] * 77 + data[i + 1] * 150 + data[i + 2] * 29) >> 8;
      let norm = (lum - blackPt) * invSpan;
      if (norm > 188) {
        norm = 225 + (norm - 188) * 0.45;
      } else if (norm < 125) {
        norm = norm * 0.72;
      }
      const v = clampByte(norm);
      data[i] = v;
      data[i + 1] = v;
      data[i + 2] = v;
    }
    return;
  }

  if (filter === 'doc') {
    for (let i = 0; i < data.length; i += 4) {
      const r = data[i];
      const g = data[i + 1];
      const b = data[i + 2];
      const lum = (r * 77 + g * 150 + b * 29) >> 8;
      if (lum >= whitePt - 8) {
        data[i] = clampByte(242 + (r - whitePt) * 0.35);
        data[i + 1] = clampByte(242 + (g - whitePt) * 0.35);
        data[i + 2] = clampByte(242 + (b - whitePt) * 0.35);
      } else {
        let nr = (r - blackPt) * invSpan;
        let ng = (g - blackPt) * invSpan;
        let nb = (b - blackPt) * invSpan;
        const nl = (nr * 77 + ng * 150 + nb * 29) / 256;
        if (nl > 195) {
          const boost = (nl - 195) * 0.75;
          nr += boost;
          ng += boost;
          nb += boost;
        } else if (nl < 135) {
          nr *= 0.86;
          ng *= 0.86;
          nb *= 0.86;
        }
        data[i] = clampByte(nr);
        data[i + 1] = clampByte(ng);
        data[i + 2] = clampByte(nb);
      }
    }
    return;
  }

  for (let i = 0; i < data.length; i += 4) {
    const r = (data[i] - blackPt * 0.45) * (255 / Math.max(90, whitePt - blackPt * 0.45));
    const g = (data[i + 1] - blackPt * 0.45) * (255 / Math.max(90, whitePt - blackPt * 0.45));
    const b = (data[i + 2] - blackPt * 0.45) * (255 / Math.max(90, whitePt - blackPt * 0.45));
    const mid = (r + g + b) / 3;
    data[i] = clampByte(mid + (r - mid) * 1.18);
    data[i + 1] = clampByte(mid + (g - mid) * 1.18);
    data[i + 2] = clampByte(mid + (b - mid) * 1.18);
  }
}

export async function renderEnhancedScanPage(
  sourceUrl: string,
  filter: ScanFilter,
  rotation: number,
  maxDim = 1650
): Promise<RenderedScanPage> {
  const img = await loadImage(sourceUrl);
  const rot = ((rotation % 360) + 360) % 360;
  const swap = rot === 90 || rot === 270;
  const srcW = img.naturalWidth || img.width;
  const srcH = img.naturalHeight || img.height;
  const targetSrcW = swap ? srcH : srcW;
  const targetSrcH = swap ? srcW : srcH;

  const scale = Math.min(1, maxDim / Math.max(targetSrcW, targetSrcH));
  const outW = Math.max(1, Math.round(targetSrcW * scale));
  const outH = Math.max(1, Math.round(targetSrcH * scale));

  const canvas = document.createElement('canvas');
  canvas.width = outW;
  canvas.height = outH;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('Canvas unavailable');

  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, outW, outH);
  ctx.save();
  ctx.translate(outW / 2, outH / 2);
  ctx.rotate((rot * Math.PI) / 180);
  const drawW = swap ? outH : outW;
  const drawH = swap ? outW : outH;
  ctx.drawImage(img, -drawW / 2, -drawH / 2, drawW, drawH);
  ctx.restore();

  if (filter !== 'original') {
    const frame = ctx.getImageData(0, 0, outW, outH);
    applyDocumentFilter(frame.data, filter);
    ctx.putImageData(frame, 0, 0);
  }

  const quality = filter === 'bw' ? 0.8 : 0.86;
  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (b) => (b ? resolve(b) : reject(new Error('Failed to encode scan page'))),
      'image/jpeg',
      quality
    );
  });

  const jpegBytes = new Uint8Array(await blob.arrayBuffer());
  const previewUrl = URL.createObjectURL(blob);
  return { previewUrl, jpegBytes, width: outW, height: outH };
}

export function buildPdfFromJpegs(
  pages: Array<{ jpegBytes: Uint8Array; width: number; height: number }>
): Blob {
  if (pages.length === 0) {
    throw new Error('No pages to build PDF');
  }

  const enc = new TextEncoder();
  const chunks: Uint8Array[] = [];
  let offset = 0;

  const pushBytes = (bytes: Uint8Array) => {
    chunks.push(bytes);
    offset += bytes.length;
  };
  const pushStr = (s: string) => pushBytes(enc.encode(s));

  const totalObjects = 2 + pages.length * 3;
  const offsets = new Array<number>(totalObjects + 1).fill(0);

  pushBytes(new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x34, 0x0a, 0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a]));

  offsets[1] = offset;
  pushStr('1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n');

  const pageRefs = pages.map((_, idx) => `${5 + idx * 3} 0 R`).join(' ');
  offsets[2] = offset;
  pushStr(`2 0 obj\n<< /Type /Pages /Kids [${pageRefs}] /Count ${pages.length} >>\nendobj\n`);

  pages.forEach((p, idx) => {
    const imgObj = 3 + idx * 3;
    const contentObj = 4 + idx * 3;
    const pageObj = 5 + idx * 3;

    const landscape = p.width > p.height;
    const maxW = landscape ? 841.89 : 595.28;
    const maxH = landscape ? 595.28 : 841.89;
    const fit = Math.min(maxW / p.width, maxH / p.height);
    const drawW = Number((p.width * fit).toFixed(2));
    const drawH = Number((p.height * fit).toFixed(2));

    offsets[imgObj] = offset;
    pushStr(
      `${imgObj} 0 obj\n<< /Type /XObject /Subtype /Image /Width ${p.width} /Height ${p.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${p.jpegBytes.length} >>\nstream\n`
    );
    pushBytes(p.jpegBytes);
    pushStr('\nendstream\nendobj\n');

    const streamStr = `q\n${drawW} 0 0 ${drawH} 0 0 cm\n/Im0 Do\nQ\n`;
    const streamBytes = enc.encode(streamStr);
    offsets[contentObj] = offset;
    pushStr(`${contentObj} 0 obj\n<< /Length ${streamBytes.length} >>\nstream\n`);
    pushBytes(streamBytes);
    pushStr('endstream\nendobj\n');

    offsets[pageObj] = offset;
    pushStr(
      `${pageObj} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${drawW} ${drawH}] /Resources << /XObject << /Im0 ${imgObj} 0 R >> >> /Contents ${contentObj} 0 R >>\nendobj\n`
    );
  });

  const xrefPos = offset;
  let xref = `xref\n0 ${totalObjects + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i <= totalObjects; i++) {
    xref += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  }
  xref += `trailer\n<< /Size ${totalObjects + 1} /Root 1 0 R >>\nstartxref\n${xrefPos}\n%%EOF\n`;
  pushStr(xref);

  const blobParts: BlobPart[] = chunks.map((c) => new Uint8Array(c));
  return new Blob(blobParts, { type: 'application/pdf' });
}
