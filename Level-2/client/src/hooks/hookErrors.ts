import { isApiError } from '../api/apiClient';

/**
 * Normalized, UI-safe error object surfaced by domain data hooks.
 */
export interface HookErrorState {
  readonly code: string;
  readonly message: string;
  readonly details?: readonly string[];
}

/**
 * Converts unknown thrown values into a safe HookErrorState without leaking
 * internal errors, stack traces, or credentials.
 */
export function normalizeHookError(
  error: unknown,
  fallbackMessage = 'An unexpected error occurred. Please try again.',
): HookErrorState {
  if (isApiError(error)) {
    return {
      code: error.code,
      message: error.message,
      ...(error.details && error.details.length > 0
        ? { details: [...error.details] }
        : {}),
    };
  }

  return {
    code: 'INTERNAL_SERVER_ERROR',
    message: fallbackMessage,
  };
}
