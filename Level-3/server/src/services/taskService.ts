import type {
  Notification,
  PaginationMeta,
  SanitizedTaskPatchPayload,
  SanitizedTaskPayload,
  Task,
  TaskFilterParams,
  TaskStatus,
  TaskSummary,
  TaskSummaryQueryParams,
  UserPublic,
} from '@ransora/shared';

import { getPrismaClient } from '../config/prisma.ts';
import { AppError } from '../errors/AppError.ts';
import type { PrismaClient } from '../generated/prisma/client.ts';
import type { RealtimePublisher } from '../realtime/realtimeTypes.ts';
import type { NotificationRepository } from '../repositories/notificationRepository.ts';
import type { ProjectMemberRepository } from '../repositories/projectMemberRepository.ts';
import type { ProjectRepository } from '../repositories/projectRepository.ts';
import {
  type PrismaExecutor,
  runInTransaction,
} from '../repositories/repositoryUtils.ts';
import type { TaskRepository } from '../repositories/taskRepository.ts';
import type { UserRepository } from '../repositories/userRepository.ts';
import {
  assertActiveActor,
  authorizeProjectAccess,
  requireActiveTargetUser,
} from './projectAuthorization.ts';

export interface TaskServiceDependencies {
  readonly taskRepository: TaskRepository;
  readonly projectRepository: ProjectRepository;
  readonly projectMemberRepository: ProjectMemberRepository;
  readonly userRepository: UserRepository;
  readonly notificationRepository: NotificationRepository;
  readonly resolvePrisma?: () => PrismaClient;
  readonly realtimePublisher?: RealtimePublisher;
}

export interface DeleteTaskResult {
  readonly deleted: true;
  readonly taskId: number;
  readonly projectId: number;
}

export interface TaskService {
  getTaskSummary(
    actor: UserPublic,
    params?: TaskSummaryQueryParams,
  ): Promise<TaskSummary>;
  listTasks(
    actor: UserPublic,
    filters?: TaskFilterParams,
  ): Promise<{ items: Task[]; meta: PaginationMeta }>;
  searchTasks(
    actor: UserPublic,
    query: string,
    filters?: Omit<TaskFilterParams, 'search'>,
  ): Promise<{ items: Task[]; meta: PaginationMeta }>;
  getTaskById(actor: UserPublic, taskId: number): Promise<Task>;
  createTask(actor: UserPublic, input: SanitizedTaskPayload): Promise<Task>;
  replaceTask(
    actor: UserPublic,
    taskId: number,
    input: SanitizedTaskPayload,
  ): Promise<Task>;
  updateTask(
    actor: UserPublic,
    taskId: number,
    patch: SanitizedTaskPatchPayload,
  ): Promise<Task>;
  changeTaskStatus(actor: UserPublic, taskId: number, status: TaskStatus): Promise<Task>;
  assignTask(actor: UserPublic, taskId: number, assigneeId: number | null): Promise<Task>;
  deleteTask(actor: UserPublic, taskId: number): Promise<DeleteTaskResult>;
}

/**
 * Domain service for relational Tasks enforcing project-level permissions
 * (`viewer` read-only, `editor`/`owner` write), relational `assignee_id` project
 * membership invariants, cross-project move authorization across both source and
 * destination projects, and PostgreSQL GIN FTS search (`listTasksForUser`).
 *
 * Note on search paths: `searchTasks` uses PostgreSQL built-in `to_tsvector` + GIN
 * index `idx_tasks_fts_gin` (`@@ to_tsquery`), which accelerates lexeme/prefix FTS
 * predicates and does not accelerate arbitrary `ILIKE '%substring%'` scans.
 */
