import assert from 'node:assert/strict';
import { Writable } from 'node:stream';
import { describe, it } from 'node:test';

import type { TaskFilterParams, UserPublic } from '@ransora/shared';

import { AppError } from '../../server/src/errors/AppError.ts';
import { createAuditLogger } from '../../server/src/logging/auditLogger.ts';
import { createAppLogger } from '../../server/src/logging/logger.ts';
import type { NotificationRepository } from '../../server/src/repositories/notificationRepository.ts';
import type { ProjectMemberRepository } from '../../server/src/repositories/projectMemberRepository.ts';
import type { ProjectRepository } from '../../server/src/repositories/projectRepository.ts';
import type { TaskRepository } from '../../server/src/repositories/taskRepository.ts';
import type { UserRepository } from '../../server/src/repositories/userRepository.ts';
import { createAdminGovernanceService } from '../../server/src/services/adminGovernanceService.ts';
import { createNotificationService } from '../../server/src/services/notificationService.ts';
import {
  assertActiveActor,
  authorizeProjectAccess,
} from '../../server/src/services/projectAuthorization.ts';
import { getProjectPermissionsForRole } from '../../server/src/services/projectMembershipService.ts';
import { createTaskService } from '../../server/src/services/taskService.ts';

function makeUser(overrides: Partial<UserPublic> = {}): UserPublic {
  return {
    id: 1,
    name: 'Test Actor',
    email: 'actor@example.com',
    role: 'member',
    isActive: true,
    createdAt: '2026-12-23T00:00:00.000Z',
    updatedAt: '2026-12-23T00:00:00.000Z',
    ...overrides,
  };
}

function createMemoryAuditSink(): {
  stream: Writable;
  getEvents: () => Array<Record<string, unknown>>;
} {
  const chunks: string[] = [];
  const stream = new Writable({
    write(chunk: Buffer | string, _enc, cb) {
      chunks.push(typeof chunk === 'string' ? chunk : chunk.toString('utf8'));
      cb();
    },
  });
  return {
    stream,
    getEvents: () =>
      chunks
        .join('')
        .split('\n')
        .map((line) => line.trim())
        .filter((line) => line.length > 0)
        .map((line) => JSON.parse(line) as Record<string, unknown>),
  };
}

