import type { AssignableProjectRole, ProjectMember, ProjectRole } from '@ransora/shared';

import { getPrismaClient } from '../config/prisma.ts';
import { AppError, isRecordNotFoundError } from '../errors/AppError.ts';
import type { PrismaClient } from '../generated/prisma/client.ts';
import { type PrismaExecutor, resolveDb } from './repositoryUtils.ts';

interface PrismaProjectMemberWithUser {
  projectId: number;
  userId: number;
  role: string;
  addedAt: Date;
  user: {
    name: string;
    email: string;
  };
}

function mapProjectMember(record: PrismaProjectMemberWithUser): ProjectMember {
  return {
    projectId: record.projectId,
    userId: record.userId,
    userName: record.user.name,
    userEmail: record.user.email,
    role: record.role as ProjectRole,
    addedAt: record.addedAt.toISOString(),
  };
}

const ROLE_ORDER: Readonly<Record<ProjectRole, number>> = {
  owner: 0,
  editor: 1,
  viewer: 2,
};

export interface ProjectMemberRepository {
  getMemberRole(
    projectId: number,
    userId: number,
    tx?: PrismaExecutor,
  ): Promise<ProjectRole | null>;
  isMember(projectId: number, userId: number, tx?: PrismaExecutor): Promise<boolean>;
  listProjectMembers(projectId: number, tx?: PrismaExecutor): Promise<ProjectMember[]>;
  addMember(
    projectId: number,
    userId: number,
    role: AssignableProjectRole,
    tx?: PrismaExecutor,
  ): Promise<ProjectMember>;
  updateMemberRole(
    projectId: number,
    userId: number,
    role: AssignableProjectRole,
    tx?: PrismaExecutor,
  ): Promise<ProjectMember | null>;
  removeMember(projectId: number, userId: number, tx?: PrismaExecutor): Promise<boolean>;
}

/**
 * Prisma ORM repository for `project_members` enforcing membership lookup,
 * owner-role immutability against casual member updates, and ordered member
 * directory views without exposing user credentials.
 */
export function createProjectMemberRepository(
  resolvePrisma: () => PrismaClient = getPrismaClient,
): ProjectMemberRepository {
  return {
    async getMemberRole(
      projectId: number,
      userId: number,
      tx?: PrismaExecutor,
    ): Promise<ProjectRole | null> {
      const db = resolveDb(resolvePrisma, tx);
      const record = await db.projectMember.findUnique({
        where: {
          projectId_userId: { projectId, userId },
        },
        select: { role: true },
      });

      return record ? (record.role as ProjectRole) : null;
    },

    async isMember(
      projectId: number,
      userId: number,
      tx?: PrismaExecutor,
    ): Promise<boolean> {
      const role = await this.getMemberRole(projectId, userId, tx);
      return role !== null;
    },

    async listProjectMembers(
      projectId: number,
      tx?: PrismaExecutor,
    ): Promise<ProjectMember[]> {
      const db = resolveDb(resolvePrisma, tx);
      const records = await db.projectMember.findMany({
        where: { projectId },
        include: {
          user: {
            select: {
              name: true,
              email: true,
            },
          },
        },
      });

      return records.map(mapProjectMember).sort((a, b) => {
        const roleDiff = ROLE_ORDER[a.role] - ROLE_ORDER[b.role];
        if (roleDiff !== 0) {
          return roleDiff;
        }
        const nameDiff = a.userName.toLowerCase().localeCompare(b.userName.toLowerCase());
        return nameDiff !== 0 ? nameDiff : a.userId - b.userId;
      });
    },

    async addMember(
      projectId: number,
      userId: number,
      role: AssignableProjectRole,
      tx?: PrismaExecutor,
    ): Promise<ProjectMember> {
      const db = resolveDb(resolvePrisma, tx);
      const created = await db.projectMember.create({
        data: {
          projectId,
          userId,
          role,
        },
        include: {
          user: {
            select: {
              name: true,
              email: true,
            },
          },
        },
      });

      return mapProjectMember(created);
    },

    async updateMemberRole(
      projectId: number,
      userId: number,
      role: AssignableProjectRole,
      tx?: PrismaExecutor,
    ): Promise<ProjectMember | null> {
      const db = resolveDb(resolvePrisma, tx);
      const existing = await db.projectMember.findUnique({
        where: {
          projectId_userId: { projectId, userId },
        },
        select: { role: true },
      });

      if (!existing) {
        return null;
      }

      if (existing.role === 'owner') {
        throw new AppError(
          409,
          'OWNER_ROLE_IMMUTABLE',
          'Project owner role cannot be downgraded via member role updates. Transfer ownership instead.',
        );
      }

      const updated = await db.projectMember.update({
        where: {
          projectId_userId: { projectId, userId },
        },
        data: { role },
        include: {
          user: {
            select: {
              name: true,
              email: true,
            },
          },
        },
      });

      return mapProjectMember(updated);
    },

    async removeMember(
      projectId: number,
      userId: number,
      tx?: PrismaExecutor,
    ): Promise<boolean> {
      const db = resolveDb(resolvePrisma, tx);
      try {
        await db.projectMember.delete({
          where: {
            projectId_userId: { projectId, userId },
          },
          select: { projectId: true },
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
