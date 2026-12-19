import { useCallback, useEffect, useRef, useState } from 'react';
import type { HealthStatusPayload } from '@ransora/shared';

import { isAbortError } from '../api/apiClient';
import { checkHealth } from '../api/healthApi';
import type { ApiConnectionBadgeState } from '../components/layout/Topbar';
import { type HookErrorState, normalizeHookError } from './hookErrors';

export type { ApiConnectionBadgeState };

export interface UseHealthOptions {
  readonly autoCheck?: boolean;
}

export interface UseHealthResult {
  readonly apiStatus: ApiConnectionBadgeState;
  readonly health: HealthStatusPayload | null;
  readonly isChecking: boolean;
  readonly error: HookErrorState | null;
  readonly refresh: () => Promise<HealthStatusPayload | null>;
}

/**
 * Checks Express API and PostgreSQL 17 connectivity via GET /api/health.
 * Safely handles AbortError cancellations, prevents stale responses from
 * overwriting newer state, and aborts pending requests on unmount.
 */
export function useHealth(options: UseHealthOptions = {}): UseHealthResult {
  const { autoCheck = true } = options;

  const [apiStatus, setApiStatus] = useState<ApiConnectionBadgeState>('idle');
  const [health, setHealth] = useState<HealthStatusPayload | null>(null);
  const [isChecking, setIsChecking] = useState(false);
  const [error, setError] = useState<HookErrorState | null>(null);

  const mountedRef = useRef(true);
  const requestIdRef = useRef(0);
  const abortControllerRef = useRef<AbortController | null>(null);

  const refresh = useCallback(async (): Promise<HealthStatusPayload | null> => {
    abortControllerRef.current?.abort();
    const controller = new AbortController();
    abortControllerRef.current = controller;

    const requestId = ++requestIdRef.current;

    if (mountedRef.current) {
      setIsChecking(true);
      setError(null);
    }

    try {
      const payload = await checkHealth({ signal: controller.signal });

      if (!mountedRef.current || requestId !== requestIdRef.current) {
        return null;
      }

      setHealth(payload);
      setApiStatus(payload.database === 'connected' ? 'online' : 'offline');
      setError(null);
      return payload;
    } catch (err) {
      if (isAbortError(err, controller.signal)) {
        return null;
      }

      if (!mountedRef.current || requestId !== requestIdRef.current) {
        return null;
      }

      setHealth(null);
      setApiStatus('offline');
      setError(
        normalizeHookError(
          err,
          'Unable to verify API and database connectivity.',
        ),
      );
      return null;
    } finally {
      if (mountedRef.current && requestId === requestIdRef.current) {
        setIsChecking(false);
      }
      if (abortControllerRef.current === controller) {
        abortControllerRef.current = null;
      }
    }
  }, []);

  useEffect(() => {
    mountedRef.current = true;

    if (autoCheck) {
      void refresh();
    }

    return () => {
      mountedRef.current = false;
      abortControllerRef.current?.abort();
      abortControllerRef.current = null;
    };
  }, [autoCheck, refresh]);

  return {
    apiStatus,
    health,
    isChecking,
    error,
    refresh,
  };
}