void describe('Phase P3.5 Unit Tests — Domain Service Rules, Permissions & Boundaries', () => {
  void it('computes exact capability flags per project role without granting viewer write privileges', () => {
    assert.deepEqual(getProjectPermissionsForRole('owner'), {
      canRead: true,
      canEditTasks: true,
      canManageProject: true,
      canManageMembers: true,
      canTransferOwnership: true,
    });

    assert.deepEqual(getProjectPermissionsForRole('editor'), {
      canRead: true,
      canEditTasks: true,
      canManageProject: false,
      canManageMembers: false,
      canTransferOwnership: false,
    });

    assert.deepEqual(getProjectPermissionsForRole('viewer'), {
      canRead: true,
      canEditTasks: false,
      canManageProject: false,
      canManageMembers: false,
      canTransferOwnership: false,
    });
  });

  void it('enforces live DB user existence/active status and strict project membership without global admin bypass', async () => {
    const adminUser = makeUser({ id: 10, role: 'admin', isActive: true });
    const superAdminUser = makeUser({ id: 11, role: 'super_admin', isActive: true });
    const disabledInDb = makeUser({ id: 12, role: 'member', isActive: true });

    const usersById = new Map<number, UserPublic>([
      [10, adminUser],
      [11, superAdminUser],
      // Live DB says disabled even though caller DTO passed isActive: true
      [12, { ...disabledInDb, isActive: false }],
    ]);

    const mockUserRepo: Pick<UserRepository, 'findById'> = {
      findById: (id) => Promise.resolve(usersById.get(id) ?? null),
    };

    await assert.rejects(
      () => assertActiveActor(mockUserRepo, disabledInDb),
      (err: unknown) => err instanceof AppError && err.code === 'ACCOUNT_DISABLED',
    );
    await assert.rejects(
      () => assertActiveActor(mockUserRepo, makeUser({ id: 999 })),
      (err: unknown) => err instanceof AppError && err.code === 'TOKEN_INVALID',
    );

    const mockProjectRepo: Pick<ProjectRepository, 'findProjectOwnerAndExistence'> = {
      findProjectOwnerAndExistence: (projectId) =>
        Promise.resolve(projectId === 5 ? { id: 5, ownerId: 99 } : null),
    };
    const mockMemberRepo: Pick<ProjectMemberRepository, 'getMemberRole'> = {
      getMemberRole: (_projectId, userId) =>
        Promise.resolve(userId === 1 ? 'viewer' : null),
    };

    // Missing project -> 404 PROJECT_NOT_FOUND
    await assert.rejects(
      () =>
        authorizeProjectAccess(
          { projectRepository: mockProjectRepo, projectMemberRepository: mockMemberRepo },
          404,
          10,
          ['owner'],
        ),
      (err: unknown) =>
        err instanceof AppError &&
        err.statusCode === 404 &&
        err.code === 'PROJECT_NOT_FOUND',
    );

    // Non-member admin and super_admin are strictly denied (403 FORBIDDEN)
    for (const nonMember of [adminUser, superAdminUser]) {
      await assert.rejects(
        () =>
          authorizeProjectAccess(
            {
              projectRepository: mockProjectRepo,
              projectMemberRepository: mockMemberRepo,
            },
            5,
            nonMember.id,
            ['viewer', 'editor', 'owner'],
          ),
        (err: unknown) =>
          err instanceof AppError && err.statusCode === 403 && err.code === 'FORBIDDEN',
      );
    }

    // Viewer denied editor/owner mutation
    await assert.rejects(
      () =>
        authorizeProjectAccess(
          { projectRepository: mockProjectRepo, projectMemberRepository: mockMemberRepo },
          5,
          1,
          ['editor', 'owner'],
        ),
      (err: unknown) =>
        err instanceof AppError && err.statusCode === 403 && err.code === 'FORBIDDEN',
    );
  });

  void it('enforces recipient-only notification isolation and forbids global admins from viewing peer notifications', async () => {
    const ownerUser = makeUser({ id: 1, role: 'member' });
    const superAdmin = makeUser({ id: 2, role: 'super_admin' });
    const users = new Map([
      [1, ownerUser],
      [2, superAdmin],
    ]);

    const mockNotificationRepo = {
      findRecipientIdById: (id: number) => Promise.resolve(id === 100 ? 1 : null),
      findByIdForRecipient: (id: number, recipientId: number) =>
        Promise.resolve(
          id === 100 && recipientId === 1
            ? {
                id: 100,
                recipientId: 1,
                actorId: 3,
                actorName: 'Alice',
                projectId: 10,
                projectName: 'Core',
                taskId: 5,
                type: 'task_assigned' as const,
                message: 'Assigned to you',
                readAt: null,
                createdAt: '2026-12-23T00:00:00.000Z',
              }
            : null,
        ),
      markAsReadForRecipient: () => Promise.resolve(null),
      listForRecipient: () =>
        Promise.resolve({
          items: [],
          meta: {
            count: 0,
            total: 0,
            limit: 20,
            offset: 0,
            page: 1,
            totalPages: 0,
            hasMore: false,
          },
          unreadCount: 0,
        }),
      countUnreadForRecipient: () => Promise.resolve(0),
      markAllAsReadForRecipient: () => Promise.resolve(0),
      createNotification: () => Promise.reject(new Error('unused')),
    } satisfies NotificationRepository;

    const notifService = createNotificationService({
      notificationRepository: mockNotificationRepo,
      userRepository: {
        findById: (id: number): Promise<UserPublic | null> =>
          Promise.resolve(users.get(id) ?? null),
      } as unknown as UserRepository,
    });

    const ownNotif = await notifService.getNotificationById(ownerUser, 100);
    assert.equal(ownNotif.id, 100);

    await assert.rejects(
      () => notifService.getNotificationById(superAdmin, 100),
      (err: unknown) =>
        err instanceof AppError && err.statusCode === 403 && err.code === 'FORBIDDEN',
    );
    await assert.rejects(
      () => notifService.markAsRead(superAdmin, 100),
      (err: unknown) =>
        err instanceof AppError && err.statusCode === 403 && err.code === 'FORBIDDEN',
    );
    await assert.rejects(
      () => notifService.getNotificationById(ownerUser, 999),
      (err: unknown) =>
        err instanceof AppError &&
        err.statusCode === 404 &&
        err.code === 'NOTIFICATION_NOT_FOUND',
    );
  });

  void it('forbids ordinary admins from appointing/revoking admins or mutating super_admin and emits audit events', async () => {
    const sink = createMemoryAuditSink();
    const auditLogger = createAuditLogger(
      createAppLogger({ level: 'info', stream: sink.stream }),
    );

    const ordinaryAdmin = makeUser({ id: 2, role: 'admin', email: 'admin@example.com' });
    const targetMember = makeUser({ id: 3, role: 'member', email: 'member@example.com' });

    const service = createAdminGovernanceService({
      userRepository: {
        findById: (id: number): Promise<UserPublic | null> =>
          Promise.resolve(id === 3 ? targetMember : id === 2 ? ordinaryAdmin : null),
      } as unknown as UserRepository,
      auditLogger,
    });

    const reqCtx = { requestId: 'unit-1', ipAddress: '127.0.0.1', userAgent: 'Unit/1.0' };

    await assert.rejects(
      () => service.updateUserRole(ordinaryAdmin, 3, { role: 'admin' }, reqCtx),
      (err: unknown) =>
        err instanceof AppError && err.statusCode === 403 && err.code === 'FORBIDDEN',
    );

    await assert.rejects(
      () => service.updateUserActiveStatus(ordinaryAdmin, 2, false, reqCtx),
      (err: unknown) =>
        err instanceof AppError &&
        err.statusCode === 409 &&
        err.code === 'SELF_MODIFICATION_FORBIDDEN',
    );

    const deniedEvents = sink.getEvents().filter((e) => e.audit === true);
    assert.equal(deniedEvents.length, 2);
    assert.equal(deniedEvents[0]?.outcome, 'denied');
    assert.equal(deniedEvents[1]?.outcome, 'denied');
  });

  void it('forwards FTS query parameters cleanly through taskService.searchTasks while scoping explicitly by project membership', async () => {
    const actor = makeUser({ id: 5, role: 'member' });
    let capturedSearch: string | undefined;

    const taskService = createTaskService({
      userRepository: {
        findById: () => Promise.resolve(actor),
      } as unknown as UserRepository,
      projectRepository: {
        findProjectOwnerAndExistence: () => Promise.resolve({ id: 1, ownerId: 5 }),
      } as unknown as ProjectRepository,
      projectMemberRepository: {
        getMemberRole: () => Promise.resolve('viewer'),
      } as unknown as ProjectMemberRepository,
      taskRepository: {
        listTasksForUser: (_userId: number, filters?: TaskFilterParams) => {
          capturedSearch = filters?.search;
          return Promise.resolve({
            items: [],
            meta: {
              count: 0,
              total: 0,
              limit: 20,
              offset: 0,
              page: 1,
              totalPages: 0,
              hasMore: false,
            },
          });
        },
      } as unknown as TaskRepository,
      notificationRepository: {} as NotificationRepository,
    });

    await taskService.searchTasks(actor, 'authentication', { projectId: 1 });
    assert.equal(capturedSearch, 'authentication');
  });
});
