import { useEffect, useState } from 'react';
import { api } from '../lib/api';
import type { FileRecord } from '../lib/types';
import { FileIcon } from './FileIcon';

interface MediaThumbProps {
  accountId: number;
  file: FileRecord;
  className?: string;
  iconSize?: number;
}

type Stage = 'thumb' | 'stream-img' | 'stream-video' | 'icon';

function initialStage(file: FileRecord): Stage {
  if (file.fileType === 'video') return 'thumb';
  if (file.fileType === 'image') return file.thumbnailLink ? 'thumb' : 'stream-img';
  if (file.thumbnailLink) return 'thumb';
  return 'icon';
}

/**
 * Reliable media thumbnail with graceful fallback chain:
 * - Video: /thumbnail (auto-refreshes Google Drive link) -> <video #t=0.5> frame grab -> FileIcon
 * - Image: /thumbnail -> /stream -> FileIcon
 * - Docs/PDF: /thumbnail -> FileIcon
 */
export function MediaThumb({
  accountId,
  file,
  className = 'w-full h-full object-cover',
  iconSize = 28,
}: MediaThumbProps) {
  const [stage, setStage] = useState<Stage>(() => initialStage(file));

  useEffect(() => {
    setStage(initialStage(file));
  }, [file.id, file.fileType, file.thumbnailLink]);

  if (stage === 'thumb') {
    return (
      <img
        src={api.thumbnailUrl(accountId, file.id)}
        alt={file.name}
        loading="lazy"
        className={className}
        onError={() => {
          if (file.fileType === 'video') setStage('stream-video');
          else if (file.fileType === 'image') setStage('stream-img');
          else setStage('icon');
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
        className={className}
        onError={() => setStage('icon')}
      />
    );
  }

  if (stage === 'stream-video') {
    return (
      <video
        src={`${api.streamUrl(accountId, file.id)}#t=0.5`}
        muted
        playsInline
        preload="metadata"
        className={`${className} pointer-events-none`}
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
