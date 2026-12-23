import {
  type AdminUsersQueryParams,
  type AppointableGlobalRole,
  buildPaginationMeta,
  escapeLikeWildcards,
  type GlobalRole,
  isAppointableGlobalRole,
  type PaginationMeta,
  type UserPublic,
  type UserSearchQueryParams,
  type UserSummary,
} from '@ransora/shared';

import { getPrismaClient } from '../config/prisma.ts';
import { AppError } from '../errors/AppError.ts';
import type { Prisma, PrismaClient } from '../generated/prisma/client.ts';
import {
  mapUserPublic,
  mapUserSummary,
  normalizePagination,
  type PrismaExecutor,
  resolveDb,
  runInTransaction,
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

export type ListUsersQueryParams = Readonly<AdminUsersQueryParams>;

export interface InternalUserAuthRecord {
  readonly user: UserPublic;
  readonly passwordHash: string;
}

export interface CreateBootstrapSuperAdminInput {
  readonly name: string;
  readonly email: string;
  readonly passwordHash: string;
}

export interface UpdateUserRoleAtomicInput {
  readonly actorSuperAdminId: number;
  readonly targetUserId: number;
  readonly newRole: AppointableGlobalRole;
}

export interface UpdateUserRoleAtomicResult {
  readonly previousRole: GlobalRole;
  readonly user: UserPublic;
  readonly changed: boolean;
}

export interface UpdateAdminUserFieldsOptions {
  readonly actorUserId?: number;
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
  findAuthCredentialsByIdForUpdate(
    id: number,
    tx: PrismaExecutor,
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
    data: { role?: AppointableGlobalRole; isActive?: boolean },
    tx?: PrismaExecutor,
    options?: UpdateAdminUserFieldsOptions,
  ): Promise<UserPublic | null>;
  countByRole(role: GlobalRole, tx?: PrismaExecutor): Promise<number>;
  createBootstrapSuperAdmin(input: CreateBootstrapSuperAdminInput): Promise<UserPublic>;
  updateUserRoleAtomic(
    input: UpdateUserRoleAtomicInput,
  ): Promise<UpdateUserRoleAtomicResult>;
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

    async findAuthCredentialsByIdForUpdate(
      id: number,
      tx: PrismaExecutor,
    ): Promise<InternalUserAuthRecord | null> {
      const rows = await tx.$queryRaw<RawUserAuthRow[]>`
        SELECT id, name, email, password_hash, role, is_active, created_at, updated_at
        FROM users
        WHERE id = ${id}
        LIMIT 1
        FOR UPDATE;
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
      data: { role?: AppointableGlobalRole; isActive?: boolean },
      tx?: PrismaExecutor,
      options?: UpdateAdminUserFieldsOptions,
    ): Promise<UserPublic | null> {
      if (data.role !== undefined && !isAppointableGlobalRole(data.role)) {
        throw new AppError(
          400,
          'VALIDATION_ERROR',
          'Only admin or member roles may be assigned.',
        );
      }

      const actorUserId = options?.actorUserId;
      if (actorUserId !== undefined && actorUserId === id) {
        throw new AppError(
          409,
          'SELF_MODIFICATION_FORBIDDEN',
          'Administrators cannot modify their own account status or role.',
        );
      }

      return runInTransaction(
        resolvePrisma,
        async (trx) => {
          const orderedLockIds =
            actorUserId !== undefined ? [actorUserId, id].sort((a, b) => a - b) : [id];

          const lockedRows = await trx.$queryRaw<RawUserPublicRow[]>`
            SELECT id, name, email, role, is_active, created_at, updated_at
            FROM users
            WHERE id = ANY(${orderedLockIds}::int[])
            ORDER BY id ASC
            FOR UPDATE;
          `;

          let actorRow: RawUserPublicRow | undefined;
          if (actorUserId !== undefined) {
            actorRow = lockedRows.find((row) => row.id === actorUserId);
            if (!actorRow) {
              throw new AppError(
                403,
                'FORBIDDEN',
                'You do not have permission to perform administrative user updates.',
              );
            }
            if (!actorRow.is_active) {
              throw new AppError(
                403,
                'ACCOUNT_DISABLED',
                'Authenticated user account has been disabled.',
              );
            }
            if (actorRow.role !== 'super_admin' && actorRow.role !== 'admin') {
              throw new AppError(
                403,
                'FORBIDDEN',
                'You do not have permission to perform administrative user updates.',
              );
            }
            if (data.role !== undefined && actorRow.role !== 'super_admin') {
              throw new AppError(
                403,
                'FORBIDDEN',
                'Only the Super Administrator may appoint or revoke administrators.',
              );
            }
          }

          const targetRow = lockedRows.find((row) => row.id === id);
          if (!targetRow) {
            return null;
          }

          if (targetRow.role === 'super_admin') {
            throw new AppError(
              403,
              'FORBIDDEN',
              'The Super Administrator account cannot be modified through administrative update helpers.',
            );
          }

          if (
            actorRow !== undefined &&
            actorRow.role === 'admin' &&
            targetRow.role === 'admin'
          ) {
            throw new AppError(
              403,
              'FORBIDDEN',
              'Administrators cannot modify peer Administrator accounts.',
            );
          }

          const effectiveActive = data.isActive ?? targetRow.is_active;
          if (data.role === 'admin' && !effectiveActive) {
            throw new AppError(
              400,
              'VALIDATION_ERROR',
              'Disabled user accounts cannot be promoted to Administrator.',
            );
          }

          const updated = await trx.user.update({
            where: { id },
            data: {
              ...(data.role !== undefined ? { role: data.role } : {}),
              ...(data.isActive !== undefined ? { isActive: data.isActive } : {}),
              updatedAt: new Date(),
            },
            select: USER_PUBLIC_SELECT,
          });

          if (data.isActive === false) {
            const now = new Date();
            await trx.$executeRaw`
              UPDATE refresh_tokens
              SET revoked_at = ${now}
              WHERE user_id = ${id}
                AND revoked_at IS NULL;
            `;
          }

          return mapUserPublic(updated);
        },
        tx,
      );
    },

    async countByRole(role: GlobalRole, tx?: PrismaExecutor): Promise<number> {
      const db = resolveDb(resolvePrisma, tx);
      return db.user.count({
        where: { role },
      });
    },

    async createBootstrapSuperAdmin(
      input: CreateBootstrapSuperAdminInput,
    ): Promise<UserPublic> {
      return runInTransaction(resolvePrisma, async (trx) => {
        const existingSuperAdmin = await trx.$queryRaw<Array<{ id: number }>>`
          SELECT id
          FROM users
          WHERE role = 'super_admin'
          LIMIT 1
          FOR UPDATE;
        `;

        if (existingSuperAdmin.length > 0) {
          throw new AppError(
            409,
            'SUPER_ADMIN_ALREADY_EXISTS',
            'A Super Administrator account already exists.',
          );
        }

        const created = await trx.user.create({
          data: {
            name: input.name.trim(),
            email: input.email.trim().toLowerCase(),
            passwordHash: input.passwordHash,
            role: 'super_admin',
            isActive: true,
          },
          select: USER_PUBLIC_SELECT,
        });

        return mapUserPublic(created);
      });
    },

    async updateUserRoleAtomic(
      input: UpdateUserRoleAtomicInput,
    ): Promise<UpdateUserRoleAtomicResult> {
      if (input.actorSuperAdminId === input.targetUserId) {
        throw new AppError(
          409,
          'SELF_MODIFICATION_FORBIDDEN',
          'Super Administrator cannot modify their own account role.',
        );
      }

      return runInTransaction(resolvePrisma, async (trx) => {
        const orderedLockIds = [input.actorSuperAdminId, input.targetUserId].sort(
          (a, b) => a - b,
        );

        const lockedRows = await trx.$queryRaw<RawUserPublicRow[]>`
          SELECT id, name, email, role, is_active, created_at, updated_at
          FROM users
          WHERE id = ANY(${orderedLockIds}::int[])
          ORDER BY id ASC
          FOR UPDATE;
        `;

        const actorRow = lockedRows.find((row) => row.id === input.actorSuperAdminId);
        if (!actorRow || actorRow.role !== 'super_admin') {
          throw new AppError(
            403,
            'FORBIDDEN',
            'Only the Super Administrator may appoint or revoke administrators.',
          );
        }

        if (!actorRow.is_active) {
          throw new AppError(
            403,
            'ACCOUNT_DISABLED',
            'Authenticated user account has been disabled.',
          );
        }

        const targetRow = lockedRows.find((row) => row.id === input.targetUserId);
        if (!targetRow) {
          throw new AppError(404, 'USER_NOT_FOUND', 'Target user was not found.');
        }

        if (targetRow.role === 'super_admin') {
          throw new AppError(
            403,
            'FORBIDDEN',
            'The Super Administrator role cannot be modified through this endpoint.',
          );
        }

        if (input.newRole === 'admin' && !targetRow.is_active) {
          throw new AppError(
            400,
            'VALIDATION_ERROR',
            'Disabled user accounts cannot be promoted to Administrator.',
          );
        }

        const previousRole = targetRow.role as GlobalRole;
        if (previousRole === input.newRole) {
          return {
            previousRole,
            user: mapRawUserPublic(targetRow),
            changed: false,
          };
        }

        const updated = await trx.user.update({
          where: { id: targetRow.id },
          data: {
            role: input.newRole,
            updatedAt: new Date(),
          },
          select: USER_PUBLIC_SELECT,
        });

        return {
          previousRole,
          user: mapUserPublic(updated),
          changed: true,
        };
      });
    },
  };
}
