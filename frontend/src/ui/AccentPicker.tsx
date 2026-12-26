import { ACCENT_OPTIONS } from '../lib/accent';
import { hapticTap } from '../lib/haptics';
import type { AccentColor } from '../lib/types';

interface AccentPickerProps {
  value: AccentColor;
  onChange: (next: AccentColor) => void;
  size?: 'sm' | 'md';
}

export function AccentPicker({ value, onChange, size = 'md' }: AccentPickerProps) {
  const dotSize = size === 'sm' ? 'w-4.5 h-4.5' : 'w-5.5 h-5.5';
  return (
    <div className="flex items-center gap-2" role="radiogroup" aria-label="Accent color">
      {ACCENT_OPTIONS.map((opt) => {
        const active = value === opt.key;
        return (
          <button
            key={opt.key}
            type="button"
            role="radio"
            aria-checked={active}
            aria-label={opt.label}
            title={opt.label}
            onClick={() => {
              hapticTap();
              if (opt.key !== value) onChange(opt.key);
            }}
            style={{
              background: opt.swatch,
              boxShadow: active
                ? `0 0 0 2px var(--card), 0 0 0 3.5px ${opt.swatch}`
                : 'inset 0 0 0 1px rgba(0, 0, 0, 0.14)',
            }}
            className={`${dotSize} rounded-full transition-transform active:scale-90 cursor-pointer shrink-0`}
          />
        );
      })}
    </div>
  );
}
