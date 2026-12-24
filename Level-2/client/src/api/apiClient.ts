import {
  type ApiErrorCode,
  type ApiErrorResponse,
  type ApiSuccessResponse,
  isPlainObject,
} from '@ransora/shared';

export type HttpMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';

export interface ApiRequestOptions {
  readonly method?: HttpMethod;
  readonly body?: unknown;
  readonly signal?: AbortSignal;
  readonly headers?: HeadersInit;
  readonly baseUrl?: string;
}

export interface ApiCallOptions {
  readonly signal?: AbortSignal;
  readonly baseUrl?: string;
}

const DEFAULT_API_BASE_URL = '/api';

/**
 * Normalises a configured API base URL by trimming whitespace and stripping
 * trailing slashes, falling back to "/api" when unset or empty.
 */
export function resolveApiBaseUrl(
  configuredBaseUrl: string | undefined = import.meta.env.VITE_API_BASE_URL,
): string {
  if (typeof configuredBaseUrl !== 'string') {
    return DEFAULT_API_BASE_URL;
  }

  const trimmed = configuredBaseUrl.trim();
  if (trimmed === '') {
    return DEFAULT_API_BASE_URL;
  }

  const withoutTrailingSlashes = trimmed.replace(/\/+$/, '');
  return withoutTrailingSlashes === '' ? DEFAULT_API_BASE_URL : withoutTrailingSlashes;
}

export const API_BASE_URL = resolveApiBaseUrl();

/**
 * Strongly typed API error preserving HTTP status, backend ApiErrorCode,
 * safe human-readable message, and optional validation details.
 */
export class ApiError extends Error {
  public readonly status: number;
  public readonly code: ApiErrorCode | string;
  public readonly details: readonly string[] | undefined;

  public constructor(
    message: string,
    status: number,
    code: ApiErrorCode | string,
    details?: readonly string[],
  ) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.details = details && details.length > 0 ? [...details] : undefined;
  }
}

export function isApiError(error: unknown): error is ApiError {
  return error instanceof ApiError;
}

export function isApiErrorCode(
  error: unknown,
  code: ApiErrorCode | string,
): error is ApiError {
  return isApiError(error) && error.code === code;
}

export function isAbortError(error: unknown, signal?: AbortSignal): boolean {
  if (error instanceof DOMException && error.name === 'AbortError') {
    return true;
  }

  if (
    typeof error === 'object' &&
    error !== null &&
    'name' in error &&
    error.name === 'AbortError'
  ) {
    return true;
  }

  if (signal?.aborted && error === signal.reason) {
    return true;
  }

  return false;
}

export function encodePathSegment(value: string | number): string {
  return encodeURIComponent(String(value));
}

export function buildQueryString(
  params: Record<string, string | number | undefined | null>,
): string {
  const searchParams = new URLSearchParams();

  for (const [key, rawValue] of Object.entries(params)) {
    if (rawValue === undefined || rawValue === null) {
      continue;
    }
    const value = typeof rawValue === 'string' ? rawValue.trim() : String(rawValue);
    if (value !== '') {
      searchParams.set(key, value);
    }
  }

  const serialized = searchParams.toString();
  return serialized === '' ? '' : `?${serialized}`;
}

function getFallbackErrorCode(status: number): ApiErrorCode {
  if (status === 400) {
    return 'VALIDATION_ERROR';
  }
  if (status === 404) {
    return 'NOT_FOUND';
  }
  if (status === 413) {
    return 'PAYLOAD_TOO_LARGE';
  }
  if (status === 503) {
    return 'DATABASE_UNAVAILABLE';
  }
  return 'INTERNAL_SERVER_ERROR';
}

function extractApiError(
  parsed: Record<string, unknown>,
  status: number,
): ApiError | null {
  if (parsed.success !== false) {
    return null;
  }

  const errorPayload = parsed.error as ApiErrorResponse['error'] | undefined;
  const code =
    isPlainObject(errorPayload) &&
    typeof errorPayload.code === 'string' &&
    errorPayload.code.trim() !== ''
      ? errorPayload.code
      : getFallbackErrorCode(status);

  const message =
    isPlainObject(errorPayload) &&
    typeof errorPayload.message === 'string' &&
    errorPayload.message.trim() !== ''
      ? errorPayload.message
      : `Request failed with status ${status}.`;

  const details =
    isPlainObject(errorPayload) && Array.isArray(errorPayload.details)
      ? errorPayload.details.filter(
          (item): item is string => typeof item === 'string' && item.trim() !== '',
        )
      : undefined;

  return new ApiError(message, status, code, details);
}

