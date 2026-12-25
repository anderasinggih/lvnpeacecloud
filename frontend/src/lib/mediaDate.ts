const MAC_EPOCH_OFFSET = 2082844800;

function isValidCaptureDate(d: Date): boolean {
  const ts = d.getTime();
  if (Number.isNaN(ts)) return false;
  const yr = d.getUTCFullYear();
  return yr >= 1995 && ts <= Date.now() + 48 * 3600 * 1000;
}

function parseExifDateString(raw: string): Date | null {
  const s = raw.replace(/\0+$/, '').trim();
  const m = s.match(/^(\d{4})[:-](\d{2})[:-](\d{2})[ T](\d{2}):(\d{2}):(\d{2})/);
  if (m) {
    const d = new Date(
      Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4]), Number(m[5]), Number(m[6]))
    );
    return isValidCaptureDate(d) ? d : null;
  }
  const parsed = new Date(s);
  return isValidCaptureDate(parsed) ? parsed : null;
}

function parseTiffExif(view: DataView, base: number, length: number): Date | null {
  if (length < 8) return null;
  const b0 = view.getUint8(base);
  const b1 = view.getUint8(base + 1);
  let little: boolean;
  if (b0 === 0x49 && b1 === 0x49) little = true;
  else if (b0 === 0x4d && b1 === 0x4d) little = false;
  else return null;

  if (view.getUint16(base + 2, little) !== 42) return null;
  const ifd0 = view.getUint32(base + 4, little);
  if (ifd0 <= 0 || ifd0 + 2 > length) return null;

  let orig: Date | null = null;
  let dig: Date | null = null;
  let baseDt: Date | null = null;
  let exifSub = 0;

  const readAscii = (off: number, count: number): string => {
    if (count <= 0 || count > 64 || off < 0 || off + count > length) return '';
    let out = '';
    for (let i = 0; i < count; i++) {
      const c = view.getUint8(base + off + i);
      if (c === 0) break;
      out += String.fromCharCode(c);
    }
    return out;
  };

  const scanIfd = (off: number, isSub: boolean) => {
    if (off <= 0 || off + 2 > length) return;
    const entries = view.getUint16(base + off, little);
    let p = off + 2;
    for (let i = 0; i < entries && p + 12 <= length; i++) {
      const tag = view.getUint16(base + p, little);
      const typ = view.getUint16(base + p + 2, little);
      const cnt = view.getUint32(base + p + 4, little);
      if (!isSub && tag === 0x8769 && (typ === 4 || typ === 3)) {
        exifSub = typ === 4 ? view.getUint32(base + p + 8, little) : view.getUint16(base + p + 8, little);
      } else if (typ === 2) {
        const valOff = cnt <= 4 ? p + 8 : view.getUint32(base + p + 8, little);
        const dt = parseExifDateString(readAscii(valOff, cnt));
        if (dt) {
          if (tag === 0x9003) orig = dt;
          else if (tag === 0x9004) dig = dt;
          else if (tag === 0x0132) baseDt = dt;
        }
      }
      p += 12;
    }
  };

  scanIfd(ifd0, false);
  if (exifSub > 0) scanIfd(exifSub, true);
  return orig || dig || baseDt;
}

function parseJpegExif(buf: ArrayBuffer): Date | null {
  const view = new DataView(buf);
  const len = buf.byteLength;
  if (len >= 4 && view.getUint8(0) === 0xff && view.getUint8(1) === 0xd8) {
    let pos = 2;
    while (pos + 4 <= len) {
      while (pos < len && view.getUint8(pos) !== 0xff) pos++;
      while (pos < len && view.getUint8(pos) === 0xff) pos++;
      if (pos >= len) break;
      const marker = view.getUint8(pos++);
      if (marker === 0xd9 || marker === 0xda) break;
      if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue;
      if (pos + 2 > len) break;
      const segLen = view.getUint16(pos, false);
      if (segLen < 2) break;
      const start = pos + 2;
      const end = Math.min(pos + segLen, len);
      if (
        marker === 0xe1 &&
        start + 6 <= end &&
        view.getUint32(start, false) === 0x45786966 &&
        view.getUint16(start + 4, false) === 0
      ) {
        const dt = parseTiffExif(view, start + 6, end - (start + 6));
        if (dt) return dt;
      }
      pos += segLen;
    }
  }
  const bytes = new Uint8Array(buf);
  for (let i = 0; i + 14 < bytes.length; i++) {
    if (
      bytes[i] === 0x45 &&
      bytes[i + 1] === 0x78 &&
      bytes[i + 2] === 0x69 &&
      bytes[i + 3] === 0x66 &&
      bytes[i + 4] === 0 &&
      bytes[i + 5] === 0
    ) {
      const dt = parseTiffExif(view, i + 6, bytes.length - (i + 6));
      if (dt) return dt;
    }
  }
  return null;
}

