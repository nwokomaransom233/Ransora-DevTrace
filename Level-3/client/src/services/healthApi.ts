import type { ReadinessStatusPayload } from '@ransora/shared';

import { httpClient } from './httpClient';

export const healthApi = {
  getHealth(signal?: AbortSignal): Promise<ReadinessStatusPayload> {
    return httpClient.request<ReadinessStatusPayload>('/health', {
      skipAuth: true,
      skipAuthRefresh: true,
      ...(signal ? { signal } : {}),
    });
  },
};
