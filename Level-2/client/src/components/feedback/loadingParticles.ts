export const PARTICLE_PALETTE = [
  '#60a5fa',
  '#38bdf8',
  '#34d399',
  '#fbbf24',
  '#f472b6',
  '#a78bfa',
  '#f87171',
] as const;

export interface Particle {
  x: number;
  y: number;
  radius: number;
  speedY: number;
  driftX: number;
  color: string;
  baseAlpha: number;
}

export interface LoadingParticlesEnvironment {
  readonly requestAnimationFrame?: (callback: FrameRequestCallback) => number;
  readonly cancelAnimationFrame?: (id: number) => void;
  readonly addResizeListener?: (listener: () => void) => void;
  readonly removeResizeListener?: (listener: () => void) => void;
  readonly prefersReducedMotion?: () => boolean;
  readonly getDevicePixelRatio?: () => number;
  readonly getViewportSize?: () => { width: number; height: number };
  readonly random?: () => number;
}

export interface LoadingParticlesController {
  start(): void;
  stop(): void;
  resize(): void;
  isRunning(): boolean;
  getParticles(): readonly Particle[];
}

/**
 * Computes smooth fade-in over the top 18% and fade-out over the bottom 22%
 * of the viewport height so particles emerge and vanish naturally.
 */
export function computeParticleOpacity(
  y: number,
  height: number,
  baseAlpha = 0.85,
): number {
  if (height <= 0) {
    return 0;
  }

  const progress = Math.max(0, Math.min(1, y / height));
  let envelope = 1;

  if (progress < 0.18) {
    envelope = progress / 0.18;
  } else if (progress > 0.78) {
    envelope = (1 - progress) / 0.22;
  }

  return Math.max(0, Math.min(1, baseAlpha * envelope));
}

export function computeParticleCount(width: number): number {
  if (width <= 0) {
    return 24;
  }
  const scaled = Math.round(width / 28);
  return Math.max(24, Math.min(56, scaled));
}

function createParticle(
  width: number,
  height: number,
  random: () => number,
  spawnAtTop = false,
): Particle {
  const safeWidth = Math.max(width, 320);
  const safeHeight = Math.max(height, 240);
  const colorIndex = Math.floor(random() * PARTICLE_PALETTE.length);

  return {
    x: random() * safeWidth,
    y: spawnAtTop ? random() * (safeHeight * 0.08) : random() * safeHeight,
    radius: 1.4 + random() * 2.1,
    speedY: 0.45 + random() * 0.95,
    driftX: (random() - 0.5) * 0.25,
    color: PARTICLE_PALETTE[colorIndex] ?? '#60a5fa',
    baseAlpha: 0.55 + random() * 0.35,
  };
}

export function stepParticles(
  particles: Particle[],
  width: number,
  height: number,
  random: () => number = Math.random,
): void {
  const safeWidth = Math.max(width, 320);
  const safeHeight = Math.max(height, 240);

  for (const particle of particles) {
    particle.y += particle.speedY;
    particle.x += particle.driftX;

    if (particle.x < -8) {
      particle.x = safeWidth + 8;
    } else if (particle.x > safeWidth + 8) {
      particle.x = -8;
    }

    if (particle.y > safeHeight + particle.radius * 2) {
      particle.y = -particle.radius * 2;
      particle.x = random() * safeWidth;
    }
  }
}

export function createLoadingParticlesController(
  canvas: HTMLCanvasElement,
  env: LoadingParticlesEnvironment = {},
): LoadingParticlesController {
  const ctx = canvas.getContext('2d');
  const random = env.random ?? Math.random;

  const raf =
    env.requestAnimationFrame ??
    ((cb: FrameRequestCallback) => window.requestAnimationFrame(cb));
  const cancelRaf =
    env.cancelAnimationFrame ?? ((id: number) => window.cancelAnimationFrame(id));

  const addResizeListener =
    env.addResizeListener ??
    ((listener: () => void) => window.addEventListener('resize', listener));
  const removeResizeListener =
    env.removeResizeListener ??
    ((listener: () => void) => window.removeEventListener('resize', listener));

  const prefersReducedMotion =
    env.prefersReducedMotion ??
    (() =>
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches);

  const getDevicePixelRatio =
    env.getDevicePixelRatio ??
    (() => (typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1));

  const getViewportSize =
    env.getViewportSize ??
    (() => ({
      width:
        canvas.clientWidth ||
        (typeof window !== 'undefined' ? window.innerWidth : 1024),
      height:
        canvas.clientHeight ||
        (typeof window !== 'undefined' ? window.innerHeight : 768),
    }));

  let running = false;
  let rafId: number | null = null;
  let resizeListenerAttached = false;
  let viewportWidth = 0;
  let viewportHeight = 0;
  let particles: Particle[] = [];

  const drawFrame = (): void => {
    if (!ctx) {
      return;
    }

    ctx.clearRect(0, 0, viewportWidth, viewportHeight);

    for (const particle of particles) {
      const alpha = computeParticleOpacity(
        particle.y,
        viewportHeight,
        particle.baseAlpha,
      );
      if (alpha <= 0.01) {
        continue;
      }

      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.fillStyle = particle.color;
      ctx.beginPath();
      ctx.arc(particle.x, particle.y, particle.radius, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
  };

  const resize = (): void => {
    const size = getViewportSize();
    viewportWidth = Math.max(1, size.width);
    viewportHeight = Math.max(1, size.height);

    const dpr = Math.min(2, Math.max(1, getDevicePixelRatio()));
    canvas.width = Math.round(viewportWidth * dpr);
    canvas.height = Math.round(viewportHeight * dpr);

    if (ctx && typeof ctx.setTransform === 'function') {
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }

    const desiredCount = computeParticleCount(viewportWidth);
    if (particles.length !== desiredCount) {
      particles = Array.from({ length: desiredCount }, () =>
        createParticle(viewportWidth, viewportHeight, random, false),
      );
    }

    drawFrame();
  };

  const handleResize = (): void => {
    resize();
  };

  const tick = (): void => {
    if (!running) {
      return;
    }

    stepParticles(particles, viewportWidth, viewportHeight, random);
    drawFrame();
    rafId = raf(tick);
  };

  const start = (): void => {
    if (running) {
      return;
    }

    running = true;
    resize();

    if (!resizeListenerAttached) {
      addResizeListener(handleResize);
      resizeListenerAttached = true;
    }

    // Respect prefers-reduced-motion: draw one static ambient frame with 0 RAF loops
    if (prefersReducedMotion()) {
      return;
    }

    rafId = raf(tick);
  };

  const stop = (): void => {
    running = false;

    if (rafId !== null) {
      cancelRaf(rafId);
      rafId = null;
    }

    if (resizeListenerAttached) {
      removeResizeListener(handleResize);
      resizeListenerAttached = false;
    }

    if (ctx) {
      ctx.clearRect(0, 0, viewportWidth, viewportHeight);
    }
  };

  return {
    start,
    stop,
    resize,
    isRunning: () => running,
    getParticles: () => particles,
  };
}
