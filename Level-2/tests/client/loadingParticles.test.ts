import { describe, expect, it, vi } from 'vitest';

import {
  computeParticleCount,
  computeParticleOpacity,
  createLoadingParticlesController,
  PARTICLE_PALETTE,
  stepParticles,
} from '../../client/src/components/feedback/loadingParticles';

function createMockCanvas() {
  const ctx = {
    clearRect: vi.fn(),
    save: vi.fn(),
    restore: vi.fn(),
    beginPath: vi.fn(),
    arc: vi.fn(),
    fill: vi.fn(),
    setTransform: vi.fn(),
    globalAlpha: 1,
    fillStyle: '',
  };

  const canvas = {
    width: 0,
    height: 0,
    clientWidth: 1024,
    clientHeight: 768,
    getContext: vi.fn(() => ctx),
  } as unknown as HTMLCanvasElement;

  return { canvas, ctx };
}

describe('loadingParticles canvas engine', () => {
  it('applies smooth top-18% fade-in and bottom-22% fade-out opacity curve', () => {
    expect(computeParticleOpacity(0, 1000, 0.8)).toBe(0);
    expect(computeParticleOpacity(90, 1000, 0.8)).toBeCloseTo(0.4, 2);
    expect(computeParticleOpacity(500, 1000, 0.8)).toBeCloseTo(0.8, 2);
    expect(computeParticleOpacity(890, 1000, 0.8)).toBeCloseTo(0.4, 2);
    expect(computeParticleOpacity(1000, 1000, 0.8)).toBe(0);
    expect(computeParticleOpacity(100, 0, 0.8)).toBe(0);
  });

  it('steps particles downward and recycles particles passing the bottom edge', () => {
    const particles = [
      {
        x: 100,
        y: 238,
        radius: 2,
        speedY: 10,
        driftX: 0.2,
        color: PARTICLE_PALETTE[0],
        baseAlpha: 0.8,
      },
    ];

    stepParticles(particles, 800, 240, () => 0.5);
    expect(particles[0]?.y).toBe(-4);
    expect(particles[0]?.x).toBe(400);
  });

  it('prevents duplicate RAF loops on repeated start() and tears down resize listeners on stop()', () => {
    const { canvas } = createMockCanvas();
    let rafCount = 0;
    const raf = vi.fn(() => ++rafCount);
    const cancelRaf = vi.fn();
    const addResize = vi.fn();
    const removeResize = vi.fn();

    const controller = createLoadingParticlesController(canvas, {
      requestAnimationFrame: raf,
      cancelAnimationFrame: cancelRaf,
      addResizeListener: addResize,
      removeResizeListener: removeResize,
      prefersReducedMotion: () => false,
      getDevicePixelRatio: () => 1,
      getViewportSize: () => ({ width: 1024, height: 768 }),
    });

    controller.start();
    controller.start();

    expect(controller.isRunning()).toBe(true);
    expect(raf).toHaveBeenCalledTimes(1);
    expect(addResize).toHaveBeenCalledTimes(1);

    controller.stop();
    expect(controller.isRunning()).toBe(false);
    expect(cancelRaf).toHaveBeenCalledWith(1);
    expect(removeResize).toHaveBeenCalledTimes(1);
  });

  it('respects prefers-reduced-motion by drawing one static frame with 0 RAF frames', () => {
    const { canvas, ctx } = createMockCanvas();
    const raf = vi.fn(() => 1);
    const addResize = vi.fn();
    const removeResize = vi.fn();

    const controller = createLoadingParticlesController(canvas, {
      requestAnimationFrame: raf,
      cancelAnimationFrame: vi.fn(),
      addResizeListener: addResize,
      removeResizeListener: removeResize,
      prefersReducedMotion: () => true,
      getDevicePixelRatio: () => 1,
      getViewportSize: () => ({ width: 1024, height: 768 }),
    });

    controller.start();
    expect(raf).not.toHaveBeenCalled();
    expect(ctx.clearRect).toHaveBeenCalled();
    expect(controller.getParticles().length).toBe(computeParticleCount(1024));

    controller.stop();
    expect(removeResize).toHaveBeenCalledTimes(1);
  });

  it('scales canvas buffer cleanly for HiDPI displays (capped at 2x)', () => {
    const { canvas, ctx } = createMockCanvas();
    let width = 800;
    let height = 600;

    const controller = createLoadingParticlesController(canvas, {
      requestAnimationFrame: vi.fn(() => 1),
      cancelAnimationFrame: vi.fn(),
      addResizeListener: vi.fn(),
      removeResizeListener: vi.fn(),
      prefersReducedMotion: () => true,
      getDevicePixelRatio: () => 3,
      getViewportSize: () => ({ width, height }),
    });

    controller.resize();
    expect(canvas.width).toBe(1600);
    expect(canvas.height).toBe(1200);
    expect(ctx.setTransform).toHaveBeenCalledWith(2, 0, 0, 2, 0, 0);

    width = 375;
    height = 812;
    controller.resize();
    expect(canvas.width).toBe(750);
    expect(canvas.height).toBe(1624);
  });
});
