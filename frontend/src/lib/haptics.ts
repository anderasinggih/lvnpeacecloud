let switchLabel: HTMLLabelElement | null = null;
let lastHapticAt = 0;

function ensureIOSSwitch(): HTMLLabelElement | null {
  if (typeof document === 'undefined') return null;
  if (switchLabel && switchLabel.isConnected) return switchLabel;

  const label = document.createElement('label');
  label.setAttribute('aria-hidden', 'true');
  label.style.cssText =
    'position:fixed;left:-9999px;top:-9999px;width:1px;height:1px;opacity:0.001;pointer-events:none;overflow:hidden;';

  const input = document.createElement('input');
  input.type = 'checkbox';
  input.setAttribute('switch', '');
  input.tabIndex = -1;
  label.appendChild(input);
  document.body.appendChild(label);
  switchLabel = label;
  return label;
}

function triggerNativeHaptic(ms = 10): void {
  const now = performance.now();
  if (now - lastHapticAt < 35) return;
  lastHapticAt = now;

  try {
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      navigator.vibrate(ms);
      return;
    }
    const label = ensureIOSSwitch();
    label?.click();
  } catch {
  }
}

export function hapticTap(): void {
  triggerNativeHaptic(8);
}

export function hapticMedium(): void {
  triggerNativeHaptic(16);
}
