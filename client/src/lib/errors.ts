import type { ApiErrorCode } from '@ransora/shared';

export class ApiClientError extends Error {
  readonly status: number;
  readonly code: ApiErrorCode | (string & {});
  readonly details: readonly string[];

  constructor(
    message: string,
    options: {
      status: number;
      code: ApiErrorCode | (string & {});
      details?: readonly string[];
    },
  ) {
    super(message);
    this.name = 'ApiClientError';
    this.status = options.status;
    this.code = options.code;
    this.details = options.details ?? [];
  }
}

export interface NormalizedUiError {
  readonly message: string;
  readonly code?: string;
  readonly status?: number;
  readonly details: readonly string[];
}

export function isAbortError(error: unknown): boolean {
  return error instanceof DOMException
    ? error.name === 'AbortError'
    : error instanceof Error && error.name === 'AbortError';
}

export function normalizeError(
  error: unknown,
  fallbackMessage = 'An unexpected request error occurred.',
): NormalizedUiError {
  if (error instanceof ApiClientError) {
    return {
      message: error.message,
      code: error.code,
      status: error.status,
      details: error.details,
    };
  }

  if (error instanceof Error && error.message.trim().length > 0) {
    return {
      message: error.message,
      details: [],
    };
  }

  return {
    message: fallbackMessage,
    details: [],
  };
}
