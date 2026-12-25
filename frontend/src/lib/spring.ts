export interface SpringState {
  value: number;
  target: number;
  velocity: number;
  stiffness: number;
  damping: number;
  precision: number;
}

export function createSpring(stiffness: number, damping: number, initial = 0, precision = 0.001): SpringState {
  return {
    value: initial,
    target: initial,
    velocity: 0,
    stiffness,
    damping,
    precision,
  };
}

export function snapSpring(s: SpringState, v: number): void {
  s.value = v;
  s.target = v;
  s.velocity = 0;
}

export function stepSpring(s: SpringState, dt: number): boolean {
  const disp = s.value - s.target;
  const accel = -s.stiffness * disp - s.damping * s.velocity;
  s.velocity += accel * dt;
  s.value += s.velocity * dt;
  if (Math.abs(s.value - s.target) <= s.precision && Math.abs(s.velocity) <= s.precision * 10) {
    s.value = s.target;
    s.velocity = 0;
    return false;
  }
  return true;
}

export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

export function createSpringLoop(springs: SpringState[], onFrame: () => void) {
  let raf = 0;
  let lastTs = 0;

  const tick = (ts: number) => {
    raf = 0;
    const dt = lastTs ? Math.min(0.032, Math.max(0.001, (ts - lastTs) / 1000)) : 0.016;
    lastTs = ts;

    let moving = false;
    for (let i = 0; i < springs.length; i++) {
      if (stepSpring(springs[i], dt)) {
        moving = true;
      }
    }
    onFrame();

    if (moving) {
      raf = requestAnimationFrame(tick);
    } else {
      lastTs = 0;
    }
  };

  return {
    kick() {
      if (!raf) {
        lastTs = 0;
        raf = requestAnimationFrame(tick);
      }
    },
    stop() {
      if (raf) {
        cancelAnimationFrame(raf);
        raf = 0;
      }
      lastTs = 0;
    },
  };
}
