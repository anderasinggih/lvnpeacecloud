import { lazy, memo, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Check,
  ChevronLeft,
  ChevronRight,
  Merge,
  Pencil,
  Play,
  RotateCcw,
  ScanFace,
  Square,
  Trash2,
} from 'lucide-react';
import { api } from '../../lib/api';
import { scanPhotosForFaces } from '../../lib/faceScanner';
import { formatBytes } from '../../lib/format';
import { hapticMedium, hapticTap } from '../../lib/haptics';
import type { FileRecord, PersonCluster } from '../../lib/types';
import { LivePhotoIcon } from '../../ui/LivePhotoIcon';
import { MediaThumb } from '../../ui/MediaThumb';
import { Modal } from '../../ui/Modal';
import { VirtualMediaGrid } from '../../ui/VirtualMediaGrid';
import { FaceAvatar } from './FaceAvatar';
import {
  buildCategoryAlbums,
  buildFolderAlbums,
  buildOnThisDay,
  buildTagAlbums,
  extractLivePhotoPairs,
  groupByDay,
  groupByMonth,
  groupByYear,
  isScreenshotName,
  type DateGroup,
  type SmartAlbum,
} from './photoGrouping';

const PlacesMap = lazy(() => import('./PlacesMap'));

type PhotoTab = 'years' | 'months' | 'days' | 'albums' | 'places' | 'people';
type MediaKindFilter = 'all' | 'image' | 'video';

interface PhotosViewProps {
  accountId: number;
  files: FileRecord[];
  loading: boolean;
  gridScale: number;
  selectMode: boolean;
  selectedIds: Set<string>;
  showPeople?: boolean;
  onSelect: (file: FileRecord, e: React.MouseEvent | null, openSheet: boolean) => void;
  onToggleSelect: (file: FileRecord) => void;
  onLongPressSelect: (file: FileRecord) => void;
  onBatchSelectChange: (ids: Set<string>) => void;
  onPreview: (file: FileRecord) => void;
  onContextMenu: (e: React.MouseEvent, file: FileRecord) => void;
  onToast: (msg: string) => void;
}

const PHOTO_GRID_SCALES: Record<number, { col: number; vw: number }> = {
  1: { col: 92, vw: 22 },
  2: { col: 118, vw: 29 },
  3: { col: 148, vw: 30 },
  4: { col: 196, vw: 44 },
  5: { col: 248, vw: 46 },
};

const TABS: Array<{ id: PhotoTab; label: string }> = [
  { id: 'years', label: 'Years' },
  { id: 'months', label: 'Months' },
  { id: 'days', label: 'Days' },
  { id: 'albums', label: 'Albums' },
  { id: 'places', label: 'Places' },
  { id: 'people', label: 'People' },
];

interface PhotoTileProps {
  accountId: number;
  file: FileRecord;
  isLive?: boolean;
  selected: boolean;
  selectMode: boolean;
  onTileClick: (f: FileRecord, e: React.MouseEvent) => void;
  onTileDoubleClick: (f: FileRecord) => void;
  onTileContextMenu: (e: React.MouseEvent, f: FileRecord) => void;
  onTileTouchStart: (e: React.TouchEvent, f: FileRecord) => void;
  onTileTouchMove: (e: React.TouchEvent) => void;
  onTileTouchEnd: () => void;
}

const PhotoTile = memo(function PhotoTile({
  accountId,
  file,
  isLive = false,
  selected,
  selectMode,
  onTileClick,
  onTileDoubleClick,
  onTileContextMenu,
  onTileTouchStart,
  onTileTouchMove,
  onTileTouchEnd,
}: PhotoTileProps) {
  return (
    <div
      data-file-id={file.id}
      data-selected={selected}
      onTouchStart={(e) => onTileTouchStart(e, file)}
      onTouchMove={onTileTouchMove}
      onTouchEnd={onTileTouchEnd}
      onTouchCancel={onTileTouchEnd}
      onClick={(e) => onTileClick(file, e)}
      onDoubleClick={() => onTileDoubleClick(file)}
      onContextMenu={(e) => onTileContextMenu(e, file)}
      className="photo-tile group bg-zinc-900"
    >
      <MediaThumb accountId={accountId} file={file} className="photo-img" iconSize={28} />

      {file.fileType === 'video' ? (
        <div className="absolute bottom-1.5 left-1.5 pointer-events-none">
          <span className="h-5 px-1.5 rounded-full bg-black/60 backdrop-blur-xs text-white inline-flex items-center gap-1 text-[10px] font-medium">
            <Play size={9} fill="currentColor" />
            <span>Video</span>
          </span>
        </div>
      ) : isLive ? (
        <div className="absolute bottom-1.5 left-1.5 pointer-events-none">
          <span className="h-5 px-1.5 rounded-full bg-black/55 backdrop-blur-xs text-white inline-flex items-center gap-1 text-[9.5px] font-semibold tracking-[0.02em]">
            <LivePhotoIcon size={11} />
            <span>LIVE</span>
          </span>
        </div>
      ) : null}

      {selectMode && (
        <div className="absolute top-2 left-2 z-10 pointer-events-none">
          <span
            style={
              selected
                ? { background: 'var(--primary)', borderColor: 'var(--primary)', color: '#ffffff' }
                : { background: 'rgba(0,0,0,0.35)', borderColor: 'rgba(255,255,255,0.85)' }
            }
            className="w-5 h-5 rounded-full border-[1.5px] inline-flex items-center justify-center"
          >
            {selected && <Check size={12} strokeWidth={3} />}
          </span>
        </div>
      )}

      {file.starred && (
        <div className="absolute top-2 right-2 pointer-events-none">
          <span className="w-5 h-5 rounded-full bg-black/45 text-amber-400 flex items-center justify-center text-[11px]">
            ★
          </span>
        </div>
      )}

      <div className="photo-scrim absolute inset-x-0 bottom-0 px-2 pt-7 pb-1.5 text-white opacity-0 group-hover:opacity-100 transition-opacity duration-150 pointer-events-none">
        <div className="text-[11px] font-medium truncate">{file.name}</div>
        <div className="mono text-[10px] text-white/75">{formatBytes(file.size)}</div>
      </div>
    </div>
  );
});

