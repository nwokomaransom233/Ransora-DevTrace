/**
 * Canonical REST API envelope and error code contracts shared across
 * the Express backend and React frontend.
 */

export type ApiErrorCode =
  | 'VALIDATION_ERROR'
  | 'INVALID_JSON'
  | 'PAYLOAD_TOO_LARGE'
  | 'RATE_LIMITED'
  | 'UNAUTHORIZED'
  | 'INVALID_CREDENTIALS'
  | 'TOKEN_EXPIRED'
  | 'TOKEN_INVALID'
  | 'FORBIDDEN'
  | 'ACCOUNT_DISABLED'
  | 'EMAIL_CONFLICT'
  | 'SUPER_ADMIN_ALREADY_EXISTS'
  | 'SELF_MODIFICATION_FORBIDDEN'
  | 'NOT_FOUND'
  | 'USER_NOT_FOUND'
  | 'PROJECT_NOT_FOUND'
  | 'PROJECT_NAME_CONFLICT'
  | 'PROJECT_HAS_TASKS'
  | 'MEMBER_NOT_FOUND'
  | 'MEMBER_ALREADY_EXISTS'
  | 'OWNER_ROLE_IMMUTABLE'
  | 'TASK_NOT_FOUND'
  | 'NOTIFICATION_NOT_FOUND'
  | 'DATABASE_UNAVAILABLE'
  | 'INTERNAL_SERVER_ERROR'
  | 'NETWORK_ERROR';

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
  code: ApiErrorCode | (string & {});
  message: string;
  details?: string[];
}

export interface ApiErrorResponse {
  success: false;
  error: ApiErrorPayload;
}

export type ApiResponse<TData, TMeta = undefined> =
  ApiSuccessResponse<TData, TMeta> | ApiErrorResponse;
