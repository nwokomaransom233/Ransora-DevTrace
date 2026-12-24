import {
  buildFullTextSearchQuery,
  buildPaginationMeta,
  escapeLikeWildcards,
  type PaginationMeta,
  type SanitizedTaskPatchPayload,
  type SanitizedTaskPayload,
  type Task,
  type TaskFilterParams,
  type TaskPriority,
  type TaskStatus,
  type TaskSummary,
  type TaskSummaryQueryParams,
} from '@ransora/shared';

import { getPrismaClient } from '../config/prisma.ts';
import { isRecordNotFoundError } from '../errors/AppError.ts';
import type { Prisma, PrismaClient } from '../generated/prisma/client.ts';
import {
  formatPrismaDateOnly,
  normalizePagination,
  type PrismaExecutor,
  resolveDb,
  toPrismaDateOnly,
} from './repositoryUtils.ts';

interface PrismaTaskJoinedRow {
  id: number;
  projectId: number;
  createdById: number;
  assigneeId: number | null;
  title: string;
  description: string;
  status: string;
  priority: string;
  dueDate: Date | null;
  createdAt: Date;
  updatedAt: Date;
  project: {
    name: string;
  };
  createdBy: {
    name: string;
  };
  assignee: {
    name: string;
  } | null;
}

const TASK_INCLUDE = {
  project: { select: { name: true } },
  createdBy: { select: { name: true } },
  assignee: { select: { name: true } },
} as const;

function mapTask(record: PrismaTaskJoinedRow): Task {
  return {
    id: record.id,
    projectId: record.projectId,
    projectName: record.project.name,
    createdById: record.createdById,
    createdByName: record.createdBy.name,
    assigneeId: record.assigneeId,
    assigneeName: record.assignee ? record.assignee.name : null,
    title: record.title,
    description: record.description,
    status: record.status as TaskStatus,
    priority: record.priority as TaskPriority,
    dueDate: formatPrismaDateOnly(record.dueDate),
    createdAt: record.createdAt.toISOString(),
    updatedAt: record.updatedAt.toISOString(),
  };
}

export interface TaskOwnershipInfo {
  readonly id: number;
  readonly projectId: number;
  readonly createdById: number;
  readonly assigneeId: number | null;
  readonly status: TaskStatus;
}

export interface TaskRepository {
  getTaskSummaryForUser(
    userId: number,
    params?: TaskSummaryQueryParams,
    tx?: PrismaExecutor,
  ): Promise<TaskSummary>;
  listTasksForUser(
    userId: number,
    filters?: TaskFilterParams,
    tx?: PrismaExecutor,
  ): Promise<{ items: Task[]; meta: PaginationMeta }>;
  searchTasksByIlikeSubstringForUser(
    userId: number,
    substring: string,
    tx?: PrismaExecutor,
  ): Promise<Task[]>;
  findTaskByIdForUser(
    taskId: number,
    userId: number,
    tx?: PrismaExecutor,
  ): Promise<Task | null>;
  findTaskOwnershipInfo(
    taskId: number,
    tx?: PrismaExecutor,
    options?: { readonly lockForUpdate?: boolean },
  ): Promise<TaskOwnershipInfo | null>;
  createTask(
    createdById: number,
    input: SanitizedTaskPayload,
    tx?: PrismaExecutor,
  ): Promise<Task>;
  replaceTask(
    taskId: number,
    input: SanitizedTaskPayload,
    tx?: PrismaExecutor,
  ): Promise<Task | null>;
  updateTask(
    taskId: number,
    patch: SanitizedTaskPatchPayload,
    tx?: PrismaExecutor,
  ): Promise<Task | null>;
  deleteTask(taskId: number, tx?: PrismaExecutor): Promise<boolean>;
}

/**
 * Prisma ORM repository for `tasks` with membership-scoped reads, relational
 * `assigneeId` -> derived `assigneeName` joins, PostgreSQL built-in GIN FTS search,
 * explicit ILIKE substring separation, bounded pagination, and UTC `DATE` preservation.
 */
