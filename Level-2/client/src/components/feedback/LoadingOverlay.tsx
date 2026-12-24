import { useEffect, useRef } from 'react';

import { createLoadingParticlesController } from './loadingParticles';

export interface LoadingOverlayProps {
  readonly isLoading: boolean;
  readonly message?: string;
}

/**
 * Full-screen deep-black loading overlay displaying the luminous ring and
 * multicoloured falling particles only when an actual asynchronous operation
 * is active. Cleans up its canvas RAF loop and resize listener on unmount.
 */
export function LoadingOverlay({
  isLoading,
  message = 'Syncing workspace data...',
}: LoadingOverlayProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    if (!isLoading || !canvasRef.current) {
      return;
    }

    const controller = createLoadingParticlesController(canvasRef.current);
    controller.start();

    return () => {
      controller.stop();
    };
  }, [isLoading]);

  if (!isLoading) {
    return null;
  }

  return (
    <div
      id="loading-overlay"
      className="loading-overlay"
      role="status"
      aria-live="polite"
      aria-busy="true"
    >
      <canvas
        ref={canvasRef}
        className="loading-particles-canvas"
        aria-hidden="true"
      />
      <div className="loading-content">
        <div className="loading-ring" aria-hidden="true" />
        <p className="loading-label">{message}</p>
      </div>
    </div>
  );
}
