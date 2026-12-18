/**
 * Canonical REST API envelope and error code contracts shared across
 * the Express 5 backend and React frontend.
 */

export type ApiErrorCode =
  | 'VALIDATION_ERROR'
  | 'INVALID_JSON'
  | 'PAYLOAD_TOO_LARGE'
  | 'NOT_FOUND'
  | 'TASK_NOT_FOUND'
  | 'PROJECT_NOT_FOUND'
  | 'PROJECT_NAME_CONFLICT'
  | 'PROJECT_HAS_TASKS'
  | 'DATABASE_UNAVAILABLE'
  | 'INTERNAL_SERVER_ERROR'
  | 'NETWORK_ERROR';

export interface CollectionMeta {
  count: number;
}

export interface DeleteConfirmationPayload {
  id: number;
  deleted: true;
}

export interface ApiSuccessResponse<TData, TMeta = undefined> {
  success: true;
  data: TData;
  meta?: TMeta;
  message?: string;
}

export interface ApiErrorPayload {
  code: ApiErrorCode | string;
  message: string;
  details?: string[];
}

export interface ApiErrorResponse {
  success: false;
  error: ApiErrorPayload;
}

export type ApiResponse<TData, TMeta = undefined> =
  | ApiSuccessResponse<TData, TMeta>
  | ApiErrorResponse;