export function createTaskRepository(
  resolvePrisma: () => PrismaClient = getPrismaClient,
): TaskRepository {
  return {
    async getTaskSummaryForUser(
      userId: number,
      params: TaskSummaryQueryParams = {},
      tx?: PrismaExecutor,
    ): Promise<TaskSummary> {
      const db = resolveDb(resolvePrisma, tx);
      const where: Prisma.TaskWhereInput = {
        project: {
          is: {
            members: {
              some: { userId },
            },
          },
        },
        ...(params.projectId !== undefined ? { projectId: params.projectId } : {}),
      };

      const grouped = await db.task.groupBy({
        by: ['status'],
        where,
        _count: { _all: true },
      });

      let todo = 0;
      let inProgress = 0;
      let inReview = 0;
      let done = 0;

      for (const row of grouped) {
        const count = row._count._all;
        if (row.status === 'todo') {
          todo += count;
        } else if (row.status === 'in-progress') {
          inProgress += count;
        } else if (row.status === 'in-review') {
          inReview += count;
        } else if (row.status === 'done') {
          done += count;
        }
      }

      return {
        total: todo + inProgress + inReview + done,
        todo,
        inProgress,
        inReview,
        done,
      };
    },

    async listTasksForUser(
      userId: number,
      filters: TaskFilterParams = {},
      tx?: PrismaExecutor,
    ): Promise<{ items: Task[]; meta: PaginationMeta }> {
      const db = resolveDb(resolvePrisma, tx);
      const { limit, offset } = normalizePagination(filters);

      const conditions: Prisma.TaskWhereInput[] = [
        {
          project: {
            is: {
              members: {
                some: { userId },
              },
            },
          },
        },
      ];

      if (filters.status !== undefined) {
        conditions.push({ status: filters.status });
      }
      if (filters.priority !== undefined) {
        conditions.push({ priority: filters.priority });
      }
      if (filters.projectId !== undefined) {
        conditions.push({ projectId: filters.projectId });
      }
      if (filters.assigneeId !== undefined) {
        conditions.push({ assigneeId: filters.assigneeId });
      }

      if (filters.search !== undefined && filters.search.trim().length > 0) {
        const parsedSearch = buildFullTextSearchQuery(filters.search);
        if (parsedSearch.tsQueryExpression === null) {
          return {
            items: [],
            meta: buildPaginationMeta(0, 0, limit, offset),
          };
        }
        // Uses GIN index `idx_tasks_fts_gin` on English tsvector(title || ' ' || description)
        const matchedRows = await db.$queryRaw<Array<{ id: number }>>`
          SELECT t.id
          FROM tasks t
          INNER JOIN project_members pm
            ON pm.project_id = t.project_id AND pm.user_id = ${userId}
          WHERE to_tsvector('english', COALESCE(t.title, '') || ' ' || COALESCE(t.description, ''))
                @@ to_tsquery('english', ${parsedSearch.tsQueryExpression});
        `;
        const matchingIds = matchedRows.map((row) => row.id);
        if (matchingIds.length === 0) {
          return {
            items: [],
            meta: buildPaginationMeta(0, 0, limit, offset),
          };
        }
        conditions.push({ id: { in: matchingIds } });
      }

      const where: Prisma.TaskWhereInput = { AND: conditions };

      const total = await db.task.count({ where });
      const records = await db.task.findMany({
        where,
        include: TASK_INCLUDE,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: limit,
        skip: offset,
      });

      return {
        items: records.map(mapTask),
        meta: buildPaginationMeta(records.length, total, limit, offset),
      };
    },

    async searchTasksByIlikeSubstringForUser(
      userId: number,
      substring: string,
      tx?: PrismaExecutor,
    ): Promise<Task[]> {
      const db = resolveDb(resolvePrisma, tx);
      const trimmed = substring.trim();
      if (trimmed.length === 0) {
        return [];
      }
      const escaped = escapeLikeWildcards(trimmed);

      const records = await db.task.findMany({
        where: {
          project: {
            is: {
              members: {
                some: { userId },
              },
            },
          },
          OR: [
            { title: { contains: escaped, mode: 'insensitive' } },
            { description: { contains: escaped, mode: 'insensitive' } },
          ],
        },
        include: TASK_INCLUDE,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      });

      return records.map(mapTask);
    },

    async findTaskByIdForUser(
      taskId: number,
      userId: number,
      tx?: PrismaExecutor,
    ): Promise<Task | null> {
      const db = resolveDb(resolvePrisma, tx);
      const record = await db.task.findFirst({
        where: {
          id: taskId,
          project: {
            is: {
              members: {
                some: { userId },
              },
            },
          },
        },
        include: TASK_INCLUDE,
      });

      return record ? mapTask(record) : null;
    },

    async findTaskOwnershipInfo(
      taskId: number,
      tx?: PrismaExecutor,
      options: { readonly lockForUpdate?: boolean } = {},
    ): Promise<TaskOwnershipInfo | null> {
      const db = resolveDb(resolvePrisma, tx);
      if (options.lockForUpdate) {
        const rows = await db.$queryRaw<
          Array<{
            id: number;
            project_id: number;
            created_by_id: number;
            assignee_id: number | null;
            status: string;
          }>
        >`
          SELECT id, project_id, created_by_id, assignee_id, status
          FROM tasks
          WHERE id = ${taskId}
          LIMIT 1
          FOR UPDATE;
        `;
        const row = rows[0];
        if (!row) {
          return null;
        }
        return {
          id: row.id,
          projectId: row.project_id,
          createdById: row.created_by_id,
          assigneeId: row.assignee_id,
          status: row.status as TaskStatus,
        };
      }

      const row = await db.task.findUnique({
        where: { id: taskId },
        select: {
          id: true,
          projectId: true,
          createdById: true,
          assigneeId: true,
          status: true,
        },
      });
      return row
        ? {
            ...row,
            status: row.status as TaskStatus,
          }
        : null;
    },

    async createTask(
      createdById: number,
      input: SanitizedTaskPayload,
      tx?: PrismaExecutor,
    ): Promise<Task> {
      const db = resolveDb(resolvePrisma, tx);
      const created = await db.task.create({
        data: {
          projectId: input.projectId,
          createdById,
          assigneeId: input.assigneeId,
          title: input.title.trim(),
          description: input.description.trim(),
          status: input.status,
          priority: input.priority,
          dueDate: toPrismaDateOnly(input.dueDate),
        },
        include: TASK_INCLUDE,
      });

      return mapTask(created);
    },

    async replaceTask(
      taskId: number,
      input: SanitizedTaskPayload,
      tx?: PrismaExecutor,
    ): Promise<Task | null> {
      const db = resolveDb(resolvePrisma, tx);
      try {
        const updated = await db.task.update({
          where: { id: taskId },
          data: {
            projectId: input.projectId,
            assigneeId: input.assigneeId,
            title: input.title.trim(),
            description: input.description.trim(),
            status: input.status,
            priority: input.priority,
            dueDate: toPrismaDateOnly(input.dueDate),
            updatedAt: new Date(),
          },
          include: TASK_INCLUDE,
        });

        return mapTask(updated);
      } catch (error) {
        if (isRecordNotFoundError(error)) {
          return null;
        }
        throw error;
      }
    },

    async updateTask(
      taskId: number,
      patch: SanitizedTaskPatchPayload,
      tx?: PrismaExecutor,
    ): Promise<Task | null> {
      const db = resolveDb(resolvePrisma, tx);
      try {
        const updated = await db.task.update({
          where: { id: taskId },
          data: {
            ...(patch.projectId !== undefined ? { projectId: patch.projectId } : {}),
            ...(patch.assigneeId !== undefined ? { assigneeId: patch.assigneeId } : {}),
            ...(patch.title !== undefined ? { title: patch.title.trim() } : {}),
            ...(patch.description !== undefined
              ? { description: patch.description.trim() }
              : {}),
            ...(patch.status !== undefined ? { status: patch.status } : {}),
            ...(patch.priority !== undefined ? { priority: patch.priority } : {}),
            ...(patch.dueDate !== undefined
              ? { dueDate: toPrismaDateOnly(patch.dueDate) }
              : {}),
            updatedAt: new Date(),
          },
          include: TASK_INCLUDE,
        });

        return mapTask(updated);
      } catch (error) {
        if (isRecordNotFoundError(error)) {
          return null;
        }
        throw error;
      }
    },

    async deleteTask(taskId: number, tx?: PrismaExecutor): Promise<boolean> {
      const db = resolveDb(resolvePrisma, tx);
      try {
        await db.task.delete({
          where: { id: taskId },
          select: { id: true },
        });
        return true;
      } catch (error) {
        if (isRecordNotFoundError(error)) {
          return false;
        }
        throw error;
      }
    },
  };
}
