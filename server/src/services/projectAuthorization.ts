import type { ProjectRole, UserPublic } from '@ransora/shared';

import { AppError } from '../errors/AppError.ts';
import type { ProjectMemberRepository } from '../repositories/projectMemberRepository.ts';
import type {
  ProjectOwnershipInfo,
  ProjectRepository,
} from '../repositories/projectRepository.ts';
import type { PrismaExecutor } from '../repositories/repositoryUtils.ts';
import type { UserRepository } from '../repositories/userRepository.ts';

export interface ProjectAuthorizationContext {
  readonly projectInfo: ProjectOwnershipInfo;
  readonly role: ProjectRole;
}

/**
 * Verifies against the authoritative database user record that the acting user
 * still exists and remains active. Never allows disabled or deleted users to
 * execute domain service operations even with a pre-existing token or DTO.
 */
export async function assertActiveActor(
  userRepository: Pick<UserRepository, 'findById'>,
  actor: UserPublic,
  tx?: PrismaExecutor,
): Promise<UserPublic> {
  if (!actor.isActive) {
    throw new AppError(403, 'ACCOUNT_DISABLED', 'This user account has been disabled.');
  }

  const liveActor = await userRepository.findById(actor.id, tx);
  if (!liveActor) {
    throw new AppError(
      401,
      'TOKEN_INVALID',
      'Authenticated user account no longer exists.',
    );
  }

  if (!liveActor.isActive) {
    throw new AppError(403, 'ACCOUNT_DISABLED', 'This user account has been disabled.');
  }

  return liveActor;
}

/**
 * Verifies a destination collaborator or assignee exists and is active.
 */
export async function requireActiveTargetUser(
  userRepository: Pick<UserRepository, 'findById'>,
  userId: number,
  tx?: PrismaExecutor,
  disabledMessage = 'Disabled user accounts cannot be selected for this operation.',
): Promise<UserPublic> {
  const user = await userRepository.findById(userId, tx);
  if (!user) {
    throw new AppError(404, 'USER_NOT_FOUND', 'Target user was not found.');
  }

  if (!user.isActive) {
    throw new AppError(400, 'VALIDATION_ERROR', disabledMessage);
  }

  return user;
}

/**
 * Enforces strict project-level RBAC (`project_members`) without granting silent
 * access or ownership to global `admin` or `super_admin` accounts.
 */
export async function authorizeProjectAccess(
  repos: {
    readonly projectRepository: Pick<ProjectRepository, 'findProjectOwnerAndExistence'>;
    readonly projectMemberRepository: Pick<ProjectMemberRepository, 'getMemberRole'>;
  },
  projectId: number,
  userId: number,
  allowedRoles: readonly ProjectRole[],
  tx?: PrismaExecutor,
  options: {
    readonly lockProject?: boolean;
    readonly deniedMessage?: string;
  } = {},
): Promise<ProjectAuthorizationContext> {
  const projectInfo = await repos.projectRepository.findProjectOwnerAndExistence(
    projectId,
    tx,
    options.lockProject ? { lockForUpdate: true } : {},
  );

  if (!projectInfo) {
    throw new AppError(404, 'PROJECT_NOT_FOUND', 'Project was not found.');
  }

  const role = await repos.projectMemberRepository.getMemberRole(projectId, userId, tx);
  if (role === null) {
    throw new AppError(403, 'FORBIDDEN', 'You do not have access to this project.');
  }

  if (!allowedRoles.includes(role)) {
    throw new AppError(
      403,
      'FORBIDDEN',
      options.deniedMessage ??
        'You do not have sufficient project permissions for this operation.',
    );
  }

  return {
    projectInfo,
    role,
  };
}
