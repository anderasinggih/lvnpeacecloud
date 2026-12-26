import type { AccentColor } from './types';

export interface AccentOption {
  key: AccentColor;
  label: string;
  swatch: string;
}

export const ACCENT_OPTIONS: AccentOption[] = [
  { key: 'blue', label: 'Blue', swatch: '#0a84ff' },
  { key: 'indigo', label: 'Indigo', swatch: '#5e5ce6' },
  { key: 'purple', label: 'Purple', swatch: '#bf5af2' },
  { key: 'pink', label: 'Pink', swatch: '#ff375f' },
  { key: 'orange', label: 'Orange', swatch: '#ff9f0a' },
  { key: 'green', label: 'Green', swatch: '#30d158' },
  { key: 'graphite', label: 'Graphite', swatch: '#8e8e93' },
];

const VALID = new Set<string>(ACCENT_OPTIONS.map((o) => o.key));

export function normalizeAccent(raw?: string | null): AccentColor {
  if (raw && VALID.has(raw)) return raw as AccentColor;
  return 'blue';
}

export function applyAccentColor(accent: AccentColor): void {
  const clean = normalizeAccent(accent);
  document.documentElement.dataset.accent = clean;
  try {
    localStorage.setItem('lvn-accent', clean);
  } catch {}
}
