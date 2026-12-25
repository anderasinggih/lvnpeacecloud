import { useEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import type { FileRecord } from '../lib/types';

export interface VirtualMediaSection {
  key: string;
  label?: string;
  count?: number;
  items: FileRecord[];
}

interface VirtualMediaGridProps {
  sections: VirtualMediaSection[];
  colPx: number;
  vwPct: number;
  renderTile: (file: FileRecord) => ReactNode;
  className?: string;
}

type VirtualRow =
  | { kind: 'header'; key: string; label: string; count: number; y: number; height: number }
  | { kind: 'items'; key: string; items: FileRecord[]; y: number; height: number };

function findScrollParent(el: HTMLElement | null): HTMLElement | Window {
  let curr = el?.parentElement || null;
  while (curr && curr !== document.body && curr !== document.documentElement) {
    const oy = window.getComputedStyle(curr).overflowY;
    if (oy === 'auto' || oy === 'scroll') return curr;
    curr = curr.parentElement;
  }
  return window;
}

function findFirstVisible(rows: VirtualRow[], targetY: number): number {
  let lo = 0;
  let hi = rows.length - 1;
  let ans = rows.length;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (rows[mid].y + rows[mid].height >= targetY) {
      ans = mid;
      hi = mid - 1;
    } else {
      lo = mid + 1;
    }
  }
  return ans;
}

export function VirtualMediaGrid({
  sections,
  colPx,
  vwPct,
  renderTile,
  className = '',
}: VirtualMediaGridProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState<number>(() =>
    typeof window !== 'undefined' ? Math.max(320, window.innerWidth - 24) : 1024
  );
  const [viewport, setViewport] = useState<{ top: number; bottom: number }>({
    top: 0,
    bottom: typeof window !== 'undefined' ? window.innerHeight * 1.5 : 1200,
  });

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const updateWidth = () => {
      const w = el.clientWidth;
      if (w > 0) setWidth(w);
    };
    updateWidth();

    const ro = new ResizeObserver(updateWidth);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const sc = findScrollParent(el);
    let raf = 0;

    const measure = () => {
      raf = 0;
      const rect = el.getBoundingClientRect();
      let top: number;
      let bottom: number;
      if (sc === window) {
        top = Math.max(0, -rect.top);
        bottom = Math.max(0, window.innerHeight - rect.top);
      } else {
        const scRect = (sc as HTMLElement).getBoundingClientRect();
        top = Math.max(0, scRect.top - rect.top);
        bottom = Math.max(0, scRect.bottom - rect.top);
      }
      setViewport((prev) =>
        Math.abs(prev.top - top) < 24 && Math.abs(prev.bottom - bottom) < 24
          ? prev
          : { top, bottom }
      );
    };

    const onScroll = () => {
      if (!raf) raf = requestAnimationFrame(measure);
    };

    measure();
    sc.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', onScroll, { passive: true });
    return () => {
      if (raf) cancelAnimationFrame(raf);
      sc.removeEventListener('scroll', onScroll);
      window.removeEventListener('resize', onScroll);
    };
  }, [width, sections.length]);

  const gap = width >= 640 ? 8 : 6;
  const vwPx = typeof window !== 'undefined' ? (vwPct / 100) * window.innerWidth : colPx;
  const minCell = Math.max(72, Math.min(colPx, vwPx));
  const cols = Math.max(2, Math.floor((width + gap) / (minCell + gap)));
  const tileSize = Math.max(64, (width - gap * (cols - 1)) / cols);

  const { rows, totalHeight } = useMemo(() => {
    const list: VirtualRow[] = [];
    let y = 0;
    const headerH = 30;
    const sectionGap = 18;

    for (let sIdx = 0; sIdx < sections.length; sIdx++) {
      const sec = sections[sIdx];
      if (sec.items.length === 0) continue;
      if (sIdx > 0 && list.length > 0) {
        y += sectionGap;
      }
      if (sec.label) {
        list.push({
          kind: 'header',
          key: `hdr-${sec.key}`,
          label: sec.label,
          count: sec.count ?? sec.items.length,
          y,
          height: headerH,
        });
        y += headerH + 6;
      }
      for (let i = 0; i < sec.items.length; i += cols) {
        const slice = sec.items.slice(i, i + cols);
        list.push({
          kind: 'items',
          key: `row-${sec.key}-${i}`,
          items: slice,
          y,
          height: tileSize,
        });
        y += tileSize + gap;
      }
    }
    return { rows: list, totalHeight: Math.max(0, y) };
  }, [sections, cols, tileSize, gap]);

  const saveData =
    typeof navigator !== 'undefined' &&
    Boolean((navigator as Navigator & { connection?: { saveData?: boolean } }).connection?.saveData);
  const overscan = tileSize * (saveData ? 1 : 1.5);
  const minY = Math.max(0, viewport.top - overscan);
  const maxY = viewport.bottom + overscan;

  const startIdx = findFirstVisible(rows, minY);
  const visibleRows: VirtualRow[] = [];
  for (let i = startIdx; i < rows.length; i++) {
    if (rows[i].y > maxY) break;
    visibleRows.push(rows[i]);
  }

  return (
    <div
      ref={containerRef}
      style={{ position: 'relative', height: totalHeight }}
      className={className}
    >
      {visibleRows.map((row) =>
        row.kind === 'header' ? (
          <div
            key={row.key}
            style={{
              position: 'absolute',
              top: 0,
              left: 0,
              right: 0,
              height: row.height,
              transform: `translate3d(0, ${row.y}px, 0)`,
            }}
            className="flex items-center justify-between gap-2 px-0.5"
          >
            <h2 className="text-sm font-semibold tracking-[-0.01em] m-0">{row.label}</h2>
            <span className="mono text-[11px]" style={{ color: 'var(--ink-3)' }}>
              {row.count}
            </span>
          </div>
        ) : (
          <div
            key={row.key}
            style={{
              position: 'absolute',
              top: 0,
              left: 0,
              right: 0,
              height: row.height,
              transform: `translate3d(0, ${row.y}px, 0)`,
              display: 'grid',
              gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))`,
              gap: `${gap}px`,
            }}
          >
            {row.items.map((f) => renderTile(f))}
          </div>
        )
      )}
    </div>
  );
}
