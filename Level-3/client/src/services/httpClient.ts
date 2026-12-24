import type { ApiErrorResponse, ApiSuccessResponse } from '@ransora/shared';

import { getApiBaseUrl } from '../lib/env';
import { ApiClientError } from '../lib/errors';

export type QueryParamValue = string | number | boolean | null | undefined;

export interface ApiRequestOptions {
  readonly method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  readonly query?: Readonly<Record<string, QueryParamValue>>;
  readonly body?: unknown;
  readonly signal?: AbortSignal;
  readonly skipAuth?: boolean;
  readonly skipAuthRefresh?: boolean;
}

export interface ApiAuthBridge {
  getAccessToken: () => string | null;
  refreshAccessToken: () => Promise<string | null>;
  onAccountDisabled?: (message: string) => void;
}

let activeAuthBridge: ApiAuthBridge = {
  getAccessToken: () => null,
  refreshAccessToken: () => Promise.resolve(null),
};

export function configureApiAuthBridge(bridge: ApiAuthBridge): void {
  activeAuthBridge = bridge;
}

function buildUrl(
  baseUrl: string,
  path: string,
  query?: Readonly<Record<string, QueryParamValue>>,
): string {
  const normalizedPath = path.startsWith('/') ? path : `/${path}`;
  const url = `${baseUrl}${normalizedPath}`;

  if (!query) {
    return url;
  }

  const searchParams = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value === undefined || value === null || value === '') {
      continue;
    }
    searchParams.set(key, String(value));
  }

  const queryString = searchParams.toString();
  return queryString.length > 0 ? `${url}?${queryString}` : url;
}

function isErrorEnvelope(payload: unknown): payload is ApiErrorResponse {
  return (
    typeof payload === 'object' &&
    payload !== null &&
    'success' in payload &&
    (payload as { success?: unknown }).success === false &&
    'error' in payload
  );
}

function isSuccessEnvelope<TData, TMeta>(
  payload: unknown,
): payload is ApiSuccessResponse<TData, TMeta> {
  return (
    typeof payload === 'object' &&
    payload !== null &&
    'success' in payload &&
    (payload as { success?: unknown }).success === true &&
    'data' in payload
  );
}

async function parseJsonSafe(response: Response): Promise<unknown> {
  const contentType = response.headers.get('content-type') ?? '';
  if (!contentType.includes('application/json')) {
    return null;
  }

  try {
    return await response.json();
  } catch {
    return null;
  }
}

export class HttpClient {
  private readonly getBaseUrl: () => string;

  constructor(getBaseUrl: () => string = getApiBaseUrl) {
    this.getBaseUrl = getBaseUrl;
  }

  async requestEnvelope<TData, TMeta = undefined>(
    path: string,
    options: ApiRequestOptions = {},
  ): Promise<ApiSuccessResponse<TData, TMeta>> {
    return this.executeRequest<TData, TMeta>(path, options, false);
  }

  async request<TData>(path: string, options: ApiRequestOptions = {}): Promise<TData> {
    const envelope = await this.requestEnvelope<TData>(path, options);
    return envelope.data;
  }

  private async executeRequest<TData, TMeta>(
    path: string,
    options: ApiRequestOptions,
    isRetryAfterRefresh: boolean,
  ): Promise<ApiSuccessResponse<TData, TMeta>> {
    const method = options.method ?? 'GET';
    const url = buildUrl(this.getBaseUrl(), path, options.query);

    const headers: Record<string, string> = {
      Accept: 'application/json',
    };

    if (!options.skipAuth) {
      const token = activeAuthBridge.getAccessToken();
      if (token) {
        headers.Authorization = `Bearer ${token}`;
      }
    }

    const requestInit: RequestInit = {
      method,
      headers,
      credentials: 'include',
      ...(options.signal ? { signal: options.signal } : {}),
    };

    if (options.body !== undefined) {
      headers['Content-Type'] = 'application/json';
      requestInit.body = JSON.stringify(options.body);
    }

    let response: Response;
    try {
      response = await fetch(url, requestInit);
    } catch (error) {
      if (
        error instanceof DOMException
          ? error.name === 'AbortError'
          : error instanceof Error && error.name === 'AbortError'
      ) {
        throw error;
      }

      throw new ApiClientError(
        'Unable to reach the server. Please verify your connection and retry.',
        {
          status: 0,
          code: 'NETWORK_ERROR',
        },
      );
    }

    const parsedBody = await parseJsonSafe(response);

    if (response.ok && isSuccessEnvelope<TData, TMeta>(parsedBody)) {
      return parsedBody;
    }

    const apiError = isErrorEnvelope(parsedBody) ? parsedBody.error : undefined;
    const errorCode = apiError?.code ?? 'INTERNAL_SERVER_ERROR';
    const errorMessage =
      apiError?.message ??
      (response.ok
        ? 'Received an unexpected response format from the server.'
        : `Request failed with status ${response.status}.`);
    const errorDetails = apiError?.details ?? [];

    if (errorCode === 'ACCOUNT_DISABLED') {
      activeAuthBridge.onAccountDisabled?.(errorMessage);
    }

    const shouldAttemptRefresh =
      response.status === 401 &&
      !isRetryAfterRefresh &&
      !options.skipAuth &&
      !options.skipAuthRefresh &&
      (errorCode === 'TOKEN_EXPIRED' || errorCode === 'UNAUTHORIZED');

    if (shouldAttemptRefresh) {
      const refreshedToken = await activeAuthBridge.refreshAccessToken();
      if (refreshedToken) {
        return this.executeRequest<TData, TMeta>(path, options, true);
      }
    }

    throw new ApiClientError(errorMessage, {
      status: response.status,
      code: errorCode,
      details: errorDetails,
    });
  }
}

export const httpClient = new HttpClient();
