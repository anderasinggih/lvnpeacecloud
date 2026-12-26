import { hapticTap } from '../lib/haptics';

interface NativeSwitchProps {
  checked: boolean;
  disabled?: boolean;
  ariaLabel?: string;
  onChange: (checked: boolean) => void;
}

const SUPPORTS_SAFARI_SWITCH =
  typeof navigator !== 'undefined' &&
  /AppleWebKit/i.test(navigator.userAgent) &&
  !/Chrome|CriOS|Edg|OPR|Firefox|FxiOS/i.test(navigator.userAgent);

export function NativeSwitch({ checked, disabled = false, ariaLabel, onChange }: NativeSwitchProps) {
  if (SUPPORTS_SAFARI_SWITCH) {
    return (
      <input
        type="checkbox"
        {...({ switch: '' } as Record<string, string>)}
        checked={checked}
        disabled={disabled}
        aria-label={ariaLabel}
        onChange={(e) => onChange(e.target.checked)}
        style={{ accentColor: 'var(--primary)' }}
        className="shrink-0 cursor-pointer disabled:opacity-45"
      />
    );
  }

  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={ariaLabel}
      disabled={disabled}
      onClick={() => {
        hapticTap();
        onChange(!checked);
      }}
      style={{
        background: checked ? 'var(--primary)' : 'var(--surface)',
        borderColor: checked ? 'var(--primary)' : 'var(--border)',
      }}
      className="w-11 h-6 rounded-full border p-0.5 transition-colors flex items-center cursor-pointer shrink-0 disabled:opacity-45"
    >
      <span
        className="w-5 h-5 rounded-full bg-white shadow-sm transition-transform"
        style={{ transform: checked ? 'translateX(19px)' : 'translateX(0px)' }}
      />
    </button>
  );
}