function readFourCC(bytes: Uint8Array, pos: number): string {
  return String.fromCharCode(bytes[pos], bytes[pos + 1], bytes[pos + 2], bytes[pos + 3]);
}

function parseQuickTimeBuffer(buf: ArrayBuffer): Date | null {
  const view = new DataView(buf);
  const bytes = new Uint8Array(buf);
  const len = bytes.length;

  const scan = (start: number, end: number, depth: number): Date | null => {
    if (depth > 5) return null;
    let mvhd: Date | null = null;
    let pos = start;
    while (pos + 8 <= end) {
      let sz = view.getUint32(pos, false);
      const typ = readFourCC(bytes, pos + 4);
      let hdr = 8;
      if (sz === 1 && pos + 16 <= end) {
        sz = Number(view.getBigUint64(pos + 8, false));
        hdr = 16;
      } else if (sz === 0) {
        sz = end - pos;
      }
      if (sz < hdr) break;
      const boxEnd = Math.min(pos + sz, end);
      if (typ === 'moov' || typ === 'udta') {
        const inner = scan(pos + hdr, boxEnd, depth + 1);
        if (inner) return inner;
      } else if (typ === 'mvhd' && pos + hdr + 12 <= boxEnd) {
        const ver = bytes[pos + hdr];
        let macSecs = 0;
        if (ver === 0) macSecs = view.getUint32(pos + hdr + 4, false);
        else if (ver === 1 && pos + hdr + 20 <= boxEnd) macSecs = Number(view.getBigUint64(pos + hdr + 4, false));
        if (macSecs > MAC_EPOCH_OFFSET) {
          const d = new Date((macSecs - MAC_EPOCH_OFFSET) * 1000);
          if (isValidCaptureDate(d)) mvhd = d;
        }
      }
      if (pos + sz > end) break;
      pos += sz;
    }
    return mvhd;
  };

  const direct = scan(0, len, 0);
  if (direct) return direct;

  for (let i = 4; i + 4 < len; i++) {
    if (bytes[i] === 0x6d && bytes[i + 1] === 0x6f && bytes[i + 2] === 0x6f && bytes[i + 3] === 0x76) {
      const sz = view.getUint32(i - 4, false);
      if (sz >= 16) {
        const dt = scan(i + 4, Math.min(i - 4 + sz, len), 1);
        if (dt) return dt;
      }
    }
  }
  return null;
}

export async function extractOriginalMediaIso(blob: Blob, fileName: string, mimeType: string): Promise<string | undefined> {
  const lowerMime = (mimeType || '').toLowerCase();
  const lowerName = (fileName || '').toLowerCase();
  const isImage =
    lowerMime.startsWith('image/') ||
    /\.(jpe?g|heic|heif|webp|png)$/.test(lowerName);
  const isVideo =
    lowerMime === 'video/quicktime' ||
    lowerMime === 'video/mp4' ||
    lowerMime === 'video/x-m4v' ||
    /\.(mov|mp4|m4v|3gp)$/.test(lowerName);

  try {
    if (isImage && blob.size > 0) {
      const head = await blob.slice(0, Math.min(65536, blob.size)).arrayBuffer();
      const dt = parseJpegExif(head);
      if (dt) return dt.toISOString();
    } else if (isVideo && blob.size > 0) {
      const head = await blob.slice(0, Math.min(131072, blob.size)).arrayBuffer();
      const dtHead = parseQuickTimeBuffer(head);
      if (dtHead) return dtHead.toISOString();
      if (blob.size > 131072) {
        const tailStart = Math.max(0, blob.size - 524288);
        const tail = await blob.slice(tailStart, blob.size).arrayBuffer();
        const dtTail = parseQuickTimeBuffer(tail);
        if (dtTail) return dtTail.toISOString();
      }
    }
  } catch {
  }

  if (blob instanceof File && blob.lastModified > 0) {
    const d = new Date(blob.lastModified);
    if (isValidCaptureDate(d)) return d.toISOString();
  }
  return undefined;
}
