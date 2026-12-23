import {
  type AdminUsersQueryParams,
  isAppointableGlobalRole,
  type PaginationMeta,
  type SanitizedUpdateUserRolePayload,
  type UserPublic,
} from '@ransora/shared';

import { AppError } from '../errors/AppError.ts';
import type { AuditLogger, RequestAuditContext } from '../logging/auditLogger.ts';
import type { RealtimePublisher } from '../realtime/realtimeTypes.ts';
import type { UserRepository } from '../repositories/userRepository.ts';

export interface AdminGovernanceServiceDependencies {
  readonly userRepository: UserRepository;
  readonly auditLogger: AuditLogger;
  readonly realtimePublisher?: RealtimePublisher;
}

export interface AdminGovernanceService {
  listUsers(
    actor: UserPublic,
    query: AdminUsersQueryParams,
    requestContext: RequestAuditContext,
  ): Promise<{ items: UserPublic[]; meta: PaginationMeta }>;
  updateUserRole(
    actor: UserPublic,
    targetUserId: number,
    payload: SanitizedUpdateUserRolePayload,
    requestContext: RequestAuditContext,
  ): Promise<UserPublic>;
  updateUserActiveStatus(
    actor: UserPublic,
    targetUserId: number,
    isActive: boolean,
    requestContext: RequestAuditContext,
  ): Promise<UserPublic>;
}

/**
 * Super Administrator governance service enforcing exclusive `super_admin`
 * authority over user directory visibility and `admin | member` appointment/revocation,
 * self-modification protection, `super_admin` immutability via HTTP, and structured
 * Pino audit emission without delegating project ownership.
 */