export function PhotosView({
  accountId,
  files,
  loading,
  gridScale,
  selectMode,
  selectedIds,
  showPeople = true,
  onSelect,
  onToggleSelect,
  onLongPressSelect,
  onBatchSelectChange,
  onPreview,
  onContextMenu,
  onToast,
}: PhotosViewProps) {
  const qc = useQueryClient();
  const [tab, setTab] = useState<PhotoTab>('months');
  const [mediaFilter, setMediaFilter] = useState<MediaKindFilter>('all');
  const [selectedYear, setSelectedYear] = useState<string | null>(null);
  const [activeAlbum, setActiveAlbum] = useState<SmartAlbum | null>(null);
  const [activeCollection, setActiveCollection] = useState<{
    backLabel: string;
    title: string;
    subtitle: string;
    items: FileRecord[];
  } | null>(null);
  const [activePersonId, setActivePersonId] = useState<number | null>(null);

  const [scanning, setScanning] = useState(false);
  const [scanStatus, setScanStatus] = useState('');
  const [scanProgress, setScanProgress] = useState<{ done: number; total: number } | null>(null);
  const scanAbortRef = useRef<AbortController | null>(null);

  const [editingName, setEditingName] = useState(false);
  const [nameDraft, setNameDraft] = useState('');
  const [merging, setMerging] = useState(false);
  const [comparingPair, setComparingPair] = useState<{
    personA: PersonCluster;
    personB: PersonCluster;
  } | null>(null);
  const [pairBusy, setPairBusy] = useState(false);

  const gridRef = useRef<HTMLDivElement>(null);
  const longPressTimer = useRef<number | undefined>(undefined);
  const longPressTriggered = useRef(false);
  const touchStartPos = useRef<{ x: number; y: number } | null>(null);
  const dragSelectJustEnded = useRef(false);
  const selectedIdsRef = useRef(selectedIds);
  selectedIdsRef.current = selectedIds;
  const selectModeRef = useRef(selectMode);
  selectModeRef.current = selectMode;
  const onBatchSelectRef = useRef(onBatchSelectChange);
  onBatchSelectRef.current = onBatchSelectChange;
  const onSelectRef = useRef(onSelect);
  onSelectRef.current = onSelect;
  const onToggleSelectRef = useRef(onToggleSelect);
  onToggleSelectRef.current = onToggleSelect;
  const onLongPressRef = useRef(onLongPressSelect);
  onLongPressRef.current = onLongPressSelect;
  const onPreviewRef = useRef(onPreview);
  onPreviewRef.current = onPreview;
  const onContextMenuRef = useRef(onContextMenu);
  onContextMenuRef.current = onContextMenu;

  const peopleQuery = useQuery({
    queryKey: ['people', accountId],
    queryFn: () => api.listPeople(accountId),
    enabled: showPeople && accountId > 0 && tab === 'people',
    staleTime: 20_000,
  });

  useEffect(() => {
    return () => {
      scanAbortRef.current?.abort();
    };
  }, []);

  const { displayFiles, liveVideoByPhotoId } = useMemo(() => extractLivePhotoPairs(files), [files]);

  const fileById = useMemo(() => {
    const m = new Map<string, FileRecord>();
    for (const f of displayFiles) m.set(f.id, f);
    return m;
  }, [displayFiles]);

  const filteredMedia = useMemo(() => {
    if (mediaFilter === 'all') return displayFiles;
    return displayFiles.filter((f) => f.fileType === mediaFilter);
  }, [displayFiles, mediaFilter]);

  const videoCount = useMemo(
    () => displayFiles.reduce((n, f) => (f.fileType === 'video' ? n + 1 : n), 0),
    [displayFiles]
  );

  const onThisDay = useMemo(() => buildOnThisDay(displayFiles), [displayFiles]);

  const yearGroups = useMemo(() => (tab === 'years' ? groupByYear(filteredMedia) : []), [tab, filteredMedia]);
  const monthGroups = useMemo(
    () => (tab === 'months' ? groupByMonth(filteredMedia, selectedYear) : []),
    [tab, filteredMedia, selectedYear]
  );
  const dayGroups = useMemo(() => (tab === 'days' ? groupByDay(filteredMedia) : []), [tab, filteredMedia]);
  const categoryAlbums = useMemo(
    () => (tab === 'albums' && !activeAlbum ? buildCategoryAlbums(displayFiles, liveVideoByPhotoId) : []),
    [tab, activeAlbum, displayFiles, liveVideoByPhotoId]
  );
  const folderAlbums = useMemo(
    () => (tab === 'albums' && !activeAlbum ? buildFolderAlbums(displayFiles) : []),
    [tab, activeAlbum, displayFiles]
  );
  const tagAlbums = useMemo(
    () => (tab === 'albums' && !activeAlbum ? buildTagAlbums(displayFiles) : []),
    [tab, activeAlbum, displayFiles]
  );

  const people: PersonCluster[] = peopleQuery.data?.people || [];
  const peopleById = useMemo(() => {
    const m = new Map<number, PersonCluster>();
    for (const p of people) m.set(p.id, p);
    return m;
  }, [people]);
  const validSuggestions = useMemo(() => {
    return (peopleQuery.data?.suggestions || [])
      .map((s) => ({
        ...s,
        personA: peopleById.get(s.clusterA),
        personB: peopleById.get(s.clusterB),
      }))
      .filter((s): s is typeof s & { personA: PersonCluster; personB: PersonCluster } =>
        Boolean(s.personA && s.personB)
      );
  }, [peopleQuery.data?.suggestions, peopleById]);
  const scannedSet = useMemo(
    () => new Set(peopleQuery.data?.scannedFileIds || []),
    [peopleQuery.data?.scannedFileIds]
  );
  const activePerson = useMemo(
    () => (activePersonId ? people.find((p) => p.id === activePersonId) || null : null),
    [people, activePersonId]
  );

  const activePersonPhotos = useMemo(() => {
    if (!activePerson) return [];
    return activePerson.fileIds
      .map((id) => fileById.get(id))
      .filter((f): f is FileRecord => Boolean(f));
  }, [activePerson, fileById]);

  const scannablePhotos = useMemo(
    () => (tab === 'people' ? files.filter((f) => f.fileType === 'image' && !isScreenshotName(f.name)) : []),
    [tab, files]
  );
  const unscannedPhotos = useMemo(
    () => scannablePhotos.filter((f) => !scannedSet.has(f.id)),
    [scannablePhotos, scannedSet]
  );

  const visibleGridIds = useMemo(() => {
    if (activeCollection) return activeCollection.items.map((f) => f.id);
    if (tab === 'months') return monthGroups.flatMap((g) => g.items.map((f) => f.id));
    if (tab === 'days') return dayGroups.flatMap((g) => g.items.map((f) => f.id));
    if (tab === 'albums' && activeAlbum) return activeAlbum.items.map((f) => f.id);
    if (tab === 'people' && activePerson) return activePersonPhotos.map((f) => f.id);
    return [];
  }, [activeCollection, tab, monthGroups, dayGroups, activeAlbum, activePerson, activePersonPhotos]);

  const visibleIdsRef = useRef<string[]>(visibleGridIds);
  visibleIdsRef.current = visibleGridIds;

  useEffect(() => {
    const container = gridRef.current;
    if (!selectMode || !container) return;

    let active = false;
    let axis: 'select' | 'scroll' | null = null;
    let startX = 0;
    let startY = 0;
    let anchorIdx = -1;
    let lastEndIdx = -1;
    let targetSelected = true;
    let baseIds = new Set<string>();
    let lastClientX = 0;
    let lastClientY = 0;
    let scrollRaf = 0;

    const findItemIdxAt = (x: number, y: number): number => {
      const el = document.elementFromPoint(x, y)?.closest<HTMLElement>('[data-file-id]');
      const id = el?.dataset.fileId;
      if (!id) return -1;
      return visibleIdsRef.current.indexOf(id);
    };

    const applyRange = (endIdx: number) => {
      if (anchorIdx < 0 || endIdx < 0 || endIdx === lastEndIdx) return;
      lastEndIdx = endIdx;
      const ids = visibleIdsRef.current;
      const next = new Set(baseIds);
      const from = Math.min(anchorIdx, endIdx);
      const to = Math.max(anchorIdx, endIdx);
      for (let i = from; i <= to; i++) {
        if (targetSelected) next.add(ids[i]);
        else next.delete(ids[i]);
      }
      onBatchSelectRef.current(next);
      hapticTap();
    };

    const stopAutoScroll = () => {
      if (scrollRaf) {
        cancelAnimationFrame(scrollRaf);
        scrollRaf = 0;
      }
    };

    const tickAutoScroll = () => {
      if (axis !== 'select') {
        scrollRaf = 0;
        return;
      }
      const vh = window.innerHeight;
      let delta = 0;
      if (lastClientY < 88) delta = -Math.max(4, Math.round((88 - lastClientY) * 0.24));
      else if (lastClientY > vh - 120) delta = Math.max(4, Math.round((lastClientY - (vh - 120)) * 0.24));
      if (delta !== 0) {
        window.scrollBy(0, delta);
        const idx = findItemIdxAt(lastClientX, lastClientY);
        if (idx !== -1) applyRange(idx);
      }
      scrollRaf = requestAnimationFrame(tickAutoScroll);
    };

    const onStart = (e: TouchEvent) => {
      if (e.touches.length !== 1) return;
      const t = e.touches[0];
      const idx = findItemIdxAt(t.clientX, t.clientY);
      if (idx === -1) return;
      active = true;
      axis = null;
      startX = t.clientX;
      startY = t.clientY;
      lastClientX = t.clientX;
      lastClientY = t.clientY;
      anchorIdx = idx;
      lastEndIdx = -1;
      baseIds = new Set(selectedIdsRef.current);
      targetSelected = !baseIds.has(visibleIdsRef.current[idx]);
    };

    const onMove = (e: TouchEvent) => {
      if (!active || e.touches.length !== 1) return;
      const t = e.touches[0];
      lastClientX = t.clientX;
      lastClientY = t.clientY;
      const dx = t.clientX - startX;
      const dy = t.clientY - startY;

      if (!axis) {
        if (Math.abs(dx) < 10 && Math.abs(dy) < 10) return;
        if (Math.abs(dy) > Math.abs(dx) * 1.15) {
          axis = 'scroll';
          active = false;
          return;
        }
        axis = 'select';
        applyRange(anchorIdx);
        scrollRaf = requestAnimationFrame(tickAutoScroll);
      }

      if (axis === 'select') {
        if (e.cancelable) e.preventDefault();
        const idx = findItemIdxAt(t.clientX, t.clientY);
        if (idx !== -1) applyRange(idx);
      }
    };

    const onEnd = () => {
      if (axis === 'select') {
        dragSelectJustEnded.current = true;
        window.setTimeout(() => {
          dragSelectJustEnded.current = false;
        }, 320);
      }
      active = false;
      axis = null;
      anchorIdx = -1;
      lastEndIdx = -1;
      stopAutoScroll();
    };

    container.addEventListener('touchstart', onStart, { passive: true });
    container.addEventListener('touchmove', onMove, { passive: false });
    container.addEventListener('touchend', onEnd, { passive: true });
    container.addEventListener('touchcancel', onEnd, { passive: true });
    return () => {
      stopAutoScroll();
      container.removeEventListener('touchstart', onStart);
      container.removeEventListener('touchmove', onMove);
      container.removeEventListener('touchend', onEnd);
      container.removeEventListener('touchcancel', onEnd);
    };
  }, [selectMode, tab, activeAlbum, activeCollection, activePersonId]);

  const handleTileTouchStart = useCallback((e: React.TouchEvent, f: FileRecord) => {
    if (selectModeRef.current || window.innerWidth >= 1024 || e.touches.length !== 1) return;
    longPressTriggered.current = false;
    const t = e.touches[0];
    touchStartPos.current = { x: t.clientX, y: t.clientY };
    window.clearTimeout(longPressTimer.current);
    longPressTimer.current = window.setTimeout(() => {
      longPressTriggered.current = true;
      hapticMedium();
      onLongPressRef.current(f);
    }, 400);
  }, []);

  const handleTileTouchMove = useCallback((e: React.TouchEvent) => {
    if (!touchStartPos.current || e.touches.length !== 1) return;
    const t = e.touches[0];
    if (
      Math.abs(t.clientX - touchStartPos.current.x) > 8 ||
      Math.abs(t.clientY - touchStartPos.current.y) > 8
    ) {
      window.clearTimeout(longPressTimer.current);
    }
  }, []);

  const handleTileTouchEnd = useCallback(() => {
    window.clearTimeout(longPressTimer.current);
    touchStartPos.current = null;
  }, []);

  const handleTileClick = useCallback((f: FileRecord, e: React.MouseEvent) => {
    e.stopPropagation();
    if (longPressTriggered.current || dragSelectJustEnded.current) {
      longPressTriggered.current = false;
      return;
    }
    if (selectModeRef.current) {
      hapticTap();
      onToggleSelectRef.current(f);
      return;
    }
    if (window.innerWidth < 1024) {
      hapticTap();
      onSelectRef.current(f, e, true);
      return;
    }
    onSelectRef.current(f, e, false);
  }, []);

  const handleTileDoubleClick = useCallback((f: FileRecord) => {
    onPreviewRef.current(f);
  }, []);

  const handleTileContextMenu = useCallback((e: React.MouseEvent, f: FileRecord) => {
    if (window.innerWidth < 1024) {
      e.preventDefault();
      return;
    }
    onContextMenuRef.current(e, f);
  }, []);

  async function handleStartScan(maxCount?: number) {
    if (scanning || unscannedPhotos.length === 0) return;
    const queue = maxCount ? unscannedPhotos.slice(0, maxCount) : unscannedPhotos;
    const controller = new AbortController();
    scanAbortRef.current = controller;
    setScanning(true);
    setScanProgress({ done: 0, total: queue.length });
    try {
      const res = await scanPhotosForFaces({
        accountId,
        photos: queue,
        signal: controller.signal,
        onStatus: setScanStatus,
        onProgress: (done, total) => setScanProgress({ done, total }),
        onBatchSaved: () => {
          void qc.invalidateQueries({ queryKey: ['people', accountId] });
        },
      });
      void qc.invalidateQueries({ queryKey: ['people', accountId] });
      if (!controller.signal.aborted) {
        onToast(`Scanned ${res.scanned} photos · ${res.facesFound} faces grouped`);
      }
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Face scan failed');
    } finally {
      setScanning(false);
      setScanStatus('');
      setScanProgress(null);
      scanAbortRef.current = null;
    }
  }

  function handleStopScan() {
    scanAbortRef.current?.abort();
    setScanning(false);
    onToast('Scan paused — progress saved');
  }

  async function handleRenamePerson(e: React.FormEvent) {
    e.preventDefault();
    if (!activePerson) return;
    try {
      await api.renamePerson(accountId, activePerson.id, nameDraft.trim());
      setEditingName(false);
      void qc.invalidateQueries({ queryKey: ['people', accountId] });
      onToast('Person renamed');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Rename failed');
    }
  }

  async function handleMergeInto(targetId: number) {
    if (!activePerson || activePerson.id === targetId) return;
    try {
      await api.mergePeople(accountId, activePerson.id, targetId);
      setMerging(false);
      setActivePersonId(targetId);
      void qc.invalidateQueries({ queryKey: ['people', accountId] });
      onToast('Merged people');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Merge failed');
    }
  }

  async function handleDeletePerson() {
    if (!activePerson) return;
    try {
      await api.deletePerson(accountId, activePerson.id);
      setActivePersonId(null);
      void qc.invalidateQueries({ queryKey: ['people', accountId] });
      onToast('Removed person');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Remove failed');
    }
  }

  async function handleConfirmSamePerson(personA: PersonCluster, personB: PersonCluster) {
    setPairBusy(true);
    try {
      const target =
        personA.name && !personB.name
          ? personA
          : personB.name && !personA.name
            ? personB
            : personA.photoCount >= personB.photoCount
              ? personA
              : personB;
      const source = target.id === personA.id ? personB : personA;
      await api.mergePeople(accountId, source.id, target.id);
      void qc.invalidateQueries({ queryKey: ['people', accountId] });
      onToast(target.name ? `Merged into ${target.name}` : 'Merged as same person');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Merge failed');
    } finally {
      setPairBusy(false);
    }
  }

  async function handleDismissSamePerson(clusterA: number, clusterB: number) {
    setPairBusy(true);
    try {
      await api.dismissPersonPair(accountId, clusterA, clusterB);
      void qc.invalidateQueries({ queryKey: ['people', accountId] });
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Action failed');
    } finally {
      setPairBusy(false);
    }
  }

  async function handleResetScan() {
    try {
      await api.resetFaceScan(accountId);
      setActivePersonId(null);
      void qc.invalidateQueries({ queryKey: ['people', accountId] });
      onToast('Face index cleared');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Reset failed');
    }
  }

  const scale = PHOTO_GRID_SCALES[gridScale] || PHOTO_GRID_SCALES[3];

  const renderSingleTile = useCallback(
    (f: FileRecord) => (
      <PhotoTile
        key={f.id}
        accountId={accountId}
        file={f}
        isLive={liveVideoByPhotoId.has(f.id)}
        selected={selectedIds.has(f.id)}
        selectMode={selectMode}
        onTileClick={handleTileClick}
        onTileDoubleClick={handleTileDoubleClick}
        onTileContextMenu={handleTileContextMenu}
        onTileTouchStart={handleTileTouchStart}
        onTileTouchMove={handleTileTouchMove}
        onTileTouchEnd={handleTileTouchEnd}
      />
    ),
    [
      accountId,
      liveVideoByPhotoId,
      selectedIds,
      selectMode,
      handleTileClick,
      handleTileDoubleClick,
      handleTileContextMenu,
      handleTileTouchStart,
      handleTileTouchMove,
      handleTileTouchEnd,
    ]
  );

  const renderDateGroups = (groups: DateGroup[]) => (
    <div ref={gridRef} className="select-none">
      <VirtualMediaGrid
        sections={groups.map((g) => ({ key: g.key, label: g.label, count: g.items.length, items: g.items }))}
        colPx={scale.col}
        vwPct={scale.vw}
        renderTile={renderSingleTile}
      />
    </div>
  );

  const renderAlbumGrid = (title: string, albums: SmartAlbum[]) => {
    if (albums.length === 0) return null;
    return (
      <section className="space-y-2.5">
        <div className="px-0.5 text-xs font-medium" style={{ color: 'var(--ink-3)' }}>
          {title}
        </div>
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-3">
          {albums.map((alb) => (
            <button
              key={alb.id}
              type="button"
              onClick={() => {
                hapticTap();
                setActiveAlbum(alb);
              }}
              className="text-left group space-y-1.5 cursor-pointer active:scale-[0.98] transition-transform"
            >
              <div className="relative aspect-square rounded-2xl overflow-hidden bg-zinc-900 b-all">
                <MediaThumb
                  accountId={accountId}
                  file={alb.cover}
                  thumbSize="lg"
                  deferMs={0}
                  className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
                  iconSize={28}
                />
                {alb.color && (
                  <span
                    className="absolute top-2.5 left-2.5 w-3 h-3 rounded-full ring-2 ring-white/80"
                    style={{ background: alb.color }}
                  />
                )}
              </div>
              <div className="px-0.5 min-w-0">
                <div className="text-[13px] font-medium truncate">{alb.title}</div>
                <div className="mono text-[11px]" style={{ color: 'var(--ink-3)' }}>
                  {alb.items.length} {alb.items.length === 1 ? 'item' : 'items'}
                </div>
              </div>
            </button>
          ))}
        </div>
      </section>
    );
  };

  if (loading && files.length === 0) {
    return (
      <div className="space-y-4">
        <div className="h-9 w-72 max-w-full rounded-full skeleton-shimmer" />
        <div
          className="grid gap-1.5 sm:gap-2"
          style={{ gridTemplateColumns: `repeat(auto-fill, minmax(min(${scale.col}px, ${scale.vw}vw), 1fr))` }}
        >
          {Array.from({ length: 12 }).map((_, i) => (
            <div key={i} className="aspect-square rounded-xl skeleton-shimmer" />
          ))}
        </div>
      </div>
    );
  }

  if (files.length === 0) {
    return (
      <div style={{ color: 'var(--ink-3)' }} className="py-28 px-6 text-center space-y-1.5">
        <div className="text-[15px] font-semibold tracking-[-0.01em]" style={{ color: 'var(--ink-2)' }}>
          No Photos
        </div>
        <div className="text-xs max-w-[260px] mx-auto leading-relaxed">
          Upload photos or videos to see them organized by year, month, albums, and people.
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-4 pb-4">
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <div
          style={{ background: 'var(--card)', borderColor: 'var(--border)' }}
          className="inline-flex items-center p-1 rounded-full border max-w-full overflow-x-auto no-scrollbar"
        >
          {(showPeople ? TABS : TABS.filter((t) => t.id !== 'people')).map((t) => {
            const active = tab === t.id;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => {
                  hapticTap();
                  setTab(t.id);
                  if (t.id !== 'months') setSelectedYear(null);
                  setActiveAlbum(null);
                  setActiveCollection(null);
                  setActivePersonId(null);
                  setEditingName(false);
                  setMerging(false);
                }}
                style={
                  active
                    ? { background: 'var(--primary)', color: 'var(--primary-ink)' }
                    : { color: 'var(--ink-2)' }
                }
                className="px-3.5 py-1.5 rounded-full text-xs font-medium whitespace-nowrap transition-colors cursor-pointer"
              >
                {t.label}
              </button>
            );
          })}
        </div>

        {(tab === 'years' || tab === 'months' || tab === 'days') && videoCount > 0 ? (
          <div
            style={{ background: 'var(--card)', borderColor: 'var(--border)' }}
            className="inline-flex items-center p-0.5 rounded-full border shrink-0"
          >
            {(
              [
                ['all', 'All'],
                ['image', 'Photos'],
                ['video', `Videos (${videoCount})`],
              ] as Array<[MediaKindFilter, string]>
            ).map(([key, label]) => {
              const active = mediaFilter === key;
              return (
                <button
                  key={key}
                  type="button"
                  onClick={() => {
                    hapticTap();
                    setMediaFilter(key);
                  }}
                  style={
                    active
                      ? { background: 'var(--surface)', color: 'var(--ink)' }
                      : { color: 'var(--ink-3)' }
                  }
                  className="px-2.5 py-1 rounded-full text-[11px] font-medium whitespace-nowrap cursor-pointer transition-colors"
                >
                  {label}
                </button>
              );
            })}
          </div>
        ) : (
          <span className="mono text-[11px] px-1 hidden sm:inline" style={{ color: 'var(--ink-3)' }}>
            {displayFiles.length.toLocaleString()} items
          </span>
        )}
      </div>

      {activeCollection ? (
        <div className="space-y-3">
          <div className="flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => {
                hapticTap();
                setActiveCollection(null);
              }}
              style={{ color: 'var(--primary)' }}
              className="inline-flex items-center gap-1 text-xs font-medium cursor-pointer"
            >
              <ChevronLeft size={14} />
              <span>{activeCollection.backLabel}</span>
            </button>
            <span className="text-xs font-semibold truncate">{activeCollection.title}</span>
            <span className="mono text-[11px] shrink-0" style={{ color: 'var(--ink-3)' }}>
              {activeCollection.subtitle}
            </span>
          </div>
          <div ref={gridRef} className="select-none">
            <VirtualMediaGrid
              sections={[{ key: activeCollection.title, items: activeCollection.items }]}
              colPx={scale.col}
              vwPct={scale.vw}
              renderTile={renderSingleTile}
            />
          </div>
        </div>
      ) : (
        <>
          {(tab === 'months' || tab === 'days') && !selectedYear && onThisDay && (
            <button
              type="button"
              onClick={() => {
                hapticTap();
                setActiveCollection({
                  backLabel: tab === 'months' ? 'Months' : 'Days',
                  title: `On This Day · ${onThisDay.dateLabel}`,
                  subtitle: `${onThisDay.yearsLabel} · ${onThisDay.items.length}`,
                  items: onThisDay.items,
                });
              }}
              style={{ background: 'var(--card)' }}
              className="w-full rounded-2xl b-all p-2.5 pr-3.5 flex items-center justify-between gap-3 text-left cursor-pointer active:scale-[0.99] transition-transform hover:bg-[var(--hover)]"
            >
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-12 h-12 rounded-xl overflow-hidden bg-zinc-900 shrink-0">
                  <MediaThumb
                    accountId={accountId}
                    file={onThisDay.cover}
                    thumbSize="sm"
                    deferMs={0}
                    className="w-full h-full object-cover"
                    iconSize={20}
                  />
                </div>
                <div className="min-w-0">
                  <div className="text-[13px] font-semibold leading-tight truncate">
                    On This Day
                  </div>
                  <div className="text-xs truncate mt-0.5" style={{ color: 'var(--ink-3)' }}>
                    {onThisDay.yearsLabel} · {onThisDay.dateLabel} · {onThisDay.items.length}{' '}
                    {onThisDay.items.length === 1 ? 'item' : 'items'}
                  </div>
                </div>
              </div>
              <ChevronRight size={15} style={{ color: 'var(--ink-3)' }} className="shrink-0" />
            </button>
          )}

          {tab === 'years' && (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5">
          {yearGroups.map((yg) => (
            <button
              key={yg.year}
              type="button"
              onClick={() => {
                hapticTap();
                setSelectedYear(yg.year);
                setTab('months');
              }}
              className="relative h-48 sm:h-56 rounded-2xl overflow-hidden b-all text-left group cursor-pointer active:scale-[0.98] transition-transform bg-zinc-900"
            >
              <MediaThumb
                accountId={accountId}
                file={yg.covers[0]}
                thumbSize="lg"
                deferMs={0}
                className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-500"
                iconSize={36}
              />
              <div className="photo-scrim absolute inset-0" />
              <div className="absolute inset-x-4 bottom-3.5 flex items-end justify-between text-white">
                <div>
                  <div className="text-2xl font-bold tracking-tight leading-none">{yg.year}</div>
                  <div className="text-xs text-white/80 mono mt-1">
                    {yg.count.toLocaleString()} {yg.count === 1 ? 'item' : 'items'}
                  </div>
                </div>
              </div>
            </button>
          ))}
        </div>
      )}

      {tab === 'months' && (
        <div className="space-y-3">
          {selectedYear && (
            <button
              type="button"
              onClick={() => {
                hapticTap();
                setSelectedYear(null);
                setTab('years');
              }}
              style={{ color: 'var(--primary)' }}
              className="inline-flex items-center gap-1 text-xs font-medium cursor-pointer"
            >
              <ChevronLeft size={14} />
              <span>All Years · {selectedYear}</span>
            </button>
          )}
          {renderDateGroups(monthGroups)}
        </div>
      )}

      {tab === 'days' && renderDateGroups(dayGroups)}

      {tab === 'albums' &&
        (activeAlbum ? (
          <div className="space-y-3">
            <div className="flex items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => {
                  hapticTap();
                  setActiveAlbum(null);
                }}
                style={{ color: 'var(--primary)' }}
                className="inline-flex items-center gap-1 text-xs font-medium cursor-pointer"
              >
                <ChevronLeft size={14} />
                <span>Albums</span>
              </button>
              <span className="text-xs font-semibold truncate">{activeAlbum.title}</span>
              <span className="mono text-[11px]" style={{ color: 'var(--ink-3)' }}>
                {activeAlbum.items.length}
              </span>
            </div>
            <div ref={gridRef} className="select-none">
              <VirtualMediaGrid
                sections={[{ key: activeAlbum.id, items: activeAlbum.items }]}
                colPx={scale.col}
                vwPct={scale.vw}
                renderTile={renderSingleTile}
              />
            </div>
          </div>
        ) : (
          <div className="space-y-6">
            {renderAlbumGrid('Categories', categoryAlbums)}
            {renderAlbumGrid('Folders', folderAlbums)}
            {renderAlbumGrid('Tags', tagAlbums)}
          </div>
        ))}

      {tab === 'places' && (
        <Suspense
          fallback={<div className="h-[300px] sm:h-[380px] rounded-2xl skeleton-shimmer" />}
        >
          <PlacesMap
            accountId={accountId}
            files={displayFiles}
            onOpenPlace={(title, subtitle, items) =>
              setActiveCollection({
                backLabel: 'Places',
                title,
                subtitle,
                items,
              })
            }
          />
        </Suspense>
      )}

      {tab === 'people' && (
        <div className="space-y-4">
          {!activePerson && (
            <div
              style={{ background: 'var(--card)' }}
              className="rounded-2xl b-all px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
            >
              <div className="min-w-0 space-y-0.5">
                <div className="text-[13px] font-semibold">People &amp; Faces</div>
                <div className="text-xs" style={{ color: 'var(--ink-3)' }}>
                  {scanning && scanProgress
                    ? `${scanStatus} (${scanProgress.done} / ${scanProgress.total})`
                    : `${scannedSet.size.toLocaleString()} of ${scannablePhotos.length.toLocaleString()} photos scanned on device`}
                </div>
                {scanning && scanProgress && scanProgress.total > 0 && (
                  <div className="w-full max-w-xs h-1 rounded-full overflow-hidden mt-1.5" style={{ background: 'var(--surface)' }}>
                    <div
                      className="h-full rounded-full transition-all"
                      style={{
                        width: `${Math.max(4, Math.round((scanProgress.done / scanProgress.total) * 100))}%`,
                        background: 'var(--primary)',
                      }}
                    />
                  </div>
                )}
              </div>

              <div className="flex items-center gap-2 shrink-0">
                {scanning ? (
                  <button
                    type="button"
                    onClick={handleStopScan}
                    style={{ background: 'var(--surface)', color: 'var(--error)' }}
                    className="h-8.5 px-3.5 rounded-full text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <Square size={11} fill="currentColor" />
                    <span>Stop</span>
                  </button>
                ) : (
                  <>
                    {unscannedPhotos.length > 0 && (
                      <button
                        type="button"
                        onClick={() => void handleStartScan(50)}
                        style={{ background: 'var(--primary)', color: 'var(--primary-ink)' }}
                        className="h-8.5 px-3.5 rounded-full text-xs font-medium inline-flex items-center gap-1.5 hover:brightness-95 cursor-pointer"
                      >
                        <ScanFace size={14} />
                        <span>
                          {unscannedPhotos.length <= 50
                            ? `Scan ${unscannedPhotos.length}`
                            : 'Scan 50 Newest'}
                        </span>
                      </button>
                    )}
                    {unscannedPhotos.length > 50 && (
                      <button
                        type="button"
                        onClick={() => void handleStartScan()}
                        style={{ background: 'var(--surface)', color: 'var(--ink)' }}
                        className="h-8.5 px-3 rounded-full text-xs font-medium cursor-pointer"
                      >
                        All ({unscannedPhotos.length})
                      </button>
                    )}
                    {scannedSet.size > 0 && (
                      <button
                        type="button"
                        title="Clear & rescan all faces"
                        onClick={() => void handleResetScan()}
                        style={{ background: 'var(--surface)', color: 'var(--ink-2)' }}
                        className="h-8.5 px-3 rounded-full text-xs font-medium inline-flex items-center gap-1 cursor-pointer"
                      >
                        <RotateCcw size={12} />
                        <span>Reset</span>
                      </button>
                    )}
                  </>
                )}
              </div>
            </div>
          )}

          {!activePerson && validSuggestions.length > 0 && (
            <div
              style={{ background: 'var(--card)' }}
              className="rounded-2xl b-all px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
            >
              <button
                type="button"
                onClick={() => {
                  hapticTap();
                  setComparingPair({
                    personA: validSuggestions[0].personA,
                    personB: validSuggestions[0].personB,
                  });
                }}
                className="flex items-center gap-3 min-w-0 text-left cursor-pointer active:opacity-80"
              >
                <div className="flex items-center gap-1.5 shrink-0">
                  <FaceAvatar
                    accountId={accountId}
                    fileId={validSuggestions[0].personA.coverFileId}
                    faceBox={validSuggestions[0].personA.faceBox}
                    size={52}
                  />
                  <FaceAvatar
                    accountId={accountId}
                    fileId={validSuggestions[0].personB.coverFileId}
                    faceBox={validSuggestions[0].personB.faceBox}
                    size={52}
                  />
                </div>
                <div className="min-w-0">
                  <div className="text-[13px] font-semibold leading-tight">
                    Same person?
                    {validSuggestions.length > 1 && (
                      <span className="mono font-normal text-[11px] ml-1.5" style={{ color: 'var(--ink-3)' }}>
                        1 of {validSuggestions.length}
                      </span>
                    )}
                  </div>
                  <div className="text-xs truncate mt-0.5" style={{ color: 'var(--primary)' }}>
                    Tap faces to compare photos
                  </div>
                </div>
              </button>

              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  disabled={pairBusy}
                  onClick={() => {
                    hapticTap();
                    void handleDismissSamePerson(
                      validSuggestions[0].clusterA,
                      validSuggestions[0].clusterB
                    );
                  }}
                  style={{ background: 'var(--surface)', color: 'var(--ink)' }}
                  className="flex-1 sm:flex-initial h-8.5 px-4 rounded-full text-xs font-medium disabled:opacity-50 cursor-pointer"
                >
                  No
                </button>
                <button
                  type="button"
                  disabled={pairBusy}
                  onClick={() => {
                    hapticTap();
                    void handleConfirmSamePerson(
                      validSuggestions[0].personA,
                      validSuggestions[0].personB
                    );
                  }}
                  style={{ background: 'var(--primary)', color: 'var(--primary-ink)' }}
                  className="flex-1 sm:flex-initial h-8.5 px-4 rounded-full text-xs font-medium hover:brightness-95 disabled:opacity-50 cursor-pointer"
                >
                  Yes, Merge
                </button>
              </div>
            </div>
          )}

          {activePerson ? (
            <div className="space-y-3.5">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <button
                  type="button"
                  onClick={() => {
                    hapticTap();
                    setActivePersonId(null);
                    setEditingName(false);
                    setMerging(false);
                  }}
                  style={{ color: 'var(--primary)' }}
                  className="inline-flex items-center gap-1 text-xs font-medium cursor-pointer"
                >
                  <ChevronLeft size={14} />
                  <span>People</span>
                </button>

                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      setNameDraft(activePerson.name);
                      setEditingName((v) => !v);
                      setMerging(false);
                    }}
                    style={{ background: 'var(--card)', color: 'var(--ink)' }}
                    className="h-8 px-3 rounded-full b-all text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <Pencil size={12} />
                    <span>Rename</span>
                  </button>
                  {people.length > 1 && (
                    <button
                      type="button"
                      onClick={() => {
                        setMerging((v) => !v);
                        setEditingName(false);
                      }}
                      style={{ background: 'var(--card)', color: 'var(--ink)' }}
                      className="h-8 px-3 rounded-full b-all text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <Merge size={12} />
                      <span>Merge</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => void handleDeletePerson()}
                    style={{ background: 'var(--card)', color: 'var(--error)' }}
                    className="h-8 px-2.5 rounded-full b-all text-xs font-medium inline-flex items-center cursor-pointer"
                    title="Remove person"
                  >
                    <Trash2 size={12.5} />
                  </button>
                </div>
              </div>

              <div className="flex items-center gap-3.5 px-0.5">
                <FaceAvatar
                  accountId={accountId}
                  fileId={activePerson.coverFileId}
                  faceBox={activePerson.faceBox}
                  size={60}
                />
                <div className="min-w-0">
                  <div className="text-base font-semibold truncate">
                    {activePerson.name || 'Unnamed Person'}
                  </div>
                  <div className="mono text-xs" style={{ color: 'var(--ink-3)' }}>
                    {activePersonPhotos.length} {activePersonPhotos.length === 1 ? 'photo' : 'photos'}
                  </div>
                </div>
              </div>

              {editingName && (
                <form onSubmit={handleRenamePerson} className="flex items-center gap-2 max-w-sm">
                  <input
                    type="text"
                    autoFocus
                    value={nameDraft}
                    onChange={(e) => setNameDraft(e.target.value)}
                    placeholder="Enter name..."
                    style={{ background: 'var(--card)', color: 'var(--ink)' }}
                    className="flex-1 h-9 px-3 rounded-xl b-all text-xs focus:outline-none focus:border-[var(--primary)]"
                  />
                  <button
                    type="submit"
                    style={{ background: 'var(--primary)', color: 'var(--primary-ink)' }}
                    className="h-9 px-3.5 rounded-xl text-xs font-medium cursor-pointer"
                  >
                    Save
                  </button>
                </form>
              )}

              {merging && (
                <div style={{ background: 'var(--card)' }} className="rounded-2xl b-all p-3 space-y-2">
                  <div className="text-xs font-medium" style={{ color: 'var(--ink-2)' }}>
                    Merge into another person:
                  </div>
                  <div className="flex items-center gap-3 overflow-x-auto no-scrollbar py-1">
                    {people
                      .filter((p) => p.id !== activePerson.id)
                      .map((other) => (
                        <button
                          key={other.id}
                          type="button"
                          onClick={() => void handleMergeInto(other.id)}
                          className="flex flex-col items-center gap-1 shrink-0 cursor-pointer"
                        >
                          <FaceAvatar
                            accountId={accountId}
                            fileId={other.coverFileId}
                            faceBox={other.faceBox}
                            size={48}
                          />
                          <span className="text-[11px] max-w-[64px] truncate">
                            {other.name || 'Unnamed'}
                          </span>
                        </button>
                      ))}
                  </div>
                </div>
              )}

              <div ref={gridRef} className="select-none">
                <VirtualMediaGrid
                  sections={[{ key: `person-${activePerson.id}`, items: activePersonPhotos }]}
                  colPx={scale.col}
                  vwPct={scale.vw}
                  renderTile={renderSingleTile}
                />
              </div>
            </div>
          ) : peopleQuery.isLoading ? (
            <div className="grid grid-cols-3 sm:grid-cols-5 lg:grid-cols-6 gap-4">
              {Array.from({ length: 6 }).map((_, i) => (
                <div key={i} className="flex flex-col items-center gap-2">
                  <div className="w-20 h-20 rounded-full skeleton-shimmer" />
                  <div className="h-3 w-14 rounded skeleton-shimmer" />
                </div>
              ))}
            </div>
          ) : people.length === 0 ? (
            <div style={{ color: 'var(--ink-3)' }} className="py-16 px-6 text-center space-y-1.5">
              <div className="text-sm font-semibold" style={{ color: 'var(--ink-2)' }}>
                No People Grouped Yet
              </div>
              <div className="text-xs max-w-[280px] mx-auto leading-relaxed">
                Tap Scan 50 Newest to detect and group faces privately on your device.
              </div>
            </div>
          ) : (
            <div className="grid grid-cols-3 sm:grid-cols-5 lg:grid-cols-6 gap-x-3 gap-y-5 pt-1">
              {people.map((person) => (
                <button
                  key={person.id}
                  type="button"
                  onClick={() => {
                    hapticTap();
                    setActivePersonId(person.id);
                  }}
                  className="flex flex-col items-center gap-1.5 text-center cursor-pointer active:scale-95 transition-transform"
                >
                  <FaceAvatar
                    accountId={accountId}
                    fileId={person.coverFileId}
                    faceBox={person.faceBox}
                    size={84}
                  />
                  <div className="min-w-0 max-w-full px-1">
                    <div className="text-xs font-medium truncate">
                      {person.name || 'Add Name'}
                    </div>
                    <div className="mono text-[10.5px]" style={{ color: 'var(--ink-3)' }}>
                      {person.photoCount}
                    </div>
                  </div>
                </button>
              ))}
            </div>
          )}
        </div>
      )}
        </>
      )}

      <Modal open={Boolean(comparingPair)} onClose={() => setComparingPair(null)} maxWidth="sm:max-w-lg">
        {comparingPair && (
          <div className="p-4 space-y-4">
            <div className="text-center space-y-0.5">
              <div className="text-sm font-semibold">Same person?</div>
              <div className="text-xs" style={{ color: 'var(--ink-3)' }}>
                Tap any photo to zoom in
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              {[comparingPair.personA, comparingPair.personB].map((person) => {
                const samples = person.fileIds
                  .map((id) => fileById.get(id))
                  .filter((f): f is FileRecord => Boolean(f))
                  .slice(0, 4);
                return (
                  <div
                    key={person.id}
                    style={{ background: 'var(--bg)' }}
                    className="rounded-xl b-all p-2.5 space-y-2.5"
                  >
                    <div className="flex flex-col items-center gap-1.5 text-center">
                      <FaceAvatar
                        accountId={accountId}
                        fileId={person.coverFileId}
                        faceBox={person.faceBox}
                        size={68}
                      />
                      <div className="min-w-0 max-w-full">
                        <div className="text-xs font-semibold truncate">
                          {person.name || 'Unnamed'}
                        </div>
                        <div className="mono text-[10.5px]" style={{ color: 'var(--ink-3)' }}>
                          {person.photoCount} {person.photoCount === 1 ? 'photo' : 'photos'}
                        </div>
                      </div>
                    </div>

                    <div className="grid grid-cols-2 gap-1.5">
                      {samples.map((f) => (
                        <button
                          key={f.id}
                          type="button"
                          onClick={() => {
                            hapticTap();
                            onPreview(f);
                          }}
                          className="aspect-square rounded-lg overflow-hidden bg-zinc-900 cursor-pointer active:scale-95 transition-transform"
                        >
                          <MediaThumb accountId={accountId} file={f} className="w-full h-full object-cover" iconSize={18} />
                        </button>
                      ))}
                    </div>
                  </div>
                );
              })}
            </div>

            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                disabled={pairBusy}
                onClick={async () => {
                  hapticTap();
                  const { personA, personB } = comparingPair;
                  setComparingPair(null);
                  await handleDismissSamePerson(personA.id, personB.id);
                }}
                style={{ background: 'var(--surface)', color: 'var(--ink)' }}
                className="h-9.5 rounded-xl text-xs font-semibold disabled:opacity-50 cursor-pointer"
              >
                No, Different
              </button>
              <button
                type="button"
                disabled={pairBusy}
                onClick={async () => {
                  hapticTap();
                  const { personA, personB } = comparingPair;
                  setComparingPair(null);
                  await handleConfirmSamePerson(personA, personB);
                }}
                style={{ background: 'var(--primary)', color: 'var(--primary-ink)' }}
                className="h-9.5 rounded-xl text-xs font-semibold hover:brightness-95 disabled:opacity-50 cursor-pointer"
              >
                Yes, Same Person
              </button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
