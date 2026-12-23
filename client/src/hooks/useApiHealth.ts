import type { ReadinessStatusPayload } from '@ransora/shared';
import { useCallback, useEffect, useState } from 'react';

import { isAbortError } from '../lib/errors';
import { healthApi } from '../services/healthApi';

export type ApiHealthState = 'checking' | 'online' | 'degraded' | 'offline';

export interface UseApiHealthResult {
  readonly state: ApiHealthState;
  readonly payload: ReadinessStatusPayload | null;
  readonly refresh: () => Promise<void>;
}

const HEALTH_POLL_INTERVAL_MS = 30_000;

export function useApiHealth(enabled = true): UseApiHealthResult {
  const [state, setState] = useState<ApiHealthState>(enabled ? 'checking' : 'offline');
  const [payload, setPayload] = useState<ReadinessStatusPayload | null>(null);

  const checkHealth = useCallback(async (signal?: AbortSignal) => {
    try {
      const result = await healthApi.getHealth(signal);
      setPayload(result);
      setState(
        result.status === 'ok' && result.database === 'connected' ? 'online' : 'degraded',
      );
    } catch (error) {
      if (isAbortError(error)) {
        return;
      }
      setPayload(null);
      setState('offline');
    }
  }, []);

  useEffect(() => {
    if (!enabled) {
      return;
    }

    const controller = new AbortController();
    void checkHealth(controller.signal);

    const intervalId = setInterval(() => {
      void checkHealth(controller.signal);
    }, HEALTH_POLL_INTERVAL_MS);

    return () => {
      controller.abort();
      clearInterval(intervalId);
    };
  }, [checkHealth, enabled]);

  const refresh = useCallback(async () => {
    await checkHealth();
  }, [checkHealth]);

  return { state, payload, refresh };
}
