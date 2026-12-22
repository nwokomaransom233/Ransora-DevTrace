import {
  buildPaginationMeta,
  escapeLikeWildcards,
  type GlobalRole,
  type PaginationMeta,
  type PaginationQueryParams,
  type UserPublic,
  type UserSearchQueryParams,
  type UserSummary,
} from '@ransora/shared';

import { getPrismaClient } from '../config/prisma.ts';
import type { Prisma, PrismaClient } from '../generated/prisma/client.ts';
import {
  mapUserPublic,
  mapUserSummary,
  normalizePagination,
  type PrismaExecutor,
  resolveDb,
  USER_PUBLIC_SELECT,
  USER_SUMMARY_SELECT,
} from './repositoryUtils.ts';

export interface CreateUserRepoInput {
  readonly name: string;
  readonly email: string;
  readonly passwordHash: string;
  readonly role?: GlobalRole;
  readonly isActive?: boolean;
}

export interface ListUsersQueryParams extends PaginationQueryParams {
  readonly role?: GlobalRole;
  readonly isActive?: boolean;
}

export interface InternalUserAuthRecord {
  readonly user: UserPublic;
  readonly passwordHash: string;
}

interface RawUserPublicRow {
  id: number;
  name: string;
  email: string;
  role: string;
  is_active: boolean;
  created_at: Date;
  updated_at: Date;
}

interface RawUserAuthRow extends RawUserPublicRow {
  password_hash: string;
}

function mapRawUserPublic(row: RawUserPublicRow): UserPublic {
  return {
    id: row.id,
    name: row.name,
    email: row.email,
    role: row.role as GlobalRole,
    isActive: row.is_active,
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString(),
  };
}

export interface UserRepository {
  createUser(input: CreateUserRepoInput, tx?: PrismaExecutor): Promise<UserPublic>;
  findById(id: number, tx?: PrismaExecutor): Promise<UserPublic | null>;
  findByEmail(email: string, tx?: PrismaExecutor): Promise<UserPublic | null>;
  findAuthCredentialsByEmail(
    email: string,
    tx?: PrismaExecutor,
  ): Promise<InternalUserAuthRecord | null>;
  findAuthCredentialsById(
    id: number,
    tx?: PrismaExecutor,
  ): Promise<InternalUserAuthRecord | null>;
  listUsers(
    params?: ListUsersQueryParams,
    tx?: PrismaExecutor,
  ): Promise<{ items: UserPublic[]; meta: PaginationMeta }>;
  searchDirectory(
    params: UserSearchQueryParams,
    options?: { excludeUserId?: number },
    tx?: PrismaExecutor,
  ): Promise<UserSummary[]>;
  updateProfile(
    id: number,
    data: { name?: string; passwordHash?: string },
    tx?: PrismaExecutor,
  ): Promise<UserPublic | null>;
  updateAdminUserFields(
    id: number,
    data: { role?: GlobalRole; isActive?: boolean },
    tx?: PrismaExecutor,
  ): Promise<UserPublic | null>;
}

/**
 * Prisma ORM repository for `users` enforcing case-insensitive email uniqueness
 * lookups (`LOWER(email)`) and strict separation between internal `passwordHash`
 * credential queries and public `UserPublic` / `UserSummary` DTOs.
 */
