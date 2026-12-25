import { useEffect, useMemo, useRef, useState } from 'react';
import { LiquiGlass } from '@liqui-design/glass';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { LocateFixed, MapPin, Minus, Plus } from 'lucide-react';
import { api } from '../../lib/api';
import { hapticTap } from '../../lib/haptics';
import type { FileRecord } from '../../lib/types';
import { MediaThumb } from '../../ui/MediaThumb';
import { buildPlaceGroups, shortPlaceTitle, type PlaceGroup } from './photoGrouping';

interface PlacesMapProps {
  accountId: number;
  files: FileRecord[];
  onOpenPlace: (title: string, subtitle: string, items: FileRecord[]) => void;
}

interface PinCluster {
  key: string;
  lat: number;
  lon: number;
  minLat: number;
  maxLat: number;
  minLon: number;
  maxLon: number;
  label: string;
  cover: FileRecord;
  items: FileRecord[];
}

const SATELLITE_TILES =
  'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}';
const LABEL_TILES =
  'https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}';

function clusterGeoFiles(files: FileRecord[], zoom: number): PinCluster[] {
  const cellDeg = Math.max(0.008, 160 / Math.pow(2, zoom + 1.4));
  const map = new Map<
    string,
    {
      sumLat: number;
      sumLon: number;
      minLat: number;
      maxLat: number;
      minLon: number;
      maxLon: number;
      items: FileRecord[];
    }
  >();

  for (const f of files) {
    if (typeof f.latitude !== 'number' || typeof f.longitude !== 'number') continue;
    const gx = Math.floor(f.latitude / cellDeg);
    const gy = Math.floor(f.longitude / cellDeg);
    const key = `${gx}:${gy}`;
    const bucket = map.get(key);
    if (bucket) {
      bucket.sumLat += f.latitude;
      bucket.sumLon += f.longitude;
      if (f.latitude < bucket.minLat) bucket.minLat = f.latitude;
      if (f.latitude > bucket.maxLat) bucket.maxLat = f.latitude;
      if (f.longitude < bucket.minLon) bucket.minLon = f.longitude;
      if (f.longitude > bucket.maxLon) bucket.maxLon = f.longitude;
      bucket.items.push(f);
    } else {
      map.set(key, {
        sumLat: f.latitude,
        sumLon: f.longitude,
        minLat: f.latitude,
        maxLat: f.latitude,
        minLon: f.longitude,
        maxLon: f.longitude,
        items: [f],
      });
    }
  }

  return Array.from(map.entries()).map(([key, b]) => {
    const named = b.items.find((x) => x.placeName)?.placeName || '';
    const lat = b.sumLat / b.items.length;
    const lon = b.sumLon / b.items.length;
    return {
      key,
      lat,
      lon,
      minLat: b.minLat,
      maxLat: b.maxLat,
      minLon: b.minLon,
      maxLon: b.maxLon,
      label: named ? shortPlaceTitle(named) : `${lat.toFixed(2)}, ${lon.toFixed(2)}`,
      cover: b.items[0],
      items: b.items,
    };
  });
}

function escapeAttr(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
}

