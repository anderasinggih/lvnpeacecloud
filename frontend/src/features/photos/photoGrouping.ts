import type { FileRecord } from '../../lib/types';

export interface YearGroup {
  year: string;
  count: number;
  covers: FileRecord[];
  items: FileRecord[];
}

export interface DateGroup {
  key: string;
  label: string;
  items: FileRecord[];
}

export interface SmartAlbum {
  id: string;
  title: string;
  subtitle?: string;
  color?: string;
  cover: FileRecord;
  items: FileRecord[];
}

export interface OnThisDayMemory {
  dateLabel: string;
  yearsLabel: string;
  cover: FileRecord;
  items: FileRecord[];
}

export interface PlaceGroup {
  key: string;
  title: string;
  fullName: string;
  lat: number;
  lon: number;
  cover: FileRecord;
  items: FileRecord[];
}

export function shortPlaceTitle(placeName: string): string {
  const parts = placeName
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  if (parts.length <= 2) return parts.join(', ');
  return `${parts[0]}, ${parts[1]}`;
}

export function buildOnThisDay(files: FileRecord[], now = new Date()): OnThisDayMemory | null {
  const curMonth = now.getMonth();
  const curDay = now.getDate();
  const curYear = now.getFullYear();

  const matches: FileRecord[] = [];
  const years = new Set<number>();

  for (const f of sortPhotosChrono(files)) {
    const d = photoDate(f);
    if (!d) continue;
    if (d.getMonth() === curMonth && d.getDate() === curDay && d.getFullYear() < curYear) {
      matches.push(f);
      years.add(d.getFullYear());
    }
  }
  if (matches.length === 0) return null;

  const sortedYears = Array.from(years).sort((a, b) => b - a);
  const newestDiff = curYear - sortedYears[0];
  const oldestDiff = curYear - sortedYears[sortedYears.length - 1];
  const yearsLabel =
    newestDiff === oldestDiff
      ? newestDiff === 1
        ? '1 year ago'
        : `${newestDiff} years ago`
      : `${newestDiff}–${oldestDiff} years ago`;

  const dateLabel = now.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
  return {
    dateLabel,
    yearsLabel,
    cover: matches[0],
    items: matches,
  };
}

export function buildPlaceGroups(files: FileRecord[]): PlaceGroup[] {
  const sorted = sortPhotosChrono(files);
  const map = new Map<
    string,
    { title: string; fullName: string; sumLat: number; sumLon: number; items: FileRecord[] }
  >();

  for (const f of sorted) {
    if (typeof f.latitude !== 'number' || typeof f.longitude !== 'number') continue;
    const rawName = (f.placeName || '').trim();
    const key = rawName
      ? `name:${rawName.toLowerCase()}`
      : `geo:${(Math.round(f.latitude * 20) / 20).toFixed(2)},${(Math.round(f.longitude * 20) / 20).toFixed(2)}`;
    const title = rawName
      ? shortPlaceTitle(rawName)
      : `${f.latitude.toFixed(2)}, ${f.longitude.toFixed(2)}`;
    const existing = map.get(key);
    if (existing) {
      existing.sumLat += f.latitude;
      existing.sumLon += f.longitude;
      existing.items.push(f);
    } else {
      map.set(key, {
        title,
        fullName: rawName || title,
        sumLat: f.latitude,
        sumLon: f.longitude,
        items: [f],
      });
    }
  }

  return Array.from(map.entries())
    .sort((a, b) => b[1].items.length - a[1].items.length)
    .map(([key, v]) => ({
      key,
      title: v.title,
      fullName: v.fullName,
      lat: v.sumLat / v.items.length,
      lon: v.sumLon / v.items.length,
      cover: v.items[0],
      items: v.items,
    }));
}

function photoDate(f: FileRecord): Date | null {
  const iso = f.createdTime || f.modifiedTime;
  if (!iso) return null;
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? null : d;
}

export function sortPhotosChrono(files: FileRecord[]): FileRecord[] {
  return [...files].sort((a, b) => {
    const ta = photoDate(a)?.getTime() || 0;
    const tb = photoDate(b)?.getTime() || 0;
    return tb - ta;
  });
}

