import type {
  SanitizedTaskPatchPayload,
  SanitizedTaskPayload,
  Task,
  TaskFilterParams,
  TaskPriority,
  TaskStatus,
  TaskSummary,
  TaskSummaryQueryParams,
} from '@ransora/shared';

import { getPrismaClient } from '../config/prisma.ts';
import { isRecordNotFoundError } from '../errors/AppError.ts';
import type { Prisma, PrismaClient } from '../generated/prisma/client.ts';

interface PrismaTaskWithProject {
  id: number;
  projectId: number;
  title: string;
  description: string;
  status: string;
  priority: string;
  assignee: string;
  dueDate: Date | null;
  createdAt: Date;
  updatedAt: Date;
  project: {
    name: string;
  };
}

function escapeLikePattern(rawSearch: string): string {
  return rawSearch.replace(/[\\%_]/g, (char) => `\\${char}`);
}

function toPrismaDate(isoDate: string | null): Date | null {
  if (isoDate === null) {
    return null;
  }
  return new Date(`${isoDate}T00:00:00.000Z`);
}

function formatPrismaDate(value: Date | null): string | null {
  if (value === null) {
    return null;
  }
  return value.toISOString().slice(0, 10);
}

function mapTask(record: PrismaTaskWithProject): Task {
  return {
    id: record.id,
    projectId: record.projectId,
    projectName: record.project.name,
    title: record.title,
    description: record.description,
    status: record.status as TaskStatus,
    priority: record.priority as TaskPriority,
    assignee: record.assignee,
    dueDate: formatPrismaDate(record.dueDate),
    createdAt: record.createdAt.toISOString(),
    updatedAt: record.updatedAt.toISOString(),
  };
}

export interface TaskRepository {
  getTaskSummary(params?: TaskSummaryQueryParams): Promise<TaskSummary>;
  listTasks(filters?: TaskFilterParams): Promise<Task[]>;
  findTaskById(id: number): Promise<Task | null>;
  createTask(input: SanitizedTaskPayload): Promise<Task>;
  replaceTask(id: number, input: SanitizedTaskPayload): Promise<Task | null>;
  updateTask(id: number, patch: SanitizedTaskPatchPayload): Promise<Task | null>;
  deleteTask(id: number): Promise<boolean>;
}

/**
 * Prisma ORM implementation of TaskRepository supporting relational project
 * includes, groupBy status summaries, escaped case-insensitive search, and
 * UTC date-only preservation for PostgreSQL DATE columns.
 */
export function createTaskRepository(
  resolvePrisma: () => PrismaClient = getPrismaClient,
): TaskRepository {
  return {
    async getTaskSummary(params: TaskSummaryQueryParams = {}): Promise<TaskSummary> {
      const prisma = resolvePrisma();
      const where: Prisma.TaskWhereInput | undefined =
        params.projectId !== undefined ? { projectId: params.projectId } : undefined;

      const grouped = await prisma.task.groupBy({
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

    async listTasks(filters: TaskFilterParams = {}): Promise<Task[]> {
      const prisma = resolvePrisma();
      const conditions: Prisma.TaskWhereInput[] = [];

      if (filters.status !== undefined) {
        conditions.push({ status: filters.status });
      }
      if (filters.priority !== undefined) {
        conditions.push({ priority: filters.priority });
      }
      if (filters.projectId !== undefined) {
        conditions.push({ projectId: filters.projectId });
      }
      if (filters.search !== undefined && filters.search.length > 0) {
        const escaped = escapeLikePattern(filters.search);
        conditions.push({
          OR: [
            { title: { contains: escaped, mode: 'insensitive' } },
            { description: { contains: escaped, mode: 'insensitive' } },
            { assignee: { contains: escaped, mode: 'insensitive' } },
            { project: { is: { name: { contains: escaped, mode: 'insensitive' } } } },
          ],
        });
      }

      const records = await prisma.task.findMany({
        where: conditions.length > 0 ? { AND: conditions } : undefined,
        include: {
          project: {
            select: { name: true },
          },
        },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      });

      return records.map(mapTask);
    },

    async findTaskById(id: number): Promise<Task | null> {
      const prisma = resolvePrisma();
      const record = await prisma.task.findUnique({
        where: { id },
        include: {
          project: {
            select: { name: true },
          },
        },
      });

      return record ? mapTask(record) : null;
    },

    async createTask(input: SanitizedTaskPayload): Promise<Task> {
      const prisma = resolvePrisma();
      const created = await prisma.task.create({
        data: {
          projectId: input.projectId,
          title: input.title,
          description: input.description,
          status: input.status,
          priority: input.priority,
          assignee: input.assignee,
          dueDate: toPrismaDate(input.dueDate),
        },
        include: {
          project: {
            select: { name: true },
          },
        },
      });

      return mapTask(created);
    },

    async replaceTask(id: number, input: SanitizedTaskPayload): Promise<Task | null> {
      const prisma = resolvePrisma();
      try {
        const updated = await prisma.task.update({
          where: { id },
          data: {
            projectId: input.projectId,
            title: input.title,
            description: input.description,
            status: input.status,
            priority: input.priority,
            assignee: input.assignee,
            dueDate: toPrismaDate(input.dueDate),
            updatedAt: new Date(),
          },
          include: {
            project: {
              select: { name: true },
            },
          },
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
      id: number,
      patch: SanitizedTaskPatchPayload,
    ): Promise<Task | null> {
      const prisma = resolvePrisma();
      try {
        const updated = await prisma.task.update({
          where: { id },
          data: {
            ...(patch.projectId !== undefined ? { projectId: patch.projectId } : {}),
            ...(patch.title !== undefined ? { title: patch.title } : {}),
            ...(patch.description !== undefined
              ? { description: patch.description }
              : {}),
            ...(patch.status !== undefined ? { status: patch.status } : {}),
            ...(patch.priority !== undefined ? { priority: patch.priority } : {}),
            ...(patch.assignee !== undefined ? { assignee: patch.assignee } : {}),
            ...(patch.dueDate !== undefined
              ? { dueDate: toPrismaDate(patch.dueDate) }
              : {}),
            updatedAt: new Date(),
          },
          include: {
            project: {
              select: { name: true },
            },
          },
        });

        return mapTask(updated);
      } catch (error) {
        if (isRecordNotFoundError(error)) {
          return null;
        }
        throw error;
      }
    },

    async deleteTask(id: number): Promise<boolean> {
      const prisma = resolvePrisma();
      try {
        await prisma.task.delete({
          where: { id },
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
