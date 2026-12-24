const STORAGE_KEY = 'lvn-sounds';

let audioCtx: AudioContext | null = null;
const lastPlayedAt: Record<string, number> = {};

export function isSoundsEnabled(): boolean {
  try {
    return localStorage.getItem(STORAGE_KEY) !== 'false';
  } catch {
    return true;
  }
}

export function setSoundsEnabled(enabled: boolean): void {
  try {
    localStorage.setItem(STORAGE_KEY, enabled ? 'true' : 'false');
  } catch {
    // ignore
  }
}

function getContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const Ctx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctx) return null;
  if (!audioCtx) {
    audioCtx = new Ctx();
  }
  if (audioCtx.state === 'suspended') {
    void audioCtx.resume().catch(() => {});
  }
  return audioCtx;
}

function canPlay(kind: string, minGapMs = 90): boolean {
  if (!isSoundsEnabled()) return false;
  const now = performance.now();
  if (now - (lastPlayedAt[kind] || 0) < minGapMs) return false;
  lastPlayedAt[kind] = now;
  return true;
}

/**
 * Subtle tactile "tock" when dropping files to upload or moving into a folder.
 */
export function playDrop(): void {
  if (!canPlay('drop', 90)) return;
  try {
    const ctx = getContext();
    if (!ctx) return;
    const t = ctx.currentTime;

    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(520, t);
    osc.frequency.exponentialRampToValueAtTime(270, t + 0.055);

    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.linearRampToValueAtTime(0.1, t + 0.004);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.065);

    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(t);
    osc.stop(t + 0.07);
  } catch {
    // ignore audio policy failures
  }
}

/**
 * Clean, understated two-note Apple-style glass chime when uploads complete.
 */
export function playSuccess(): void {
  if (!canPlay('success', 200)) return;
  try {
    const ctx = getContext();
    if (!ctx) return;
    const t = ctx.currentTime;

    const notes: Array<{ freq: number; start: number; dur: number; peak: number }> = [
      { freq: 783.99, start: 0, dur: 0.14, peak: 0.065 }, // G5
      { freq: 1046.5, start: 0.072, dur: 0.22, peak: 0.075 }, // C6
    ];

    for (const n of notes) {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(n.freq, t + n.start);

      gain.gain.setValueAtTime(0.0001, t + n.start);
      gain.gain.linearRampToValueAtTime(n.peak, t + n.start + 0.008);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + n.start + n.dur);

      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(t + n.start);
      osc.stop(t + n.start + n.dur + 0.01);
    }
  } catch {
    // ignore
  }
}

/**
 * Minimal macOS Finder-inspired soft paper rustle + muted low thump for Trash / Delete.
 */
export function playTrash(): void {
  if (!canPlay('trash', 140)) return;
  try {
    const ctx = getContext();
    if (!ctx) return;
    const t = ctx.currentTime;

    // 1. Short bandpass-filtered noise rustle (2 gentle overlapping micro-bursts)
    const sampleCount = Math.floor(ctx.sampleRate * 0.11);
    const buffer = ctx.createBuffer(1, sampleCount, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < sampleCount; i++) {
      data[i] = Math.random() * 2 - 1;
    }

    const noise = ctx.createBufferSource();
    noise.buffer = buffer;

    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(1400, t);
    filter.frequency.exponentialRampToValueAtTime(680, t + 0.1);
    filter.Q.value = 1.3;

    const nGain = ctx.createGain();
    nGain.gain.setValueAtTime(0.0001, t);
    nGain.gain.linearRampToValueAtTime(0.065, t + 0.012);
    nGain.gain.exponentialRampToValueAtTime(0.015, t + 0.045);
    nGain.gain.linearRampToValueAtTime(0.05, t + 0.06);
    nGain.gain.exponentialRampToValueAtTime(0.0001, t + 0.11);

    noise.connect(filter);
    filter.connect(nGain);
    nGain.connect(ctx.destination);
    noise.start(t);
    noise.stop(t + 0.115);

    // 2. Soft muted low thud underneath
    const osc = ctx.createOscillator();
    const oGain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(150, t);
    osc.frequency.exponentialRampToValueAtTime(78, t + 0.06);

    oGain.gain.setValueAtTime(0.0001, t);
    oGain.gain.linearRampToValueAtTime(0.06, t + 0.005);
    oGain.gain.exponentialRampToValueAtTime(0.0001, t + 0.065);

    osc.connect(oGain);
    oGain.connect(ctx.destination);
    osc.start(t);
    osc.stop(t + 0.07);
  } catch {
    // ignore
  }
}

/**
 * Calm, muted low bump when an upload fails (never loud or jarring).
 */
export function playError(): void {
  if (!canPlay('error', 200)) return;
  try {
    const ctx = getContext();
    if (!ctx) return;
    const t = ctx.currentTime;

    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(220, t);
    osc.frequency.exponentialRampToValueAtTime(165, t + 0.1);

    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.linearRampToValueAtTime(0.065, t + 0.008);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.11);

    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(t);
    osc.stop(t + 0.12);
  } catch {
    // ignore
  }
}
