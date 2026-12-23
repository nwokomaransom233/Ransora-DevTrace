import type {
  Project,
  SanitizedTransferOwnershipPayload,
  UserPublic,
} from '@ransora/shared';

import { getPrismaClient } from '../config/prisma.ts';
import { AppError } from '../errors/AppError.ts';
import type { PrismaClient } from '../generated/prisma/client.ts';
import type { RealtimePublisher } from '../realtime/realtimeTypes.ts';
import type { NotificationRepository } from '../repositories/notificationRepository.ts';
import type { ProjectMemberRepository } from '../repositories/projectMemberRepository.ts';
import type { ProjectRepository } from '../repositories/projectRepository.ts';
import { runInTransaction } from '../repositories/repositoryUtils.ts';
import type { UserRepository } from '../repositories/userRepository.ts';
import {
  assertActiveActor,
  authorizeProjectAccess,
  requireActiveTargetUser,
} from './projectAuthorization.ts';

export interface ProjectOwnershipServiceDependencies {
  readonly projectRepository: ProjectRepository;
  readonly projectMemberRepository: ProjectMemberRepository;
  readonly userRepository: UserRepository;
  readonly notificationRepository: NotificationRepository;
  readonly resolvePrisma?: () => PrismaClient;
  readonly realtimePublisher?: RealtimePublisher;
}

export interface ProjectOwnershipService {
  transferOwnership(
    actor: UserPublic,
    projectId: number,
    payload: SanitizedTransferOwnershipPayload,
  ): Promise<Project>;
}

/**
 * Atomic, row-locked project ownership transfer service.
 * Ensures only the current verified active owner may transfer ownership to an
 * eligible active project collaborator, demoting the outgoing owner to `'editor'`
 * inside the same database transaction.
 */
export function createProjectOwnershipService(
  deps: ProjectOwnershipServiceDependencies,
): ProjectOwnershipService {
  const resolvePrisma = deps.resolvePrisma ?? getPrismaClient;

  return {
    async transferOwnership(
      actor: UserPublic,
      projectId: number,
      payload: SanitizedTransferOwnershipPayload,
    ): Promise<Project> {
      const committed = await runInTransaction(resolvePrisma, async (tx) => {
        // Lock project row FIRST so concurrent transfer requests serialize cleanly
        const { projectInfo } = await authorizeProjectAccess(
          {
            projectRepository: deps.projectRepository,
            projectMemberRepository: deps.projectMemberRepository,
          },
          projectId,
          actor.id,
          ['owner'],
          tx,
          {
            lockProject: true,
            deniedMessage:
              'Only the current project owner can transfer project ownership.',
          },
        );

        const liveActor = await assertActiveActor(deps.userRepository, actor, tx);
        if (projectInfo.ownerId !== liveActor.id) {
          throw new AppError(
            403,
            'FORBIDDEN',
            'Only the current project owner can transfer project ownership.',
          );
        }

        if (payload.newOwnerId === liveActor.id) {
          throw new AppError(
            400,
            'VALIDATION_ERROR',
            'Selected user is already the project owner.',
          );
        }

        await requireActiveTargetUser(
          deps.userRepository,
          payload.newOwnerId,
          tx,
          'Disabled user accounts cannot receive project ownership.',
        );

        const destinationMembership = await deps.projectMemberRepository.getMemberRole(
          projectId,
          payload.newOwnerId,
          tx,
        );
        if (destinationMembership === null) {
          throw new AppError(
            400,
            'VALIDATION_ERROR',
            'Destination owner must already be an active member of the project.',
          );
        }

        const transferred = await deps.projectRepository.transferOwnership(
          projectId,
          payload.newOwnerId,
          tx,
          { expectedOwnerId: liveActor.id },
        );
        if (!transferred) {
          throw new AppError(404, 'PROJECT_NOT_FOUND', 'Project was not found.');
        }

        const notification = await deps.notificationRepository.createNotification(
          {
            recipientId: payload.newOwnerId,
            actorId: liveActor.id,
            projectId,
            taskId: null,
            type: 'project_role_updated',
            message: `${liveActor.name} transferred ownership of project "${transferred.name}" to you.`,
          },
          tx,
        );

        return { transferred, notification };
      });

      deps.realtimePublisher?.publishNotificationCreated(committed.notification);
      return committed.transferred;
    },
  };
}
