interface TransferProgressFillProps {
  progress: number;
  paused?: boolean;
  indeterminate?: boolean;
  subtle?: boolean;
}

export function TransferProgressFill({
  progress,
  paused = false,
  indeterminate = false,
  subtle = false,
}: TransferProgressFillProps) {
  const width = indeterminate ? '100%' : `${Math.max(3, progress)}%`;
  const showEdge = !indeterminate && progress > 0 && progress < 100;
  const background = paused
    ? 'rgba(255, 159, 10, 0.11)'
    : subtle
      ? 'rgba(10, 132, 255, 0.10)'
      : 'rgba(10, 132, 255, 0.12)';
  const borderRight = showEdge
    ? paused
      ? '1px solid rgba(255, 159, 10, 0.28)'
      : subtle
        ? '1px solid rgba(10, 132, 255, 0.22)'
        : '1px solid rgba(10, 132, 255, 0.25)'
    : 'none';

  return (
    <div
      aria-hidden="true"
      className="absolute inset-y-0 left-0 pointer-events-none transition-[width] duration-200 ease-out"
      style={{ width, background, borderRight }}
    />
  );
}
