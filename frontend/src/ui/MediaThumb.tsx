import { useEffect, useState } from 'react';
import { api } from '../lib/api';
import type { FileRecord } from '../lib/types';
import { FileIcon } from './FileIcon';

interface MediaThumbProps {
  accountId: number;
  file: FileRecord;
  className?: string;
  iconSize?: number;
  thumbSize?: 'sm' | 'lg' | 'hd';
  deferMs?: number;
}

type Stage = 'thumb' | 'stream-img' | 'icon';

const loadedThumbUrls = new Set<string>();
const failedThumbUrls = new Set<string>();

function rememberLoaded(url: string) {
  if (loadedThumbUrls.size > 3000) {
    const first = loadedThumbUrls.values().next().value;
    if (first) loadedThumbUrls.delete(first);
  }
  loadedThumbUrls.add(url);
}

function initialStage(file: FileRecord, url: string, thumbSize: 'sm' | 'lg' | 'hd'): Stage {
  if (failedThumbUrls.has(url)) {
    return thumbSize !== 'sm' && file.fileType === 'image' ? 'stream-img' : 'icon';
  }
  if (file.fileType === 'video' || file.fileType === 'image') return 'thumb';
  if (file.thumbnailLink) return 'thumb';
  return 'icon';
}

export function MediaThumb({
  accountId,
  file,
  className = 'w-full h-full object-cover',
  iconSize = 28,
  thumbSize = 'sm',
  deferMs = 75,
}: MediaThumbProps) {
  const thumbUrl = api.thumbnailUrl(accountId, file.id, thumbSize);
  const [stage, setStage] = useState<Stage>(() => initialStage(file, thumbUrl, thumbSize));
  const [ready, setReady] = useState<boolean>(
    () => thumbSize !== 'sm' || deferMs <= 0 || loadedThumbUrls.has(thumbUrl)
  );

  useEffect(() => {
    setStage(initialStage(file, thumbUrl, thumbSize));
    if (thumbSize !== 'sm' || deferMs <= 0 || loadedThumbUrls.has(thumbUrl)) {
      setReady(true);
      return;
    }
    setReady(false);
    const timer = window.setTimeout(() => setReady(true), deferMs);
    return () => window.clearTimeout(timer);
  }, [file.id, file.fileType, file.thumbnailLink, thumbUrl, thumbSize, deferMs]);

  if (stage === 'thumb') {
    if (!ready) {
      return <div className={className} style={{ background: 'var(--surface)' }} />;
    }
    return (
      <img
        src={thumbUrl}
        alt={file.name}
        loading="lazy"
        decoding="async"
        className={className}
        onLoad={() => rememberLoaded(thumbUrl)}
        onError={() => {
          failedThumbUrls.add(thumbUrl);
          if (thumbSize !== 'sm' && file.fileType === 'image') {
            setStage('stream-img');
          } else {
            setStage('icon');
          }
        }}
      />
    );
  }

  if (stage === 'stream-img') {
    return (
      <img
        src={api.streamUrl(accountId, file.id)}
        alt={file.name}
        loading="lazy"
        decoding="async"
        className={className}
        onError={() => setStage('icon')}
      />
    );
  }

  return (
    <div className="w-full h-full flex items-center justify-center">
      <FileIcon fileType={file.fileType} size={iconSize} />
    </div>
  );
}
