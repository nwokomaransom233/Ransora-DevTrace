import type {
  Project,
  ProjectFilterParams,
  ProjectRole,
  ProjectStatus,
  SanitizedProjectPatchPayload,
  SanitizedProjectPayload,
} from '@ransora/shared';

import { getPrismaClient } from '../config/prisma.ts';
import { isRecordNotFoundError } from '../errors/AppError.ts';
import type { PrismaClient } from '../generated/prisma/client.ts';
import { type PrismaExecutor, resolveDb, runInTransaction } from './repositoryUtils.ts';

interface PrismaProjectJoinedRow {
  id: number;
  ownerId: number;
  name: string;
  description: string;
  status: string;
  createdAt: Date;
  updatedAt: Date;
  owner: {
    name: string;
  };
  members: Array<{
    role: string;
  }>;
  _count: {
    tasks: number;
    members: number;
  };
}

function mapProject(record: PrismaProjectJoinedRow, completedTaskCount: number): Project {
  const membership = record.members[0];
  if (!membership) {
    throw new Error(`Project ${record.id} queried without caller membership context.`);
  }

  return {
    id: record.id,
    ownerId: record.ownerId,
    ownerName: record.owner.name,
    currentUserRole: membership.role as ProjectRole,
    name: record.name,
    description: record.description,
    status: record.status as ProjectStatus,
    taskCount: record._count.tasks,
    completedTaskCount,
    memberCount: record._count.members,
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
  listProjectsForUser(
    userId: number,
    filters?: ProjectFilterParams,
    tx?: PrismaExecutor,
  ): Promise<Project[]>;
  findProjectByIdForUser(
    projectId: number,
    userId: number,
    tx?: PrismaExecutor,
  ): Promise<Project | null>;
  existsById(projectId: number, tx?: PrismaExecutor): Promise<boolean>;
  createProjectWithOwner(
    ownerId: number,
    input: SanitizedProjectPayload,
    tx?: PrismaExecutor,
  ): Promise<Project>;
  replaceProject(
    projectId: number,
    actorUserId: number,
    input: SanitizedProjectPayload,
    tx?: PrismaExecutor,
  ): Promise<Project | null>;
  updateProject(
    projectId: number,
    actorUserId: number,
    patch: SanitizedProjectPatchPayload,
    tx?: PrismaExecutor,
  ): Promise<Project | null>;
  transferOwnership(
    projectId: number,
    newOwnerId: number,
    tx?: PrismaExecutor,
  ): Promise<Project | null>;
  deleteProject(projectId: number, tx?: PrismaExecutor): Promise<boolean>;
}

/**
 * Prisma ORM repository for `projects`, enforcing least-privilege project
 * membership scoping (`members.some({ userId })`), atomic owner membership
 * creation on insert, and atomic multi-statement ownership transfer inside
 * deferred consistency trigger transactions.
 */
export function createProjectRepository(
  resolvePrisma: () => PrismaClient = getPrismaClient,
): ProjectRepository {
  return {
    async listProjectsForUser(
      userId: number,
      filters: ProjectFilterParams = {},
      tx?: PrismaExecutor,
    ): Promise<Project[]> {
      const db = resolveDb(resolvePrisma, tx);
      const records = await db.project.findMany({
        where: {
          ...(filters.status !== undefined ? { status: filters.status } : {}),
          members: {
            some: { userId },
          },
        },
        include: {
          owner: { select: { name: true } },
          members: {
            where: { userId },
            select: { role: true },
            take: 1,
          },
          _count: {
            select: {
              tasks: true,
              members: true,
            },
          },
        },
      });

      if (records.length === 0) {
        return [];
      }

      const projectIds = records.map((record) => record.id);
      const completedGroups = await db.task.groupBy({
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

    async findProjectByIdForUser(
      projectId: number,
      userId: number,
      tx?: PrismaExecutor,
    ): Promise<Project | null> {
      const db = resolveDb(resolvePrisma, tx);
      const record = await db.project.findFirst({
        where: {
          id: projectId,
          members: {
            some: { userId },
          },
        },
        include: {
          owner: { select: { name: true } },
          members: {
            where: { userId },
            select: { role: true },
            take: 1,
          },
          _count: {
            select: {
              tasks: true,
              members: true,
            },
          },
        },
      });

      if (!record) {
        return null;
      }

      const completedTaskCount = await db.task.count({
        where: { projectId, status: 'done' },
      });

      return mapProject(record, completedTaskCount);
    },

    async existsById(projectId: number, tx?: PrismaExecutor): Promise<boolean> {
      const db = resolveDb(resolvePrisma, tx);
      const count = await db.project.count({ where: { id: projectId } });
      return count > 0;
    },

    async createProjectWithOwner(
      ownerId: number,
      input: SanitizedProjectPayload,
      tx?: PrismaExecutor,
    ): Promise<Project> {
      return runInTransaction(
        resolvePrisma,
        async (trx) => {
          const created = await trx.project.create({
            data: {
              ownerId,
              name: input.name.trim(),
              description: input.description.trim(),
              status: input.status,
            },
            include: {
              owner: { select: { name: true } },
            },
          });

          await trx.projectMember.create({
            data: {
              projectId: created.id,
              userId: ownerId,
              role: 'owner',
            },
          });

          return {
            id: created.id,
            ownerId: created.ownerId,
            ownerName: created.owner.name,
            currentUserRole: 'owner',
            name: created.name,
            description: created.description,
            status: created.status as ProjectStatus,
            taskCount: 0,
            completedTaskCount: 0,
            memberCount: 1,
            createdAt: created.createdAt.toISOString(),
            updatedAt: created.updatedAt.toISOString(),
          };
        },
        tx,
      );
    },

    async replaceProject(
      projectId: number,
      actorUserId: number,
      input: SanitizedProjectPayload,
      tx?: PrismaExecutor,
    ): Promise<Project | null> {
      const db = resolveDb(resolvePrisma, tx);
      try {
        const updated = await db.project.update({
          where: { id: projectId },
          data: {
            name: input.name.trim(),
            description: input.description.trim(),
            status: input.status,
            updatedAt: new Date(),
          },
          include: {
            owner: { select: { name: true } },
            members: {
              where: { userId: actorUserId },
              select: { role: true },
              take: 1,
            },
            _count: {
              select: {
                tasks: true,
                members: true,
              },
            },
          },
        });

        const completedTaskCount = await db.task.count({
          where: { projectId, status: 'done' },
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
      projectId: number,
      actorUserId: number,
      patch: SanitizedProjectPatchPayload,
      tx?: PrismaExecutor,
    ): Promise<Project | null> {
      const db = resolveDb(resolvePrisma, tx);
      try {
        const updated = await db.project.update({
          where: { id: projectId },
          data: {
            ...(patch.name !== undefined ? { name: patch.name.trim() } : {}),
            ...(patch.description !== undefined
              ? { description: patch.description.trim() }
              : {}),
            ...(patch.status !== undefined ? { status: patch.status } : {}),
            updatedAt: new Date(),
          },
          include: {
            owner: { select: { name: true } },
            members: {
              where: { userId: actorUserId },
              select: { role: true },
              take: 1,
            },
            _count: {
              select: {
                tasks: true,
                members: true,
              },
            },
          },
        });

        const completedTaskCount = await db.task.count({
          where: { projectId, status: 'done' },
        });

        return mapProject(updated, completedTaskCount);
      } catch (error) {
        if (isRecordNotFoundError(error)) {
          return null;
        }
        throw error;
      }
    },

    async transferOwnership(
      projectId: number,
      newOwnerId: number,
      tx?: PrismaExecutor,
    ): Promise<Project | null> {
      return runInTransaction(
        resolvePrisma,
        async (trx) => {
          const existing = await trx.project.findUnique({
            where: { id: projectId },
            select: { id: true, ownerId: true },
          });
          if (!existing) {
            return null;
          }

          if (existing.ownerId !== newOwnerId) {
            // Demote current owner first to keep non-deferred uq_project_members_single_owner valid
            await trx.projectMember.updateMany({
              where: {
                projectId,
                userId: existing.ownerId,
                role: 'owner',
              },
              data: { role: 'editor' },
            });

            await trx.projectMember.upsert({
              where: {
                projectId_userId: {
                  projectId,
                  userId: newOwnerId,
                },
              },
              update: { role: 'owner' },
              create: {
                projectId,
                userId: newOwnerId,
                role: 'owner',
              },
            });

            await trx.project.update({
              where: { id: projectId },
              data: {
                ownerId: newOwnerId,
                updatedAt: new Date(),
              },
            });
          }

          const refreshed = await trx.project.findUniqueOrThrow({
            where: { id: projectId },
            include: {
              owner: { select: { name: true } },
              members: {
                where: { userId: newOwnerId },
                select: { role: true },
                take: 1,
              },
              _count: {
                select: {
                  tasks: true,
                  members: true,
                },
              },
            },
          });

          const completedTaskCount = await trx.task.count({
            where: { projectId, status: 'done' },
          });

          return mapProject(refreshed, completedTaskCount);
        },
        tx,
      );
    },

    async deleteProject(projectId: number, tx?: PrismaExecutor): Promise<boolean> {
      const db = resolveDb(resolvePrisma, tx);
      try {
        await db.project.delete({
          where: { id: projectId },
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
