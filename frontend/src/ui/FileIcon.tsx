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
}

export function MacFolderIcon({
  size = 56,
  locked = false,
  className = '',
}: {
  size?: number;
  locked?: boolean;
  className?: string;
}) {
  const uid = useId().replace(/:/g, '');
  const backGrad = `mac-fld-back-${uid}`;
  const frontGrad = `mac-fld-front-${uid}`;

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
          <stop offset="0%" stopColor="#52B2FA" />
          <stop offset="100%" stopColor="#2B8AE3" />
        </linearGradient>
        <linearGradient id={frontGrad} x1="40" y1="14" x2="40" y2="64" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#7AD0FF" />
          <stop offset="55%" stopColor="#4BB0F9" />
          <stop offset="100%" stopColor="#2B90EB" />
        </linearGradient>
      </defs>

      {/* Back folder tab */}
      <path
        d="M3 10C3 5.58172 6.58172 2 11 2H26.4C28.8 2 31.05 3.12 32.5 5.04L35.2 8.6C36.15 9.85 37.63 10.6 39.2 10.6H69C73.4183 10.6 77 14.1817 77 18.6V26H3V10Z"
        fill={`url(#${backGrad})`}
      />

      {/* Subtle inner paper crease */}
      <rect x="6" y="13.5" width="68" height="4" rx="2" fill="#BCE4FF" fillOpacity="0.45" />

      {/* Sculpted front folder flap */}
      <rect x="2" y="15.5" width="76" height="48.5" rx="7.5" fill={`url(#${frontGrad})`} />

      {/* Top crisp glass-bevel highlight */}
      <path
        d="M9.5 16.5H70.5C74.09 16.5 77 19.41 77 23V23.5C77 19.91 74.09 17.5 70.5 17.5H9.5C5.91 17.5 3 19.91 3 23.5V23C3 19.41 5.91 16.5 9.5 16.5Z"
        fill="#FFFFFF"
        fillOpacity="0.42"
      />

      {/* Bottom subtle rim shadow */}
      <path
        d="M3 57C3 60.59 5.91 63.5 9.5 63.5H70.5C74.09 63.5 77 60.59 77 57V58C77 61.59 74.09 64 70.5 64H9.5C5.91 64 3 61.59 3 58V57Z"
        fill="#0D5CB6"
        fillOpacity="0.28"
      />

      {/* macOS-style embossed padlock emblem when folder is protected */}
      {locked && (
        <g opacity="0.88">
          <path
            d="M34.5 36.5V33C34.5 29.9624 36.9624 27.5 40 27.5C43.0376 27.5 45.5 29.9624 45.5 33V36.5"
            stroke="#0F4C92"
            strokeWidth="3.2"
            strokeLinecap="round"
          />
          <rect x="31" y="36" width="18" height="14.5" rx="3.5" fill="#0F4C92" fillOpacity="0.45" />
          <path
            d="M34.5 35.5V32C34.5 28.9624 36.9624 26.5 40 26.5C43.0376 26.5 45.5 28.9624 45.5 32V35.5"
            stroke="#E8F6FF"
            strokeWidth="2.8"
            strokeLinecap="round"
          />
          <rect x="31" y="35" width="18" height="14.5" rx="3.5" fill="#E8F6FF" fillOpacity="0.92" />
          <circle cx="40" cy="41.5" r="1.7" fill="#2B8AE3" />
          <path d="M40 43V45.6" stroke="#2B8AE3" strokeWidth="1.8" strokeLinecap="round" />
        </g>
      )}
    </svg>
  );
}

export function FileIcon({ fileType, size = 18, locked = false }: FileIconProps) {
  switch (fileType) {
    case 'folder':
      return <MacFolderIcon size={size} locked={locked} />;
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
