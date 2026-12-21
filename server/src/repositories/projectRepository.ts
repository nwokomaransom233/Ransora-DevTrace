import type {
  Project,
  ProjectFilterParams,
  ProjectStatus,
  SanitizedProjectPatchPayload,
  SanitizedProjectPayload,
} from '@ransora/shared';

import { getPrismaClient } from '../config/prisma.ts';
import { isRecordNotFoundError } from '../errors/AppError.ts';
import type { PrismaClient } from '../generated/prisma/client.ts';

interface PrismaProjectWithCount {
  id: number;
  name: string;
  description: string;
  status: string;
  createdAt: Date;
  updatedAt: Date;
  _count: {
    tasks: number;
  };
}

function mapProject(
  record: PrismaProjectWithCount,
  completedTaskCount: number,
): Project {
  return {
    id: record.id,
    name: record.name,
    description: record.description,
    status: record.status as ProjectStatus,
    taskCount: record._count.tasks,
    completedTaskCount,
    createdAt: record.createdAt.toISOString(),
    updatedAt: record.updatedAt.toISOString(),
  };
}

function sortProjectsByNameAsc(projects: Project[]): Project[] {
  return projects.sort((a, b) => {
    const nameDiff = a.name.toLowerCase().localeCompare(b.name.toLowerCase());
    return nameDiff !== 0 ? nameDiff : a.id - b.id;
  });
}

export interface ProjectRepository {
  listProjects(filters?: ProjectFilterParams): Promise<Project[]>;
  findProjectById(id: number): Promise<Project | null>;
  existsById(id: number): Promise<boolean>;
  createProject(input: SanitizedProjectPayload): Promise<Project>;
  replaceProject(id: number, input: SanitizedProjectPayload): Promise<Project | null>;
  updateProject(id: number, patch: SanitizedProjectPatchPayload): Promise<Project | null>;
  deleteProject(id: number): Promise<boolean>;
}

/**
 * Prisma ORM implementation of ProjectRepository managing relational Project
 * records and aggregate Task counts against PostgreSQL 17.
 */
export function createProjectRepository(
  resolvePrisma: () => PrismaClient = getPrismaClient,
): ProjectRepository {
  return {
    async listProjects(filters: ProjectFilterParams = {}): Promise<Project[]> {
      const prisma = resolvePrisma();
      const where = filters.status !== undefined ? { status: filters.status } : undefined;

      const records = await prisma.project.findMany({
        where,
        include: {
          _count: {
            select: { tasks: true },
          },
        },
      });

      if (records.length === 0) {
        return [];
      }

      const projectIds = records.map((record) => record.id);
      const completedGroups = await prisma.task.groupBy({
        by: ['projectId'],
        where: {
          projectId: { in: projectIds },
          status: 'done',
        },
        _count: { _all: true },
      });

      const completedByProject = new Map<number, number>();
      for (const group of completedGroups) {
        completedByProject.set(group.projectId, group._count._all);
      }

      return sortProjectsByNameAsc(
        records.map((record) =>
          mapProject(record, completedByProject.get(record.id) ?? 0),
        ),
      );
    },

    async findProjectById(id: number): Promise<Project | null> {
      const prisma = resolvePrisma();
      const record = await prisma.project.findUnique({
        where: { id },
        include: {
          _count: {
            select: { tasks: true },
          },
        },
      });

      if (!record) {
        return null;
      }

      const completedTaskCount = await prisma.task.count({
        where: { projectId: id, status: 'done' },
      });

      return mapProject(record, completedTaskCount);
    },

    async existsById(id: number): Promise<boolean> {
      const prisma = resolvePrisma();
      const count = await prisma.project.count({ where: { id } });
      return count > 0;
    },

    async createProject(input: SanitizedProjectPayload): Promise<Project> {
      const prisma = resolvePrisma();
      const created = await prisma.project.create({
        data: {
          name: input.name,
          description: input.description,
          status: input.status,
        },
      });

      return {
        id: created.id,
        name: created.name,
        description: created.description,
        status: created.status as ProjectStatus,
        taskCount: 0,
        completedTaskCount: 0,
        createdAt: created.createdAt.toISOString(),
        updatedAt: created.updatedAt.toISOString(),
      };
    },

    async replaceProject(
      id: number,
      input: SanitizedProjectPayload,
    ): Promise<Project | null> {
      const prisma = resolvePrisma();
      try {
        const updated = await prisma.project.update({
          where: { id },
          data: {
            name: input.name,
            description: input.description,
            status: input.status,
            updatedAt: new Date(),
          },
          include: {
            _count: {
              select: { tasks: true },
            },
          },
        });

        const completedTaskCount = await prisma.task.count({
          where: { projectId: id, status: 'done' },
        });

        return mapProject(updated, completedTaskCount);
      } catch (error) {
        if (isRecordNotFoundError(error)) {
          return null;
        }
        throw error;
      }
    },

    async updateProject(
      id: number,
      patch: SanitizedProjectPatchPayload,
    ): Promise<Project | null> {
      const prisma = resolvePrisma();
      try {
        const updated = await prisma.project.update({
          where: { id },
          data: {
            ...(patch.name !== undefined ? { name: patch.name } : {}),
            ...(patch.description !== undefined
              ? { description: patch.description }
              : {}),
            ...(patch.status !== undefined ? { status: patch.status } : {}),
            updatedAt: new Date(),
          },
          include: {
            _count: {
              select: { tasks: true },
            },
          },
        });

        const completedTaskCount = await prisma.task.count({
          where: { projectId: id, status: 'done' },
        });

        return mapProject(updated, completedTaskCount);
      } catch (error) {
        if (isRecordNotFoundError(error)) {
          return null;
        }
        throw error;
      }
    },

    async deleteProject(id: number): Promise<boolean> {
      const prisma = resolvePrisma();
      try {
        await prisma.project.delete({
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
