interface LivePhotoIconProps {
  size?: number;
  className?: string;
}

export function LivePhotoIcon({ size = 12, className = '' }: LivePhotoIconProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 18 18"
      fill="none"
      aria-hidden="true"
      className={className}
    >
      <circle cx="9" cy="9" r="7.5" stroke="currentColor" strokeWidth="1.25" strokeDasharray="1.6 1.8" strokeLinecap="round" />
      <circle cx="9" cy="9" r="4.6" stroke="currentColor" strokeWidth="1.35" />
      <circle cx="9" cy="9" r="2.1" fill="currentColor" />
    </svg>
  );
}
