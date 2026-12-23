import type { UserPublic } from './user.js';

/**
 * Authentication request and response DTOs.
 *
 * Refresh tokens are carried exclusively via HttpOnly cookies and are never
 * exposed in JSON response DTOs. Access tokens are short-lived Bearer JWTs.
 */

export interface RegisterInput {
  name: string;
  email: string;
  password: string;
}

export interface SanitizedRegisterPayload {
  name: string;
  email: string;
  password: string;
}

export interface LoginInput {
  email: string;
  password: string;
}

export interface SanitizedLoginPayload {
  email: string;
  password: string;
}

export interface AuthSessionPayload {
  accessToken: string;
  tokenType: 'Bearer';
  expiresInSeconds: number;
  user: UserPublic;
}

export interface LogoutConfirmationPayload {
  loggedOut: true;
}

export interface LogoutAllConfirmationPayload {
  loggedOut: true;
  revokedCount: number;
}

export interface ChangePasswordInput {
  currentPassword: string;
  newPassword: string;
}

export interface SanitizedChangePasswordPayload {
  currentPassword: string;
  newPassword: string;
}

export interface ChangePasswordConfirmationPayload {
  passwordChanged: true;
  revokedSessionCount: number;
}
