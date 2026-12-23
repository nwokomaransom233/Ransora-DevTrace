import {
  isAssignableProjectRole,
  type Notification,
  type ProjectMember,
  type ProjectMembershipSummary,
  type ProjectPermissions,
  type ProjectRole,
  type RemoveProjectMemberConfirmationPayload,
  type SanitizedAddProjectMemberPayload,
  type SanitizedUpdateProjectMemberRolePayload,
  type UserPublic,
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

export type { ProjectMembershipSummary, ProjectPermissions };

export interface ProjectMembershipServiceDependencies {
  readonly projectRepository: ProjectRepository;
  readonly projectMemberRepository: ProjectMemberRepository;
  readonly userRepository: UserRepository;
  readonly notificationRepository: NotificationRepository;
  readonly resolvePrisma?: () => PrismaClient;
  readonly realtimePublisher?: RealtimePublisher;
}

export interface ProjectMembershipService {
  listMembers(actor: UserPublic, projectId: number): Promise<ProjectMember[]>;
  getMyMembership(
    actor: UserPublic,
    projectId: number,
  ): Promise<ProjectMembershipSummary>;
  addMember(
    actor: UserPublic,
    projectId: number,
    payload: SanitizedAddProjectMemberPayload,
  ): Promise<ProjectMember>;
  updateMemberRole(
    actor: UserPublic,
    projectId: number,
    targetUserId: number,
    payload: SanitizedUpdateProjectMemberRolePayload,
  ): Promise<ProjectMember>;
  removeMember(
    actor: UserPublic,
    projectId: number,
    targetUserId: number,
  ): Promise<RemoveProjectMemberConfirmationPayload>;
}

export function getProjectPermissionsForRole(role: ProjectRole): ProjectPermissions {
  const isOwner = role === 'owner';
  const isEditorOrOwner = isOwner || role === 'editor';

  return {
    canRead: true,
    canEditTasks: isEditorOrOwner,
    canManageProject: isOwner,
    canManageMembers: isOwner,
    canTransferOwnership: isOwner,
  };
}

/**
 * Domain service governing project memberships and project-role authorization.
 * Only project owners may add, promote/demote (`editor` | `viewer`), or remove
 * non-owner collaborators; owners cannot be downgraded or orphaned via membership APIs.
 */
export function createProjectMembershipService(
  deps: ProjectMembershipServiceDependencies,
): ProjectMembershipService {
  const resolvePrisma = deps.resolvePrisma ?? getPrismaClient;

  return {
    async listMembers(actor: UserPublic, projectId: number): Promise<ProjectMember[]> {
      const liveActor = await assertActiveActor(deps.userRepository, actor);
      await authorizeProjectAccess(
        {
          projectRepository: deps.projectRepository,
          projectMemberRepository: deps.projectMemberRepository,
        },
        projectId,
        liveActor.id,
        ['owner', 'editor', 'viewer'],
      );

      return deps.projectMemberRepository.listProjectMembers(projectId);
    },

    async getMyMembership(
      actor: UserPublic,
      projectId: number,
    ): Promise<ProjectMembershipSummary> {
      const liveActor = await assertActiveActor(deps.userRepository, actor);
      const { role } = await authorizeProjectAccess(
        {
          projectRepository: deps.projectRepository,
          projectMemberRepository: deps.projectMemberRepository,
        },
        projectId,
        liveActor.id,
        ['owner', 'editor', 'viewer'],
      );

      return {
        projectId,
        userId: liveActor.id,
        role,
        permissions: getProjectPermissionsForRole(role),
      };
    },

    async addMember(
      actor: UserPublic,
      projectId: number,
      payload: SanitizedAddProjectMemberPayload,
    ): Promise<ProjectMember> {
      if (!isAssignableProjectRole(payload.role)) {
        throw new AppError(
          400,
          'VALIDATION_ERROR',
          'Collaborator role must be editor or viewer.',
        );
      }

      const committed = await runInTransaction(resolvePrisma, async (tx) => {
        const liveActor = await assertActiveActor(deps.userRepository, actor, tx);
        await authorizeProjectAccess(
          {
            projectRepository: deps.projectRepository,
            projectMemberRepository: deps.projectMemberRepository,
          },
          projectId,
          liveActor.id,
          ['owner'],
          tx,
          {
            lockProject: true,
            deniedMessage: 'Only the project owner can add project members.',
          },
        );

        if (payload.userId === liveActor.id) {
          throw new AppError(
            409,
            'MEMBER_ALREADY_EXISTS',
            'Project owner is already a member of this project.',
          );
        }

        await requireActiveTargetUser(
          deps.userRepository,
          payload.userId,
          tx,
          'Disabled user accounts cannot be added as project collaborators.',
        );

        const existingRole = await deps.projectMemberRepository.getMemberRole(
          projectId,
          payload.userId,
          tx,
        );
        if (existingRole !== null) {
          throw new AppError(
            409,
            'MEMBER_ALREADY_EXISTS',
            'User is already a member of this project.',
          );
        }

        const created = await deps.projectMemberRepository.addMember(
          projectId,
          payload.userId,
          payload.role,
          tx,
        );

        const notification = await deps.notificationRepository.createNotification(
          {
            recipientId: payload.userId,
            actorId: liveActor.id,
            projectId,
            taskId: null,
            type: 'project_member_added',
            message: `${liveActor.name} added you to a project as ${payload.role}.`,
          },
          tx,
        );

        return { created, notification };
      });

      deps.realtimePublisher?.publishNotificationCreated(committed.notification);
      return committed.created;
    },

    async updateMemberRole(
      actor: UserPublic,
      projectId: number,
      targetUserId: number,
      payload: SanitizedUpdateProjectMemberRolePayload,
    ): Promise<ProjectMember> {
      if (!isAssignableProjectRole(payload.role)) {
        throw new AppError(
          400,
          'VALIDATION_ERROR',
          'Member role may only be updated to editor or viewer.',
        );
      }

      const committed = await runInTransaction(resolvePrisma, async (tx) => {
        const liveActor = await assertActiveActor(deps.userRepository, actor, tx);
        await authorizeProjectAccess(
          {
            projectRepository: deps.projectRepository,
            projectMemberRepository: deps.projectMemberRepository,
          },
          projectId,
          liveActor.id,
          ['owner'],
          tx,
          {
            lockProject: true,
            deniedMessage: 'Only the project owner can update member roles.',
          },
        );

        const existingRole = await deps.projectMemberRepository.getMemberRole(
          projectId,
          targetUserId,
          tx,
        );
        if (existingRole === null) {
          throw new AppError(
            404,
            'MEMBER_NOT_FOUND',
            'Target user is not a member of this project.',
          );
        }

        if (existingRole === 'owner' || targetUserId === liveActor.id) {
          throw new AppError(
            409,
            'OWNER_ROLE_IMMUTABLE',
            'Project owner role cannot be changed via member role updates. Transfer ownership instead.',
          );
        }

        const updated = await deps.projectMemberRepository.updateMemberRole(
          projectId,
          targetUserId,
          payload.role,
          tx,
        );
        if (!updated) {
          throw new AppError(
            404,
            'MEMBER_NOT_FOUND',
            'Target user is not a member of this project.',
          );
        }

        let notification: Notification | null = null;
        if (existingRole !== payload.role) {
          notification = await deps.notificationRepository.createNotification(
            {
              recipientId: targetUserId,
              actorId: liveActor.id,
              projectId,
              taskId: null,
              type: 'project_role_updated',
              message: `${liveActor.name} updated your project role from ${existingRole} to ${payload.role}.`,
            },
            tx,
          );
        }

        return { updated, notification };
      });

      if (committed.notification) {
        deps.realtimePublisher?.publishNotificationCreated(committed.notification);
      }

      return committed.updated;
    },

    async removeMember(
      actor: UserPublic,
      projectId: number,
      targetUserId: number,
    ): Promise<RemoveProjectMemberConfirmationPayload> {
      return runInTransaction(resolvePrisma, async (tx) => {
        const liveActor = await assertActiveActor(deps.userRepository, actor, tx);
        await authorizeProjectAccess(
          {
            projectRepository: deps.projectRepository,
            projectMemberRepository: deps.projectMemberRepository,
          },
          projectId,
          liveActor.id,
          ['owner'],
          tx,
          {
            lockProject: true,
            deniedMessage: 'Only the project owner can remove project members.',
          },
        );

        const existingRole = await deps.projectMemberRepository.getMemberRole(
          projectId,
          targetUserId,
          tx,
        );
        if (existingRole === null) {
          throw new AppError(
            404,
            'MEMBER_NOT_FOUND',
            'Target user is not a member of this project.',
          );
        }

        if (existingRole === 'owner' || targetUserId === liveActor.id) {
          throw new AppError(
            409,
            'OWNER_ROLE_IMMUTABLE',
            'Project owner cannot be removed from the project. Transfer ownership or delete the project instead.',
          );
        }

        const removed = await deps.projectMemberRepository.removeMember(
          projectId,
          targetUserId,
          tx,
        );
        if (!removed) {
          throw new AppError(
            404,
            'MEMBER_NOT_FOUND',
            'Target user is not a member of this project.',
          );
        }

        return {
          projectId,
          userId: targetUserId,
          removed: true,
        };
      });
    },
  };
}
