import { useEffect, useRef } from 'react';

import { BrandIcon } from './BrandIcon';
import { createLoadingParticlesController } from './loadingParticles';

export interface LoadingOverlayProps {
  readonly isLoading?: boolean;
  readonly message?: string;
}

/**
 * Full-screen deep-black loading overlay restored from Level 1 & Level 2,
 * displaying the luminous ring, custom DevTrace mark, and multicoloured
 * falling particles while the app initializes or lazy routes load.
 */
export function LoadingOverlay({
  isLoading = true,
  message = 'Loading Ransora DevTrace...',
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
      <canvas ref={canvasRef} className="loading-particles-canvas" aria-hidden="true" />
      <div className="loading-content">
        <div className="loading-ring-wrap" aria-hidden="true">
          <div className="loading-ring" />
          <div className="loading-ring-icon">
            <BrandIcon size={34} />
          </div>
        </div>
        <p className="loading-label">{message}</p>
      </div>
    </div>
  );
}
