interface ToastPillProps {
  message: string;
}

/**
 * Minimal, non-blocking floating toast positioned cleanly below the top bar
 * (top-right on desktop, top-center on mobile) with no status-dot clutter.
 */
export function ToastPill({ message }: ToastPillProps) {
  if (!message) return null;
  return (
    <div className="fixed toast-top-offset left-1/2 -translate-x-1/2 md:left-auto md:translate-x-0 md:right-5 z-50 pointer-events-none max-w-[calc(100vw-32px)] sm:max-w-xs">
      <div
        style={{ color: 'var(--ink)' }}
        className="ios-glass ios-toast-in px-3.5 py-1.5 rounded-full text-[11.5px] font-medium truncate text-center"
      >
        {message}
      </div>
    </div>
  );
}