export function createTaskService(deps: TaskServiceDependencies): TaskService {
  const resolvePrisma = deps.resolvePrisma ?? getPrismaClient;

  async function validateTaskAssignee(
    projectId: number,
    assigneeId: number | null,
    options: { readonly verifyUserActive: boolean },
    tx: PrismaExecutor,
  ): Promise<void> {
    if (assigneeId === null) {
      return;
    }

    if (options.verifyUserActive) {
      await requireActiveTargetUser(
        deps.userRepository,
        assigneeId,
        tx,
        'Disabled user accounts cannot be assigned to tasks.',
      );
    }

    const assigneeRole = await deps.projectMemberRepository.getMemberRole(
      projectId,
      assigneeId,
      tx,
    );
    if (assigneeRole === null) {
      throw new AppError(
        400,
        'VALIDATION_ERROR',
        'Task assignee must be a member of the target project.',
      );
    }
  }

  async function mutateAuthorizedTask(
    actor: UserPublic,
    taskId: number,
    resolveTargetSpec: {
      readonly targetProjectId: (currentProjectId: number) => number;
      readonly nextAssigneeId: (currentAssigneeId: number | null) => number | null;
      readonly executeWrite: (tx: PrismaExecutor) => Promise<Task | null>;
    },
  ): Promise<Task> {
    const committed = await runInTransaction(resolvePrisma, async (tx) => {
      const liveActor = await assertActiveActor(deps.userRepository, actor, tx);

      const existing = await deps.taskRepository.findTaskOwnershipInfo(taskId, tx, {
        lockForUpdate: true,
      });
      if (!existing) {
        throw new AppError(404, 'TASK_NOT_FOUND', 'Task was not found.');
      }

      await authorizeProjectAccess(
        {
          projectRepository: deps.projectRepository,
          projectMemberRepository: deps.projectMemberRepository,
        },
        existing.projectId,
        liveActor.id,
        ['owner', 'editor'],
        tx,
        {
          deniedMessage: 'Project viewers cannot modify tasks.',
        },
      );

      const destinationProjectId = resolveTargetSpec.targetProjectId(existing.projectId);
      const isCrossProjectMove = destinationProjectId !== existing.projectId;
      if (isCrossProjectMove) {
        await authorizeProjectAccess(
          {
            projectRepository: deps.projectRepository,
            projectMemberRepository: deps.projectMemberRepository,
          },
          destinationProjectId,
          liveActor.id,
          ['owner', 'editor'],
          tx,
          {
            deniedMessage:
              'You must have editor or owner permissions in the destination project to move tasks.',
          },
        );
      }

      const nextAssigneeId = resolveTargetSpec.nextAssigneeId(existing.assigneeId);
      const assigneeChanged = nextAssigneeId !== existing.assigneeId;

      if (nextAssigneeId !== null && (assigneeChanged || isCrossProjectMove)) {
        await validateTaskAssignee(
          destinationProjectId,
          nextAssigneeId,
          { verifyUserActive: assigneeChanged },
          tx,
        );
      }

      const updated = await resolveTargetSpec.executeWrite(tx);
      if (!updated) {
        throw new AppError(404, 'TASK_NOT_FOUND', 'Task was not found.');
      }

      let notification: Notification | null = null;
      if (updated.assigneeId !== null && updated.assigneeId !== liveActor.id) {
        const statusChanged = updated.status !== existing.status;
        const notificationType = assigneeChanged
          ? 'task_assigned'
          : statusChanged
            ? 'task_status_changed'
            : 'task_updated';

        const message =
          notificationType === 'task_assigned'
            ? `${liveActor.name} assigned you to task "${updated.title}".`
            : notificationType === 'task_status_changed'
              ? `${liveActor.name} changed status of "${updated.title}" to ${updated.status}.`
              : `${liveActor.name} updated task "${updated.title}".`;

        notification = await deps.notificationRepository.createNotification(
          {
            recipientId: updated.assigneeId,
            actorId: liveActor.id,
            projectId: updated.projectId,
            taskId: updated.id,
            type: notificationType,
            message,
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
  }

  return {
    async getTaskSummary(
      actor: UserPublic,
      params: TaskSummaryQueryParams = {},
    ): Promise<TaskSummary> {
      const liveActor = await assertActiveActor(deps.userRepository, actor);
      if (params.projectId !== undefined) {
        await authorizeProjectAccess(
          {
            projectRepository: deps.projectRepository,
            projectMemberRepository: deps.projectMemberRepository,
          },
          params.projectId,
          liveActor.id,
          ['owner', 'editor', 'viewer'],
        );
      }

      return deps.taskRepository.getTaskSummaryForUser(liveActor.id, params);
    },

    async listTasks(
      actor: UserPublic,
      filters: TaskFilterParams = {},
    ): Promise<{ items: Task[]; meta: PaginationMeta }> {
      const liveActor = await assertActiveActor(deps.userRepository, actor);
      if (filters.projectId !== undefined) {
        await authorizeProjectAccess(
          {
            projectRepository: deps.projectRepository,
            projectMemberRepository: deps.projectMemberRepository,
          },
          filters.projectId,
          liveActor.id,
          ['owner', 'editor', 'viewer'],
        );
      }

      return deps.taskRepository.listTasksForUser(liveActor.id, filters);
    },

    async searchTasks(
      actor: UserPublic,
      query: string,
      filters: Omit<TaskFilterParams, 'search'> = {},
    ): Promise<{ items: Task[]; meta: PaginationMeta }> {
      return this.listTasks(actor, {
        ...filters,
        search: query,
      });
    },

    async getTaskById(actor: UserPublic, taskId: number): Promise<Task> {
      const liveActor = await assertActiveActor(deps.userRepository, actor);
      const ownership = await deps.taskRepository.findTaskOwnershipInfo(taskId);
      if (!ownership) {
        throw new AppError(404, 'TASK_NOT_FOUND', 'Task was not found.');
      }

      await authorizeProjectAccess(
        {
          projectRepository: deps.projectRepository,
          projectMemberRepository: deps.projectMemberRepository,
        },
        ownership.projectId,
        liveActor.id,
        ['owner', 'editor', 'viewer'],
      );

      const task = await deps.taskRepository.findTaskByIdForUser(taskId, liveActor.id);
      if (!task) {
        throw new AppError(404, 'TASK_NOT_FOUND', 'Task was not found.');
      }

      return task;
    },

    async createTask(actor: UserPublic, input: SanitizedTaskPayload): Promise<Task> {
      const committed = await runInTransaction(resolvePrisma, async (tx) => {
        const liveActor = await assertActiveActor(deps.userRepository, actor, tx);
        await authorizeProjectAccess(
          {
            projectRepository: deps.projectRepository,
            projectMemberRepository: deps.projectMemberRepository,
          },
          input.projectId,
          liveActor.id,
          ['owner', 'editor'],
          tx,
          {
            deniedMessage: 'Project viewers cannot create tasks.',
          },
        );

        await validateTaskAssignee(
          input.projectId,
          input.assigneeId,
          { verifyUserActive: true },
          tx,
        );

        const created = await deps.taskRepository.createTask(liveActor.id, input, tx);

        let notification: Notification | null = null;
        if (created.assigneeId !== null && created.assigneeId !== liveActor.id) {
          notification = await deps.notificationRepository.createNotification(
            {
              recipientId: created.assigneeId,
              actorId: liveActor.id,
              projectId: created.projectId,
              taskId: created.id,
              type: 'task_assigned',
              message: `${liveActor.name} assigned you to task "${created.title}".`,
            },
            tx,
          );
        }

        return { created, notification };
      });

      if (committed.notification) {
        deps.realtimePublisher?.publishNotificationCreated(committed.notification);
      }

      return committed.created;
    },

    async replaceTask(
      actor: UserPublic,
      taskId: number,
      input: SanitizedTaskPayload,
    ): Promise<Task> {
      return mutateAuthorizedTask(actor, taskId, {
        targetProjectId: () => input.projectId,
        nextAssigneeId: () => input.assigneeId,
        executeWrite: (tx) => deps.taskRepository.replaceTask(taskId, input, tx),
      });
    },

    async updateTask(
      actor: UserPublic,
      taskId: number,
      patch: SanitizedTaskPatchPayload,
    ): Promise<Task> {
      return mutateAuthorizedTask(actor, taskId, {
        targetProjectId: (currentProjectId) => patch.projectId ?? currentProjectId,
        nextAssigneeId: (currentAssigneeId) =>
          patch.assigneeId !== undefined ? patch.assigneeId : currentAssigneeId,
        executeWrite: (tx) => deps.taskRepository.updateTask(taskId, patch, tx),
      });
    },

    async changeTaskStatus(
      actor: UserPublic,
      taskId: number,
      status: TaskStatus,
    ): Promise<Task> {
      return this.updateTask(actor, taskId, { status });
    },

    async assignTask(
      actor: UserPublic,
      taskId: number,
      assigneeId: number | null,
    ): Promise<Task> {
      return this.updateTask(actor, taskId, { assigneeId });
    },

    async deleteTask(actor: UserPublic, taskId: number): Promise<DeleteTaskResult> {
      const committed = await runInTransaction(resolvePrisma, async (tx) => {
        const liveActor = await assertActiveActor(deps.userRepository, actor, tx);
        const existing = await deps.taskRepository.findTaskOwnershipInfo(taskId, tx, {
          lockForUpdate: true,
        });
        if (!existing) {
          throw new AppError(404, 'TASK_NOT_FOUND', 'Task was not found.');
        }

        await authorizeProjectAccess(
          {
            projectRepository: deps.projectRepository,
            projectMemberRepository: deps.projectMemberRepository,
          },
          existing.projectId,
          liveActor.id,
          ['owner', 'editor'],
          tx,
          {
            deniedMessage: 'Project viewers cannot delete tasks.',
          },
        );

        const deleted = await deps.taskRepository.deleteTask(taskId, tx);
        if (!deleted) {
          throw new AppError(404, 'TASK_NOT_FOUND', 'Task was not found.');
        }

        let notification: Notification | null = null;
        if (existing.assigneeId !== null && existing.assigneeId !== liveActor.id) {
          notification = await deps.notificationRepository.createNotification(
            {
              recipientId: existing.assigneeId,
              actorId: liveActor.id,
              projectId: existing.projectId,
              taskId: null,
              type: 'task_deleted',
              message: `${liveActor.name} deleted an assigned task (#${taskId}).`,
            },
            tx,
          );
        }

        return {
          result: {
            deleted: true as const,
            taskId,
            projectId: existing.projectId,
          },
          notification,
        };
      });

      if (committed.notification) {
        deps.realtimePublisher?.publishNotificationCreated(committed.notification);
      }

      return committed.result;
    },
  };
}