export function groupByYear(files: FileRecord[]): YearGroup[] {
  const sorted = sortPhotosChrono(files);
  const map = new Map<string, FileRecord[]>();
  for (const f of sorted) {
    const d = photoDate(f);
    const yr = d ? String(d.getFullYear()) : 'Undated';
    const arr = map.get(yr);
    if (arr) arr.push(f);
    else map.set(yr, [f]);
  }
  return Array.from(map.entries()).map(([year, items]) => ({
    year,
    count: items.length,
    covers: items.slice(0, 4),
    items,
  }));
}

export function groupByMonth(files: FileRecord[], yearFilter?: string | null): DateGroup[] {
  const sorted = sortPhotosChrono(files);
  const map = new Map<string, { label: string; items: FileRecord[] }>();
  for (const f of sorted) {
    const d = photoDate(f);
    const yr = d ? String(d.getFullYear()) : 'Undated';
    if (yearFilter && yr !== yearFilter) continue;
    const key = d
      ? `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`
      : '0000-00';
    const label = d
      ? d.toLocaleDateString('en-US', { month: 'long', year: 'numeric' })
      : 'Undated';
    const bucket = map.get(key);
    if (bucket) bucket.items.push(f);
    else map.set(key, { label, items: [f] });
  }
  return Array.from(map.entries()).map(([key, v]) => ({ key, ...v }));
}

export function groupByDay(files: FileRecord[]): DateGroup[] {
  const sorted = sortPhotosChrono(files);
  const now = new Date();
  const todayKey = `${now.getFullYear()}-${now.getMonth()}-${now.getDate()}`;
  const yest = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
  const yestKey = `${yest.getFullYear()}-${yest.getMonth()}-${yest.getDate()}`;

  const map = new Map<string, { label: string; items: FileRecord[] }>();
  for (const f of sorted) {
    const d = photoDate(f);
    const key = d
      ? `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
      : '0000-00-00';
    let label = 'Undated';
    if (d) {
      const cmp = `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
      if (cmp === todayKey) label = 'Today';
      else if (cmp === yestKey) label = 'Yesterday';
      else {
        label = d.toLocaleDateString('en-US', {
          weekday: 'short',
          day: 'numeric',
          month: 'short',
          year: 'numeric',
        });
      }
    }
    const bucket = map.get(key);
    if (bucket) bucket.items.push(f);
    else map.set(key, { label, items: [f] });
  }
  return Array.from(map.entries()).map(([key, v]) => ({ key, ...v }));
}

export const SCREENSHOT_RE = /(screenshot|screen.?shot|screen.?rec|tangkap|ss_|^img_\d+\.png$)/i;
const SOCIAL_RE = /(wa\d{4}|whatsapp|telegram|ig_|fb_img|snapchat|line_)/i;
const CAMERA_RE = /^(img_|dsc|pxl_|mvimg|vid_|dcim|dji_|gopr)/i;

export function isScreenshotName(name: string): boolean {
  return SCREENSHOT_RE.test(name);
}

export interface LivePhotoIndex {
  displayFiles: FileRecord[];
  liveVideoByPhotoId: Map<string, FileRecord>;
  companionVideoIds: Set<string>;
}

const LIVE_IMAGE_EXT = /\.(heic|heif|jpg|jpeg|png|dng)$/i;
const LIVE_VIDEO_EXT = /\.mov$/i;
const LIVE_VIDEO_MAX_BYTES = 35 * 1024 * 1024;

function fileStemLower(name: string): string {
  const dot = name.lastIndexOf('.');
  return (dot > 0 ? name.slice(0, dot) : name).trim().toLowerCase();
}

