import {
  escapeLikeWildcards,
  type Project,
  type ProjectFilterParams,
  type ProjectRole,
  type ProjectStatus,
  type SanitizedProjectPatchPayload,
  type SanitizedProjectPayload,
} from '@ransora/shared';

import { getPrismaClient } from '../config/prisma.ts';
import {
  AppError,
  getPostgresErrorConstraint,
  isForeignKeyConstraintError,
  isRecordNotFoundError,
} from '../errors/AppError.ts';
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

export interface ProjectOwnershipInfo {
  readonly id: number;
  readonly ownerId: number;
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
  findProjectOwnerAndExistence(
    projectId: number,
    tx?: PrismaExecutor,
    options?: { readonly lockForUpdate?: boolean },
  ): Promise<ProjectOwnershipInfo | null>;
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
    options?: { readonly expectedOwnerId?: number },
  ): Promise<Project | null>;
  deleteProject(projectId: number, tx?: PrismaExecutor): Promise<boolean>;
  deleteProjectByOwner(
    projectId: number,
    actorUserId: number,
    tx?: PrismaExecutor,
  ): Promise<boolean | null>;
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
  async function updateAuthorizedOwnerProject(
    projectId: number,
    actorUserId: number,
    data: { name?: string; description?: string; status?: string; updatedAt: Date },
    tx?: PrismaExecutor,
  ): Promise<Project | null> {
    return runInTransaction(
      resolvePrisma,
      async (trx) => {
        // Guard inside transaction before any mutation so non-members/non-owners never write rows.
        const target = await trx.project.findUnique({
          where: { id: projectId },
          select: {
            id: true,
            ownerId: true,
            members: {
              where: { userId: actorUserId },
              select: { role: true },
              take: 1,
            },
          },
        });

        if (!target) {
          return null;
        }

        const membership = target.members[0];
        if (
          !membership ||
          membership.role !== 'owner' ||
          target.ownerId !== actorUserId
        ) {
          throw new AppError(
            403,
            'FORBIDDEN',
            'Only the project owner can update this project.',
          );
        }

        try {
          const updated = await trx.project.update({
            where: { id: projectId },
            data,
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

          const completedTaskCount = await trx.task.count({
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
      tx,
    );
  }

  return {
    async listProjectsForUser(
      userId: number,
      filters: ProjectFilterParams = {},
      tx?: PrismaExecutor,
    ): Promise<Project[]> {
      const db = resolveDb(resolvePrisma, tx);
      const trimmedSearch = filters.search?.trim();
      const escapedSearch = trimmedSearch
        ? escapeLikeWildcards(trimmedSearch)
        : undefined;
      const records = await db.project.findMany({
        where: {
          ...(filters.status !== undefined ? { status: filters.status } : {}),
          ...(escapedSearch
            ? {
                OR: [
                  { name: { contains: escapedSearch, mode: 'insensitive' } },
                  { description: { contains: escapedSearch, mode: 'insensitive' } },
                ],
              }
            : {}),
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

    async findProjectOwnerAndExistence(
      projectId: number,
      tx?: PrismaExecutor,
      options: { readonly lockForUpdate?: boolean } = {},
    ): Promise<ProjectOwnershipInfo | null> {
      const db = resolveDb(resolvePrisma, tx);
      if (options.lockForUpdate) {
        const rows = await db.$queryRaw<Array<{ id: number; owner_id: number }>>`
          SELECT id, owner_id
          FROM projects
          WHERE id = ${projectId}
          LIMIT 1
          FOR UPDATE;
        `;
        const row = rows[0];
        return row ? { id: row.id, ownerId: row.owner_id } : null;
      }

      const row = await db.project.findUnique({
        where: { id: projectId },
        select: { id: true, ownerId: true },
      });
      return row ?? null;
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
      return updateAuthorizedOwnerProject(
        projectId,
        actorUserId,
        {
          name: input.name.trim(),
          description: input.description.trim(),
          status: input.status,
          updatedAt: new Date(),
        },
        tx,
      );
    },

    async updateProject(
      projectId: number,
      actorUserId: number,
      patch: SanitizedProjectPatchPayload,
      tx?: PrismaExecutor,
    ): Promise<Project | null> {
      return updateAuthorizedOwnerProject(
        projectId,
        actorUserId,
        {
          ...(patch.name !== undefined ? { name: patch.name.trim() } : {}),
          ...(patch.description !== undefined
            ? { description: patch.description.trim() }
            : {}),
          ...(patch.status !== undefined ? { status: patch.status } : {}),
          updatedAt: new Date(),
        },
        tx,
      );
    },

    async transferOwnership(
      projectId: number,
      newOwnerId: number,
      tx?: PrismaExecutor,
      options: { readonly expectedOwnerId?: number } = {},
    ): Promise<Project | null> {
      return runInTransaction(
        resolvePrisma,
        async (trx) => {
          const lockedRows = await trx.$queryRaw<Array<{ id: number; owner_id: number }>>`
            SELECT id, owner_id
            FROM projects
            WHERE id = ${projectId}
            LIMIT 1
            FOR UPDATE;
          `;
          const existing = lockedRows[0];
          if (!existing) {
            return null;
          }

          if (
            options.expectedOwnerId !== undefined &&
            existing.owner_id !== options.expectedOwnerId
          ) {
            throw new AppError(
              403,
              'FORBIDDEN',
              'Only the current project owner can transfer project ownership.',
            );
          }

          if (existing.owner_id !== newOwnerId) {
            // Demote current owner first to keep non-deferred uq_project_members_single_owner valid
            await trx.projectMember.updateMany({
              where: {
                projectId,
                userId: existing.owner_id,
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

    async deleteProjectByOwner(
      projectId: number,
      actorUserId: number,
      tx?: PrismaExecutor,
    ): Promise<boolean | null> {
      return runInTransaction(
        resolvePrisma,
        async (trx) => {
          const lockedRows = await trx.$queryRaw<Array<{ id: number; owner_id: number }>>`
            SELECT id, owner_id
            FROM projects
            WHERE id = ${projectId}
            LIMIT 1
            FOR UPDATE;
          `;
          const existing = lockedRows[0];
          if (!existing) {
            return null;
          }

          const membership = await trx.projectMember.findUnique({
            where: {
              projectId_userId: { projectId, userId: actorUserId },
            },
            select: { role: true },
          });

          if (
            !membership ||
            membership.role !== 'owner' ||
            existing.owner_id !== actorUserId
          ) {
            throw new AppError(
              403,
              'FORBIDDEN',
              'Only the project owner can delete this project.',
            );
          }

          try {
            await trx.project.delete({
              where: { id: projectId },
              select: { id: true },
            });
            return true;
          } catch (error) {
            if (
              isForeignKeyConstraintError(error) &&
              getPostgresErrorConstraint(error) === 'fk_tasks_project_id'
            ) {
              throw new AppError(
                409,
                'PROJECT_HAS_TASKS',
                'Cannot delete project because tasks are still assigned to it.',
              );
            }
            throw error;
          }
        },
        tx,
      );
    },
  };
}
