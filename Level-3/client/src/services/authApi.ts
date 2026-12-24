import type {
  AuthSessionPayload,
  ChangePasswordConfirmationPayload,
  ChangePasswordInput,
  LoginInput,
  LogoutAllConfirmationPayload,
  LogoutConfirmationPayload,
  RegisterInput,
  UserPublic,
} from '@ransora/shared';

import { httpClient } from './httpClient';

export const authApi = {
  register(input: RegisterInput): Promise<AuthSessionPayload> {
    return httpClient.request<AuthSessionPayload>('/auth/register', {
      method: 'POST',
      body: input,
      skipAuth: true,
      skipAuthRefresh: true,
    });
  },

  login(input: LoginInput): Promise<AuthSessionPayload> {
    return httpClient.request<AuthSessionPayload>('/auth/login', {
      method: 'POST',
      body: input,
      skipAuth: true,
      skipAuthRefresh: true,
    });
  },

  refresh(signal?: AbortSignal): Promise<AuthSessionPayload> {
    return httpClient.request<AuthSessionPayload>('/auth/refresh', {
      method: 'POST',
      skipAuth: true,
      skipAuthRefresh: true,
      ...(signal ? { signal } : {}),
    });
  },

  logout(): Promise<LogoutConfirmationPayload> {
    return httpClient.request<LogoutConfirmationPayload>('/auth/logout', {
      method: 'POST',
      skipAuthRefresh: true,
    });
  },

  logoutAll(): Promise<LogoutAllConfirmationPayload> {
    return httpClient.request<LogoutAllConfirmationPayload>('/auth/logout-all', {
      method: 'POST',
      skipAuthRefresh: true,
    });
  },

  getMe(signal?: AbortSignal): Promise<UserPublic> {
    return httpClient.request<UserPublic>('/auth/me', {
      ...(signal ? { signal } : {}),
    });
  },

  changePassword(input: ChangePasswordInput): Promise<ChangePasswordConfirmationPayload> {
    return httpClient.request<ChangePasswordConfirmationPayload>(
      '/auth/change-password',
      {
        method: 'POST',
        body: input,
        skipAuthRefresh: true,
      },
    );
  },
};
