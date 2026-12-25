import { useEffect, useRef, useState } from 'react';
import { User } from 'lucide-react';
import { api } from '../../lib/api';
import type { FaceBox } from '../../lib/types';

interface FaceAvatarProps {
  accountId: number;
  fileId: string;
  faceBox?: FaceBox | null;
  size?: number;
}

export function FaceAvatar({ accountId, fileId, faceBox, size = 84 }: FaceAvatarProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [fallback, setFallback] = useState(false);

  useEffect(() => {
    setFallback(false);
    const canvas = canvasRef.current;
    if (!canvas || !fileId) return;
    let active = true;

    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      if (!active || !img.naturalWidth || !img.naturalHeight) return;
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const px = Math.round(size * dpr);
      canvas.width = px;
      canvas.height = px;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      const iw = img.naturalWidth;
      const ih = img.naturalHeight;

      let sx = 0;
      let sy = 0;
      let sw = iw;
      let sh = ih;

      if (faceBox && faceBox.w > 0 && faceBox.h > 0) {
        const cx = (faceBox.x + faceBox.w / 2) * iw;
        const cy = (faceBox.y + faceBox.h / 2) * ih;
        const side = Math.max(faceBox.w * iw, faceBox.h * ih) * 1.9;
        const clampedSide = Math.min(Math.min(iw, ih), Math.max(48, side));
        sx = Math.max(0, Math.min(iw - clampedSide, cx - clampedSide / 2));
        sy = Math.max(0, Math.min(ih - clampedSide, cy - clampedSide * 0.48));
        sw = clampedSide;
        sh = clampedSide;
      } else {
        const side = Math.min(iw, ih);
        sx = (iw - side) / 2;
        sy = (ih - side) / 2;
        sw = side;
        sh = side;
      }

      ctx.clearRect(0, 0, px, px);
      ctx.drawImage(img, sx, sy, sw, sh, 0, 0, px, px);
    };
    img.onerror = () => {
      if (active) setFallback(true);
    };
    img.src = api.thumbnailUrl(accountId, fileId, 'sm');

    return () => {
      active = false;
    };
  }, [accountId, fileId, faceBox, size]);

  if (fallback || !fileId) {
    return (
      <div
        style={{ width: size, height: size, background: 'var(--surface)', color: 'var(--ink-3)' }}
        className="rounded-full flex items-center justify-center b-all shrink-0"
      >
        <User size={Math.round(size * 0.4)} />
      </div>
    );
  }

  return (
    <canvas
      ref={canvasRef}
      style={{ width: size, height: size, background: 'var(--surface)' }}
      className="rounded-full object-cover b-all shrink-0 block"
    />
  );
}
