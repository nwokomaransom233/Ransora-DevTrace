import type {
  CollectionMeta,
  UpdateProfileNameInput,
  UserPublic,
  UserSearchQueryParams,
  UserSummary,
} from '@ransora/shared';

import { httpClient } from './httpClient';

export const usersApi = {
  async searchUsers(
    params: UserSearchQueryParams,
    signal?: AbortSignal,
  ): Promise<{ items: UserSummary[]; meta: CollectionMeta }> {
    const response = await httpClient.requestEnvelope<UserSummary[], CollectionMeta>(
      '/users/search',
      {
        query: {
          q: params.q,
          limit: params.limit,
        },
        ...(signal ? { signal } : {}),
      },
    );

    return {
      items: response.data,
      meta: response.meta ?? { count: response.data.length },
    };
  },

  updateMyProfile(input: UpdateProfileNameInput): Promise<UserPublic> {
    return httpClient.request<UserPublic>('/users/me', {
      method: 'PATCH',
      body: input,
    });
  },
};