export function createAdminGovernanceService(
  deps: AdminGovernanceServiceDependencies,
): AdminGovernanceService {
  function assertActiveSuperAdmin(
    actor: UserPublic,
    eventName: string,
    targetType: string,
    targetId: string | number | null,
    requestContext: RequestAuditContext,
    newValues: Record<string, unknown> | null = null,
  ): void {
    if (!actor.isActive) {
      deps.auditLogger.logAdminEvent({
        event: eventName,
        actorAdminId: actor.id,
        actorEmail: actor.email,
        targetType,
        targetId,
        newValues,
        outcome: 'denied',
        message: 'Disabled account attempted administrative governance action.',
        ...requestContext,
      });
      throw new AppError(403, 'ACCOUNT_DISABLED', 'This user account has been disabled.');
    }

    if (actor.role !== 'super_admin') {
      deps.auditLogger.logAdminEvent({
        event: eventName,
        actorAdminId: actor.id,
        actorEmail: actor.email,
        targetType,
        targetId,
        newValues,
        outcome: 'denied',
        message: 'Non-Super-Administrator attempted administrative governance action.',
        ...requestContext,
      });
      throw new AppError(
        403,
        'FORBIDDEN',
        'Only the Super Administrator may perform platform administrator governance.',
      );
    }
  }

  return {
    async listUsers(
      actor: UserPublic,
      query: AdminUsersQueryParams,
      requestContext: RequestAuditContext,
    ): Promise<{ items: UserPublic[]; meta: PaginationMeta }> {
      assertActiveSuperAdmin(
        actor,
        'admin.users.list',
        'user_directory',
        null,
        requestContext,
        {
          page: query.page ?? 1,
          limit: query.limit ?? 20,
          ...(query.role ? { roleFilter: query.role } : {}),
          ...(query.isActive !== undefined ? { isActiveFilter: query.isActive } : {}),
        },
      );

      const result = await deps.userRepository.listUsers(query);

      deps.auditLogger.logAdminEvent({
        event: 'admin.users.list',
        actorAdminId: actor.id,
        actorEmail: actor.email,
        targetType: 'user_directory',
        targetId: null,
        newValues: {
          returnedCount: result.items.length,
          total: result.meta.total,
          ...(query.role ? { roleFilter: query.role } : {}),
          ...(query.isActive !== undefined ? { isActiveFilter: query.isActive } : {}),
        },
        outcome: 'allowed',
        ...requestContext,
      });

      return result;
    },

    async updateUserRole(
      actor: UserPublic,
      targetUserId: number,
      payload: SanitizedUpdateUserRolePayload,
      requestContext: RequestAuditContext,
    ): Promise<UserPublic> {
      assertActiveSuperAdmin(
        actor,
        'admin.user_role.update',
        'user',
        targetUserId,
        requestContext,
        { requestedRole: payload.role },
      );

      if (!isAppointableGlobalRole(payload.role)) {
        deps.auditLogger.logAdminEvent({
          event: 'admin.user_role.update',
          actorAdminId: actor.id,
          actorEmail: actor.email,
          targetType: 'user',
          targetId: targetUserId,
          newValues: { requestedRole: payload.role },
          outcome: 'denied',
          message: 'Attempted to assign non-appointable role.',
          ...requestContext,
        });
        throw new AppError(
          400,
          'VALIDATION_ERROR',
          'Only admin or member roles may be assigned through this endpoint.',
        );
      }

      if (actor.id === targetUserId) {
        deps.auditLogger.logAdminEvent({
          event: 'admin.user_role.update',
          actorAdminId: actor.id,
          actorEmail: actor.email,
          targetType: 'user',
          targetId: targetUserId,
          previousValues: { role: actor.role },
          newValues: { requestedRole: payload.role },
          outcome: 'denied',
          message: 'Super Administrator self-modification blocked.',
          ...requestContext,
        });
        throw new AppError(
          409,
          'SELF_MODIFICATION_FORBIDDEN',
          'Super Administrator cannot modify their own account role.',
        );
      }

      try {
        const result = await deps.userRepository.updateUserRoleAtomic({
          actorSuperAdminId: actor.id,
          targetUserId,
          newRole: payload.role,
        });

        const auditEvent = !result.changed
          ? 'admin.user_role.unchanged'
          : result.user.role === 'admin'
            ? 'admin.user_role.promoted'
            : 'admin.user_role.revoked';

        deps.auditLogger.logAdminEvent({
          event: auditEvent,
          actorAdminId: actor.id,
          actorEmail: actor.email,
          targetType: 'user',
          targetId: result.user.id,
          previousValues: { role: result.previousRole },
          newValues: { role: result.user.role },
          outcome: 'allowed',
          ...requestContext,
        });

        return result.user;
      } catch (error: unknown) {
        if (error instanceof AppError) {
          deps.auditLogger.logAdminEvent({
            event: 'admin.user_role.update',
            actorAdminId: actor.id,
            actorEmail: actor.email,
            targetType: 'user',
            targetId: targetUserId,
            newValues: { requestedRole: payload.role },
            outcome: 'denied',
            message: error.message,
            ...requestContext,
          });
        }
        throw error;
      }
    },

    async updateUserActiveStatus(
      actor: UserPublic,
      targetUserId: number,
      isActive: boolean,
      requestContext: RequestAuditContext,
    ): Promise<UserPublic> {
      const eventName = 'admin.user_status.update';
      if (!actor.isActive) {
        deps.auditLogger.logAdminEvent({
          event: eventName,
          actorAdminId: actor.id,
          actorEmail: actor.email,
          targetType: 'user',
          targetId: targetUserId,
          newValues: { isActive },
          outcome: 'denied',
          message: 'Disabled account attempted administrative user status update.',
          ...requestContext,
        });
        throw new AppError(
          403,
          'ACCOUNT_DISABLED',
          'This user account has been disabled.',
        );
      }

      if (actor.role !== 'super_admin' && actor.role !== 'admin') {
        deps.auditLogger.logAdminEvent({
          event: eventName,
          actorAdminId: actor.id,
          actorEmail: actor.email,
          targetType: 'user',
          targetId: targetUserId,
          newValues: { isActive },
          outcome: 'denied',
          message: 'Member account attempted administrative user status update.',
          ...requestContext,
        });
        throw new AppError(
          403,
          'FORBIDDEN',
          'You do not have permission to perform administrative user status updates.',
        );
      }

      if (actor.id === targetUserId) {
        deps.auditLogger.logAdminEvent({
          event: eventName,
          actorAdminId: actor.id,
          actorEmail: actor.email,
          targetType: 'user',
          targetId: targetUserId,
          previousValues: { isActive: actor.isActive },
          newValues: { isActive },
          outcome: 'denied',
          message: 'Self-modification of active status blocked.',
          ...requestContext,
        });
        throw new AppError(
          409,
          'SELF_MODIFICATION_FORBIDDEN',
          'Administrators cannot deactivate or modify their own account status.',
        );
      }

      const targetBefore = await deps.userRepository.findById(targetUserId);
      if (!targetBefore) {
        deps.auditLogger.logAdminEvent({
          event: eventName,
          actorAdminId: actor.id,
          actorEmail: actor.email,
          targetType: 'user',
          targetId: targetUserId,
          newValues: { isActive },
          outcome: 'denied',
          message: 'Target user not found.',
          ...requestContext,
        });
        throw new AppError(404, 'USER_NOT_FOUND', 'Target user was not found.');
      }

      try {
        const updated = await deps.userRepository.updateAdminUserFields(
          targetUserId,
          { isActive },
          undefined,
          { actorUserId: actor.id },
        );
        if (!updated) {
          throw new AppError(404, 'USER_NOT_FOUND', 'Target user was not found.');
        }

        deps.auditLogger.logAdminEvent({
          event: eventName,
          actorAdminId: actor.id,
          actorEmail: actor.email,
          targetType: 'user',
          targetId: updated.id,
          previousValues: { isActive: targetBefore.isActive, role: targetBefore.role },
          newValues: { isActive: updated.isActive, role: updated.role },
          outcome: 'allowed',
          ...requestContext,
        });

        if (!updated.isActive) {
          await deps.realtimePublisher
            ?.disconnectUserSockets(updated.id, {
              code: 'ACCOUNT_DISABLED',
              message: 'This user account has been disabled.',
            })
            .catch(() => 0);
        }

        return updated;
      } catch (error: unknown) {
        if (error instanceof AppError) {
          deps.auditLogger.logAdminEvent({
            event: eventName,
            actorAdminId: actor.id,
            actorEmail: actor.email,
            targetType: 'user',
            targetId: targetUserId,
            previousValues: { isActive: targetBefore.isActive, role: targetBefore.role },
            newValues: { isActive },
            outcome: 'denied',
            message: error.message,
            ...requestContext,
          });
        }
        throw error;
      }
    },
  };
}
