import {
  Archive,
  Code2,
  File,
  FileSpreadsheet,
  FileText,
  Film,
  Image as ImageIcon,
  Music,
} from 'lucide-react';
import { useId } from 'react';

interface FileIconProps {
  fileType: string;
  size?: number;
  locked?: boolean;
  color?: string;
}

interface FolderPalette {
  backTop: string;
  backBot: string;
  tabSheen: string;
  frontTop: string;
  frontMid: string;
  frontBot: string;
  bottomShadow: string;
  lockShadow: string;
  lockDot: string;
}

const DEFAULT_FOLDER_PALETTE: FolderPalette = {
  backTop: '#38A4FF',
  backBot: '#0A84FF',
  tabSheen: '#BCE4FF',
  frontTop: '#5AC8FA',
  frontMid: '#1B95FF',
  frontBot: '#007AFF',
  bottomShadow: '#0D5CB6',
  lockShadow: '#0F4C92',
  lockDot: '#2B8AE3',
};

function parseHexColor(hex?: string): [number, number, number] | null {
  if (!hex) return null;
  const clean = hex.trim().replace(/^#/, '');
  const full = clean.length === 3 ? clean.split('').map((c) => c + c).join('') : clean;
  if (!/^[0-9a-fA-F]{6}$/.test(full)) return null;
  return [
    parseInt(full.slice(0, 2), 16),
    parseInt(full.slice(2, 4), 16),
    parseInt(full.slice(4, 6), 16),
  ];
}

function mixHex(rgb: [number, number, number], target: [number, number, number], ratio: number): string {
  const r = Math.round(rgb[0] * (1 - ratio) + target[0] * ratio);
  const g = Math.round(rgb[1] * (1 - ratio) + target[1] * ratio);
  const b = Math.round(rgb[2] * (1 - ratio) + target[2] * ratio);
  return `#${[r, g, b].map((v) => Math.max(0, Math.min(255, v)).toString(16).padStart(2, '0')).join('')}`;
}

function folderPalette(color?: string): FolderPalette {
  const rgb = parseHexColor(color);
  if (!rgb) return DEFAULT_FOLDER_PALETTE;
  const white: [number, number, number] = [255, 255, 255];
  const black: [number, number, number] = [0, 0, 0];
  return {
    backTop: mixHex(rgb, white, 0.14),
    backBot: mixHex(rgb, black, 0.14),
    tabSheen: mixHex(rgb, white, 0.62),
    frontTop: mixHex(rgb, white, 0.28),
    frontMid: mixHex(rgb, white, 0.04),
    frontBot: mixHex(rgb, black, 0.12),
    bottomShadow: mixHex(rgb, black, 0.36),
    lockShadow: mixHex(rgb, black, 0.42),
    lockDot: mixHex(rgb, black, 0.15),
  };
}

export function MacFolderIcon({
  size = 56,
  locked = false,
  color,
  className = '',
}: {
  size?: number;
  locked?: boolean;
  color?: string;
  className?: string;
}) {
  const uid = useId().replace(/:/g, '');
  const backGrad = `mac-fld-back-${uid}`;
  const frontGrad = `mac-fld-front-${uid}`;
  const p = folderPalette(color);

  return (
    <svg
      width={size}
      height={Math.round(size * 0.82)}
      viewBox="0 0 80 66"
      fill="none"
      className={`shrink-0 ${className}`}
      style={{ filter: 'drop-shadow(0 3px 6px rgba(15, 23, 42, 0.16))' }}
    >
      <defs>
        <linearGradient id={backGrad} x1="40" y1="2" x2="40" y2="30" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor={p.backTop} />
          <stop offset="100%" stopColor={p.backBot} />
        </linearGradient>
        <linearGradient id={frontGrad} x1="40" y1="14" x2="40" y2="64" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor={p.frontTop} />
          <stop offset="48%" stopColor={p.frontMid} />
          <stop offset="100%" stopColor={p.frontBot} />
        </linearGradient>
      </defs>

      <path
        d="M3 10C3 5.58172 6.58172 2 11 2H26.4C28.8 2 31.05 3.12 32.5 5.04L35.2 8.6C36.15 9.85 37.63 10.6 39.2 10.6H69C73.4183 10.6 77 14.1817 77 18.6V26H3V10Z"
        fill={`url(#${backGrad})`}
      />

      <rect x="6" y="13.5" width="68" height="4" rx="2" fill={p.tabSheen} fillOpacity="0.48" />

      <rect x="2" y="15.5" width="76" height="48.5" rx="7.5" fill={`url(#${frontGrad})`} />

      <path
        d="M9.5 16.5H70.5C74.09 16.5 77 19.41 77 23V23.5C77 19.91 74.09 17.5 70.5 17.5H9.5C5.91 17.5 3 19.91 3 23.5V23C3 19.41 5.91 16.5 9.5 16.5Z"
        fill="#FFFFFF"
        fillOpacity="0.42"
      />

      <path
        d="M3 57C3 60.59 5.91 63.5 9.5 63.5H70.5C74.09 63.5 77 60.59 77 57V58C77 61.59 74.09 64 70.5 64H9.5C5.91 64 3 61.59 3 58V57Z"
        fill={p.bottomShadow}
        fillOpacity="0.3"
      />

      {locked && (
        <g opacity="0.9">
          <path
            d="M34.5 36.5V33C34.5 29.9624 36.9624 27.5 40 27.5C43.0376 27.5 45.5 29.9624 45.5 33V36.5"
            stroke={p.lockShadow}
            strokeWidth="3.2"
            strokeLinecap="round"
          />
          <rect x="31" y="36" width="18" height="14.5" rx="3.5" fill={p.lockShadow} fillOpacity="0.45" />
          <path
            d="M34.5 35.5V32C34.5 28.9624 36.9624 26.5 40 26.5C43.0376 26.5 45.5 28.9624 45.5 32V35.5"
            stroke="#F5FAFF"
            strokeWidth="2.8"
            strokeLinecap="round"
          />
          <rect x="31" y="35" width="18" height="14.5" rx="3.5" fill="#F5FAFF" fillOpacity="0.94" />
          <circle cx="40" cy="41.5" r="1.7" fill={p.lockDot} />
          <path d="M40 43V45.6" stroke={p.lockDot} strokeWidth="1.8" strokeLinecap="round" />
        </g>
      )}
    </svg>
  );
}

export function FileIcon({ fileType, size = 18, locked = false, color }: FileIconProps) {
  switch (fileType) {
    case 'folder':
      return <MacFolderIcon size={size} locked={locked} color={color} />;
    case 'image':
      return <ImageIcon size={size} className="shrink-0" style={{ color: 'var(--warning)' }} />;
    case 'video':
      return <Film size={size} className="shrink-0" style={{ color: 'var(--success)' }} />;
    case 'audio':
      return <Music size={size} className="shrink-0" style={{ color: 'var(--primary)' }} />;
    case 'pdf':
      return <FileText size={size} className="shrink-0" style={{ color: 'var(--error)' }} />;
    case 'doc':
      return <FileSpreadsheet size={size} className="shrink-0" style={{ color: 'var(--success)' }} />;
    case 'code':
      return <Code2 size={size} className="shrink-0" style={{ color: 'var(--info)' }} />;
    case 'archive':
      return <Archive size={size} className="shrink-0" style={{ color: 'var(--ink-2)' }} />;
    default:
      return <File size={size} className="shrink-0" style={{ color: 'var(--ink-3)' }} />;
  }
}