export function createUserRepository(
  resolvePrisma: () => PrismaClient = getPrismaClient,
): UserRepository {
  return {
    async createUser(
      input: CreateUserRepoInput,
      tx?: PrismaExecutor,
    ): Promise<UserPublic> {
      const db = resolveDb(resolvePrisma, tx);
      const created = await db.user.create({
        data: {
          name: input.name.trim(),
          email: input.email.trim().toLowerCase(),
          passwordHash: input.passwordHash,
          role: input.role ?? 'member',
          isActive: input.isActive ?? true,
        },
        select: USER_PUBLIC_SELECT,
      });
      return mapUserPublic(created);
    },

    async findById(id: number, tx?: PrismaExecutor): Promise<UserPublic | null> {
      const db = resolveDb(resolvePrisma, tx);
      const user = await db.user.findUnique({
        where: { id },
        select: USER_PUBLIC_SELECT,
      });
      return user ? mapUserPublic(user) : null;
    },

    async findByEmail(email: string, tx?: PrismaExecutor): Promise<UserPublic | null> {
      const db = resolveDb(resolvePrisma, tx);
      const normalized = email.trim().toLowerCase();
      // Uses functional unique index uq_users_email_lower
      const rows = await db.$queryRaw<RawUserPublicRow[]>`
        SELECT id, name, email, role, is_active, created_at, updated_at
        FROM users
        WHERE LOWER(email) = LOWER(${normalized})
        LIMIT 1;
      `;
      const row = rows[0];
      return row ? mapRawUserPublic(row) : null;
    },

    async findAuthCredentialsByEmail(
      email: string,
      tx?: PrismaExecutor,
    ): Promise<InternalUserAuthRecord | null> {
      const db = resolveDb(resolvePrisma, tx);
      const normalized = email.trim().toLowerCase();
      const rows = await db.$queryRaw<RawUserAuthRow[]>`
        SELECT id, name, email, password_hash, role, is_active, created_at, updated_at
        FROM users
        WHERE LOWER(email) = LOWER(${normalized})
        LIMIT 1;
      `;
      const row = rows[0];
      if (!row) {
        return null;
      }
      return {
        user: mapRawUserPublic(row),
        passwordHash: row.password_hash,
      };
    },

    async findAuthCredentialsById(
      id: number,
      tx?: PrismaExecutor,
    ): Promise<InternalUserAuthRecord | null> {
      const db = resolveDb(resolvePrisma, tx);
      const row = await db.user.findUnique({
        where: { id },
        select: {
          ...USER_PUBLIC_SELECT,
          passwordHash: true,
        },
      });
      if (!row) {
        return null;
      }
      return {
        user: mapUserPublic(row),
        passwordHash: row.passwordHash,
      };
    },

    async listUsers(
      params: ListUsersQueryParams = {},
      tx?: PrismaExecutor,
    ): Promise<{ items: UserPublic[]; meta: PaginationMeta }> {
      const db = resolveDb(resolvePrisma, tx);
      const { limit, offset } = normalizePagination(params);

      const where: Prisma.UserWhereInput = {
        ...(params.role !== undefined ? { role: params.role } : {}),
        ...(params.isActive !== undefined ? { isActive: params.isActive } : {}),
      };

      const total = await db.user.count({ where });
      const records = await db.user.findMany({
        where,
        select: USER_PUBLIC_SELECT,
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        take: limit,
        skip: offset,
      });

      return {
        items: records.map(mapUserPublic),
        meta: buildPaginationMeta(records.length, total, limit, offset),
      };
    },

    async searchDirectory(
      params: UserSearchQueryParams,
      options: { excludeUserId?: number } = {},
      tx?: PrismaExecutor,
    ): Promise<UserSummary[]> {
      const db = resolveDb(resolvePrisma, tx);
      const limit = Math.max(1, Math.min(25, params.limit ?? 10));
      const trimmedQuery = params.q?.trim();

      const where: Prisma.UserWhereInput = {
        isActive: true,
        ...(options.excludeUserId !== undefined
          ? { id: { not: options.excludeUserId } }
          : {}),
        ...(trimmedQuery
          ? {
              OR: [
                {
                  name: {
                    contains: escapeLikeWildcards(trimmedQuery),
                    mode: 'insensitive',
                  },
                },
                {
                  email: {
                    contains: escapeLikeWildcards(trimmedQuery.toLowerCase()),
                    mode: 'insensitive',
                  },
                },
              ],
            }
          : {}),
      };

      const rows = await db.user.findMany({
        where,
        select: USER_SUMMARY_SELECT,
        orderBy: [{ name: 'asc' }, { id: 'asc' }],
        take: limit,
      });

      return rows.map(mapUserSummary);
    },

    async updateProfile(
      id: number,
      data: { name?: string; passwordHash?: string },
      tx?: PrismaExecutor,
    ): Promise<UserPublic | null> {
      const db = resolveDb(resolvePrisma, tx);
      const existing = await db.user.findUnique({
        where: { id },
        select: { id: true },
      });
      if (!existing) {
        return null;
      }

      const updated = await db.user.update({
        where: { id },
        data: {
          ...(data.name !== undefined ? { name: data.name.trim() } : {}),
          ...(data.passwordHash !== undefined ? { passwordHash: data.passwordHash } : {}),
          updatedAt: new Date(),
        },
        select: USER_PUBLIC_SELECT,
      });
      return mapUserPublic(updated);
    },

    async updateAdminUserFields(
      id: number,
      data: { role?: GlobalRole; isActive?: boolean },
      tx?: PrismaExecutor,
    ): Promise<UserPublic | null> {
      const db = resolveDb(resolvePrisma, tx);
      const existing = await db.user.findUnique({
        where: { id },
        select: { id: true },
      });
      if (!existing) {
        return null;
      }

      const updated = await db.user.update({
        where: { id },
        data: {
          ...(data.role !== undefined ? { role: data.role } : {}),
          ...(data.isActive !== undefined ? { isActive: data.isActive } : {}),
          updatedAt: new Date(),
        },
        select: USER_PUBLIC_SELECT,
      });
      return mapUserPublic(updated);
    },
  };
}
