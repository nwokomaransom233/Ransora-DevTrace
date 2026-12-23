import {
  buildPaginationMeta,
  DEFAULT_PAGE_LIMIT,
  type AdminUsersQueryParams,
  type PaginationMeta,
  type UpdateUserRoleInput,
  type UpdateUserStatusInput,
  type UserPublic,
} from '@ransora/shared';

import { httpClient } from './httpClient';

export const adminApi = {
  async listUsers(
    params?: AdminUsersQueryParams,
    signal?: AbortSignal,
  ): Promise<{ items: UserPublic[]; meta: PaginationMeta }> {
    const response = await httpClient.requestEnvelope<UserPublic[], PaginationMeta>(
      '/admin/users',
      {
        query: params
          ? {
              role: params.role,
              isActive: params.isActive,
              limit: params.limit,
              offset: params.offset,
              page: params.page,
            }
          : undefined,
        ...(signal ? { signal } : {}),
      },
    );

    return {
      items: response.data,
      meta:
        response.meta ??
        buildPaginationMeta(
          response.data.length,
          response.data.length,
          params?.limit ?? DEFAULT_PAGE_LIMIT,
          params?.offset ?? 0,
        ),
    };
  },

  updateUserRole(userId: number, input: UpdateUserRoleInput): Promise<UserPublic> {
    return httpClient.request<UserPublic>(`/admin/users/${userId}/role`, {
      method: 'PATCH',
      body: input,
    });
  },

  updateUserStatus(userId: number, input: UpdateUserStatusInput): Promise<UserPublic> {
    return httpClient.request<UserPublic>(`/admin/users/${userId}/status`, {
      method: 'PATCH',
      body: input,
    });
  },
};