export default function PlacesMap({ accountId, files, onOpenPlace }: PlacesMapProps) {
  const mapElRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<L.Map | null>(null);
  const layerRef = useRef<L.LayerGroup | null>(null);
  const onOpenPlaceRef = useRef(onOpenPlace);
  onOpenPlaceRef.current = onOpenPlace;

  const [zoom, setZoom] = useState(5);

  const geoFiles = useMemo(
    () => files.filter((f) => typeof f.latitude === 'number' && typeof f.longitude === 'number'),
    [files]
  );

  const placeGroups: PlaceGroup[] = useMemo(() => buildPlaceGroups(geoFiles), [geoFiles]);

  const clusters = useMemo(() => clusterGeoFiles(geoFiles, zoom), [geoFiles, zoom]);

  useEffect(() => {
    const el = mapElRef.current;
    if (!el || geoFiles.length === 0) return;

    const map = L.map(el, {
      attributionControl: false,
      zoomControl: false,
      minZoom: 2,
      maxZoom: 18,
      worldCopyJump: true,
    });

    L.tileLayer(SATELLITE_TILES, {
      maxNativeZoom: 18,
      maxZoom: 19,
    }).addTo(map);

    L.tileLayer(LABEL_TILES, {
      maxNativeZoom: 18,
      maxZoom: 19,
      opacity: 0.85,
    }).addTo(map);

    const group = L.layerGroup().addTo(map);
    mapRef.current = map;
    layerRef.current = group;

    const points = geoFiles.map((f) => [f.latitude as number, f.longitude as number] as [number, number]);
    if (points.length === 1) {
      map.setView(points[0], 12);
    } else {
      map.fitBounds(L.latLngBounds(points), { padding: [36, 36], maxZoom: 12 });
    }
    setZoom(map.getZoom());

    const onZoomEnd = () => setZoom(map.getZoom());
    map.on('zoomend', onZoomEnd);

    return () => {
      map.off('zoomend', onZoomEnd);
      map.remove();
      mapRef.current = null;
      layerRef.current = null;
    };
  }, [geoFiles.length > 0]);

  useEffect(() => {
    const map = mapRef.current;
    const layer = layerRef.current;
    if (!map || !layer) return;

    layer.clearLayers();
    for (const c of clusters) {
      const thumb = escapeAttr(api.thumbnailUrl(accountId, c.cover.id, 'sm'));
      const countBadge =
        c.items.length > 1
          ? `<span class="lvn-pin-badge">${c.items.length > 999 ? '999+' : c.items.length}</span>`
          : '';
      const icon = L.divIcon({
        className: 'lvn-map-pin-wrap',
        iconSize: [48, 48],
        iconAnchor: [24, 24],
        html: `<div class="lvn-map-pin"><div class="lvn-pin-frame"><img src="${thumb}" alt="" loading="lazy" decoding="async" /></div>${countBadge}</div>`,
      });
      const marker = L.marker([c.lat, c.lon], { icon });
      marker.on('click', () => {
        hapticTap();
        const span = Math.max(c.maxLat - c.minLat, c.maxLon - c.minLon);
        if (c.items.length > 1 && map.getZoom() < 12 && span > 0.08) {
          map.fitBounds(
            [
              [c.minLat, c.minLon],
              [c.maxLat, c.maxLon],
            ],
            { padding: [48, 48], maxZoom: 14, animate: true }
          );
          return;
        }
        onOpenPlaceRef.current(
          c.label,
          `${c.items.length} ${c.items.length === 1 ? 'item' : 'items'}`,
          c.items
        );
      });
      marker.addTo(layer);
    }
  }, [accountId, clusters]);

  const fitAll = () => {
    const map = mapRef.current;
    if (!map || geoFiles.length === 0) return;
    hapticTap();
    const pts = geoFiles.map((f) => [f.latitude as number, f.longitude as number] as [number, number]);
    if (pts.length === 1) map.setView(pts[0], 12, { animate: true });
    else map.fitBounds(L.latLngBounds(pts), { padding: [36, 36], maxZoom: 12, animate: true });
  };

  if (geoFiles.length === 0) {
    return (
      <div style={{ color: 'var(--ink-3)' }} className="py-24 px-6 text-center space-y-1.5">
        <div className="text-[15px] font-semibold tracking-[-0.01em]" style={{ color: 'var(--ink-2)' }}>
          No Locations Yet
        </div>
        <div className="text-xs max-w-[270px] mx-auto leading-relaxed">
          Photos and videos with GPS data appear here automatically once indexed.
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="relative rounded-2xl overflow-hidden isolate b-all h-[300px] sm:h-[380px]">
        <div ref={mapElRef} className="w-full h-full z-0" />

        <div className="absolute top-3 left-3 z-[400] pointer-events-none">
          <LiquiGlass
            radius={14}
            corner="round"
            frost={0.22}
            refraction={44}
            bezel={11}
            elevated
            className="h-7"
            contentClassName="h-full px-2.5 inline-flex items-center gap-1.5 text-[11px] font-medium"
          >
            <MapPin size={12} style={{ color: 'var(--primary)' }} />
            <span>
              {placeGroups.length} {placeGroups.length === 1 ? 'place' : 'places'} · {geoFiles.length.toLocaleString()}
            </span>
          </LiquiGlass>
        </div>

        <div className="absolute bottom-3 right-3 z-[400] flex flex-col gap-1.5">
          <LiquiGlass
            radius={16}
            corner="round"
            frost={0.22}
            refraction={44}
            bezel={11}
            elevated
            className="w-8 h-8 active:scale-95 transition-transform"
            contentClassName="w-full h-full"
          >
            <button
              type="button"
              aria-label="Zoom in"
              onClick={() => {
                hapticTap();
                mapRef.current?.zoomIn();
              }}
              className="w-full h-full flex items-center justify-center cursor-pointer"
            >
              <Plus size={14} />
            </button>
          </LiquiGlass>
          <LiquiGlass
            radius={16}
            corner="round"
            frost={0.22}
            refraction={44}
            bezel={11}
            elevated
            className="w-8 h-8 active:scale-95 transition-transform"
            contentClassName="w-full h-full"
          >
            <button
              type="button"
              aria-label="Zoom out"
              onClick={() => {
                hapticTap();
                mapRef.current?.zoomOut();
              }}
              className="w-full h-full flex items-center justify-center cursor-pointer"
            >
              <Minus size={14} />
            </button>
          </LiquiGlass>
          <LiquiGlass
            radius={16}
            corner="round"
            frost={0.22}
            refraction={44}
            bezel={11}
            elevated
            className="w-8 h-8 active:scale-95 transition-transform"
            contentClassName="w-full h-full"
          >
            <button
              type="button"
              aria-label="Fit all locations"
              onClick={fitAll}
              className="w-full h-full flex items-center justify-center cursor-pointer"
            >
              <LocateFixed size={13.5} />
            </button>
          </LiquiGlass>
        </div>
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-3">
        {placeGroups.map((pg) => (
          <button
            key={pg.key}
            type="button"
            onClick={() => {
              hapticTap();
              onOpenPlace(
                pg.title,
                `${pg.items.length} ${pg.items.length === 1 ? 'item' : 'items'}`,
                pg.items
              );
            }}
            className="text-left group space-y-1.5 cursor-pointer active:scale-[0.98] transition-transform"
          >
            <div className="relative aspect-square rounded-2xl overflow-hidden bg-zinc-900 b-all">
              <MediaThumb
                accountId={accountId}
                file={pg.cover}
                thumbSize="lg"
                deferMs={0}
                className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
                iconSize={28}
              />
            </div>
            <div className="px-0.5 min-w-0">
              <div className="text-[13px] font-medium truncate">{pg.title}</div>
              <div className="mono text-[11px]" style={{ color: 'var(--ink-3)' }}>
                {pg.items.length} {pg.items.length === 1 ? 'item' : 'items'}
              </div>
            </div>
          </button>
        ))}
      </div>
    </div>
  );
}