function buildRequestUrl(endpoint: string, baseUrlOverride?: string): string {
  const baseUrl = resolveApiBaseUrl(baseUrlOverride);
  const normalizedEndpoint = endpoint.startsWith('/') ? endpoint : `/${endpoint}`;
  return `${baseUrl}${normalizedEndpoint}`;
}

/**
 * Executes an HTTP request against the Express API, validates the standard JSON
 * response envelope, and returns the full typed ApiSuccessResponse.
 *
 * Preserves AbortError cancellations verbatim without misclassifying them as
 * NETWORK_ERROR or INVALID_JSON.
 */
export async function requestEnvelope<TData, TMeta = undefined>(
  endpoint: string,
  options: ApiRequestOptions = {},
): Promise<ApiSuccessResponse<TData, TMeta>> {
  const { method = 'GET', body, signal, headers: customHeaders, baseUrl } = options;
  const url = buildRequestUrl(endpoint, baseUrl);

  const headers = new Headers(customHeaders);
  if (!headers.has('Accept')) {
    headers.set('Accept', 'application/json');
  }

  let serializedBody: string | undefined;
  if (body !== undefined) {
    if (!headers.has('Content-Type')) {
      headers.set('Content-Type', 'application/json');
    }
    serializedBody = JSON.stringify(body);
  }

  let response: Response;
  try {
    response = await fetch(url, {
      method,
      headers,
      body: serializedBody,
      signal,
    });
  } catch (error) {
    if (isAbortError(error, signal)) {
      throw error;
    }

    throw new ApiError(
      'Unable to connect to the Ransora DevTrace API server. Please ensure the backend server is running and try again.',
      0,
      'NETWORK_ERROR',
    );
  }

  let rawText: string;
  try {
    rawText = await response.text();
  } catch (error) {
    if (isAbortError(error, signal)) {
      throw error;
    }

    throw new ApiError(
      'Failed to read the response from the server.',
      response.status,
      'NETWORK_ERROR',
    );
  }

  if (rawText.trim() === '') {
    if (!response.ok) {
      throw new ApiError(
        `Request failed with status ${response.status}.`,
        response.status,
        getFallbackErrorCode(response.status),
      );
    }

    throw new ApiError(
      'Received an empty response from the server.',
      response.status,
      'INVALID_JSON',
    );
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    throw new ApiError(
      'Received an invalid JSON response from the server.',
      response.status,
      'INVALID_JSON',
    );
  }

  if (!isPlainObject(parsed)) {
    if (!response.ok) {
      throw new ApiError(
        `Request failed with status ${response.status}.`,
        response.status,
        getFallbackErrorCode(response.status),
      );
    }

    throw new ApiError(
      'Received an unexpected response format from the server.',
      response.status,
      'INVALID_JSON',
    );
  }

  const envelopeError = extractApiError(parsed, response.status);
  if (envelopeError) {
    throw envelopeError;
  }

  if (!response.ok) {
    throw new ApiError(
      `Request failed with status ${response.status}.`,
      response.status,
      getFallbackErrorCode(response.status),
    );
  }

  if (parsed.success !== true || !('data' in parsed)) {
    throw new ApiError(
      'Received an unexpected response format from the server.',
      response.status,
      'INVALID_JSON',
    );
  }

  return parsed as unknown as ApiSuccessResponse<TData, TMeta>;
}

/**
 * Executes an HTTP request against the Express API and returns the unwrapped
 * `data` payload from the standard ApiSuccessResponse envelope.
 */
export async function apiRequest<TData>(
  endpoint: string,
  options: ApiRequestOptions = {},
): Promise<TData> {
  const envelope = await requestEnvelope<TData>(endpoint, options);
  return envelope.data;
}

export const apiClient = {
  get<TData>(endpoint: string, options: ApiCallOptions = {}): Promise<TData> {
    return apiRequest<TData>(endpoint, { ...options, method: 'GET' });
  },
  post<TData>(
    endpoint: string,
    body: unknown,
    options: ApiCallOptions = {},
  ): Promise<TData> {
    return apiRequest<TData>(endpoint, { ...options, method: 'POST', body });
  },
  put<TData>(
    endpoint: string,
    body: unknown,
    options: ApiCallOptions = {},
  ): Promise<TData> {
    return apiRequest<TData>(endpoint, { ...options, method: 'PUT', body });
  },
  patch<TData>(
    endpoint: string,
    body: unknown,
    options: ApiCallOptions = {},
  ): Promise<TData> {
    return apiRequest<TData>(endpoint, { ...options, method: 'PATCH', body });
  },
  delete<TData>(endpoint: string, options: ApiCallOptions = {}): Promise<TData> {
    return apiRequest<TData>(endpoint, { ...options, method: 'DELETE' });
  },
  requestEnvelope,
} as const;