export function extractLivePhotoPairs(files: FileRecord[]): LivePhotoIndex {
  const imagesByKey = new Map<string, FileRecord[]>();
  const videosByKey = new Map<string, FileRecord[]>();

  for (const f of files) {
    if (f.isFolder) continue;
    const key = `${f.parentId || 'root'}::${fileStemLower(f.name)}`;
    if (f.fileType === 'image' && LIVE_IMAGE_EXT.test(f.name)) {
      const arr = imagesByKey.get(key);
      if (arr) arr.push(f);
      else imagesByKey.set(key, [f]);
    } else if (
      f.fileType === 'video' &&
      (LIVE_VIDEO_EXT.test(f.name) || f.mimeType === 'video/quicktime') &&
      (f.size === 0 || f.size <= LIVE_VIDEO_MAX_BYTES)
    ) {
      const arr = videosByKey.get(key);
      if (arr) arr.push(f);
      else videosByKey.set(key, [f]);
    }
  }

  const liveVideoByPhotoId = new Map<string, FileRecord>();
  const companionVideoIds = new Set<string>();

  for (const [key, vids] of videosByKey.entries()) {
    const imgs = imagesByKey.get(key);
    if (!imgs || imgs.length === 0) continue;
    const mov = vids.slice().sort((a, b) => a.size - b.size)[0];
    for (const img of imgs) {
      liveVideoByPhotoId.set(img.id, mov);
    }
    companionVideoIds.add(mov.id);
  }

  const displayFiles =
    companionVideoIds.size > 0 ? files.filter((f) => !companionVideoIds.has(f.id)) : files;

  return { displayFiles, liveVideoByPhotoId, companionVideoIds };
}

export function buildCategoryAlbums(
  files: FileRecord[],
  liveVideoByPhotoId?: Map<string, FileRecord>
): SmartAlbum[] {
  const sorted = sortPhotosChrono(files);
  const livePhotos = liveVideoByPhotoId
    ? sorted.filter((f) => liveVideoByPhotoId.has(f.id))
    : [];
  const videos = sorted.filter((f) => f.fileType === 'video');
  const screenshots = sorted.filter((f) => SCREENSHOT_RE.test(f.name));
  const favorites = sorted.filter((f) => f.starred);
  const social = sorted.filter((f) => SOCIAL_RE.test(f.name));
  const camera = sorted.filter((f) => !SCREENSHOT_RE.test(f.name) && !SOCIAL_RE.test(f.name) && CAMERA_RE.test(f.name));

  const defs: Array<{ id: string; title: string; items: FileRecord[] }> = [
    { id: 'cat-favorites', title: 'Favorites', items: favorites },
    { id: 'cat-live', title: 'Live Photos', items: livePhotos },
    { id: 'cat-videos', title: 'Videos', items: videos },
    { id: 'cat-screenshots', title: 'Screenshots', items: screenshots },
    { id: 'cat-camera', title: 'Camera', items: camera },
    { id: 'cat-social', title: 'WhatsApp & Social', items: social },
  ];

  return defs
    .filter((d) => d.items.length > 0)
    .map((d) => ({
      id: d.id,
      title: d.title,
      cover: d.items[0],
      items: d.items,
    }));
}

export function buildFolderAlbums(files: FileRecord[]): SmartAlbum[] {
  const sorted = sortPhotosChrono(files);
  const map = new Map<string, { name: string; items: FileRecord[] }>();
  for (const f of sorted) {
    const key = f.parentId || 'root';
    const name = f.parentName || 'My Drive';
    const bucket = map.get(key);
    if (bucket) bucket.items.push(f);
    else map.set(key, { name, items: [f] });
  }
  return Array.from(map.entries())
    .sort((a, b) => b[1].items.length - a[1].items.length)
    .map(([key, v]) => ({
      id: `fld-${key}`,
      title: v.name,
      cover: v.items[0],
      items: v.items,
    }));
}

export function buildTagAlbums(files: FileRecord[]): SmartAlbum[] {
  const sorted = sortPhotosChrono(files);
  const map = new Map<number, { name: string; color: string; items: FileRecord[] }>();
  for (const f of sorted) {
    if (!f.tags?.length) continue;
    for (const t of f.tags) {
      const bucket = map.get(t.id);
      if (bucket) bucket.items.push(f);
      else map.set(t.id, { name: t.name, color: t.color, items: [f] });
    }
  }
  return Array.from(map.entries())
    .sort((a, b) => b[1].items.length - a[1].items.length)
    .map(([id, v]) => ({
      id: `tag-${id}`,
      title: v.name,
      color: v.color,
      cover: v.items[0],
      items: v.items,
    }));
}
