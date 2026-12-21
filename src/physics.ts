// Apple Fluid Interfaces Physics (§4 Springs, §6 Projection, §9 Rubberband)
export function prefersReducedMotion(): boolean {
  return (
    typeof window !== 'undefined' &&
    !!window.matchMedia &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );
}

export function project(initialVelocityPxPerSec: number, decelerationRate = 0.996): number {
  return ((initialVelocityPxPerSec / 1000) * decelerationRate) / (1 - decelerationRate);
}

export function rubberband(overshoot: number, dimension: number, constant = 0.55): number {
  return (overshoot * dimension * constant) / (dimension + constant * Math.abs(overshoot));
}

export interface SpringOptions {
  dampingRatio?: number;
  response?: number;
  velocity?: number | null;
  onUpdate?: (val: number) => void;
  onRest?: () => void;
}

export class SpringValue {
  value: number;
  velocity = 0;
  target: number;
  raf: number | null = null;
  lastTime = 0;
  onUpdate: ((val: number) => void) | null = null;
  onRest: (() => void) | null = null;

  constructor(initial = 0) {
    this.value = initial;
    this.target = initial;
  }

  stop() {
    if (this.raf !== null) {
      cancelAnimationFrame(this.raf);
      this.raf = null;
    }
  }

  setImmediate(val: number) {
    this.stop();
    this.value = val;
    this.target = val;
    this.velocity = 0;
    this.onUpdate?.(this.value);
  }

  animateTo(target: number, opts: SpringOptions = {}) {
    const {
      dampingRatio = 1.0,
      response = 0.36,
      velocity = null,
      onUpdate = null,
      onRest = null,
    } = opts;

    this.target = target;
    if (velocity !== null) this.velocity = velocity;
    if (onUpdate) this.onUpdate = onUpdate;
    this.onRest = onRest;

    if (prefersReducedMotion()) {
      this.setImmediate(target);
      this.onRest?.();
      return;
    }

    this.stop();
    const omega = (2 * Math.PI) / Math.max(0.08, response);
    const stiffness = omega * omega;
    const damping = 2 * dampingRatio * omega;
    this.lastTime = performance.now();

    const step = (now: number) => {
      const dt = Math.max(0, Math.min(0.032, (now - this.lastTime) / 1000));
      this.lastTime = now;
      if (dt === 0) {
        this.raf = requestAnimationFrame(step);
        return;
      }

      const subSteps = 2;
      const h = dt / subSteps;
      for (let i = 0; i < subSteps; i++) {
        const displacement = this.value - this.target;
        const force = -stiffness * displacement - damping * this.velocity;
        this.velocity += force * h;
        this.value += this.velocity * h;
      }

      this.onUpdate?.(this.value);

      const done = Math.abs(this.value - this.target) < 0.002 && Math.abs(this.velocity) < 0.01;
      if (done) {
        this.value = this.target;
        this.velocity = 0;
        this.raf = null;
        this.onUpdate?.(this.value);
        this.onRest?.();
      } else {
        this.raf = requestAnimationFrame(step);
      }
    };

    this.raf = requestAnimationFrame(step);
  }
}
