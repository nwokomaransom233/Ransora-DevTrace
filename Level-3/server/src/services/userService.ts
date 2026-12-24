import type { UserPublic, UserSearchQueryParams, UserSummary } from '@ransora/shared';

import { AppError } from '../errors/AppError.ts';
import type { UserRepository } from '../repositories/userRepository.ts';
import { assertActiveActor } from './projectAuthorization.ts';

export interface UserServiceDependencies {
  readonly userRepository: UserRepository;
}

export interface UserService {
  searchCollaborators(
    actor: UserPublic,
    query: UserSearchQueryParams,
  ): Promise<UserSummary[]>;
  updateProfileName(actor: UserPublic, name: string): Promise<UserPublic>;
}

/**
 * Authenticated user directory and self-service profile name service.
 * Strictly returns public `UserSummary` / `UserPublic` projections (never credentials)
 * and prevents profile updates from touching roles or activation status.
 */
export function createUserService(deps: UserServiceDependencies): UserService {
  return {
    async searchCollaborators(
      actor: UserPublic,
      query: UserSearchQueryParams,
    ): Promise<UserSummary[]> {
      const liveActor = await assertActiveActor(deps.userRepository, actor);
      return deps.userRepository.searchDirectory(query, { excludeUserId: liveActor.id });
    },

    async updateProfileName(actor: UserPublic, name: string): Promise<UserPublic> {
      const liveActor = await assertActiveActor(deps.userRepository, actor);
      const updated = await deps.userRepository.updateProfile(liveActor.id, { name });
      if (!updated) {
        throw new AppError(
          401,
          'TOKEN_INVALID',
          'Authenticated user account no longer exists.',
        );
      }
      return updated;
    },
  };
}
