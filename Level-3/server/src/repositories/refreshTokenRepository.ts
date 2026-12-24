import { randomUUID } from 'node:crypto';

import type { GlobalRole, UserPublic } from '@ransora/shared';

import { getPrismaClient } from '../config/prisma.ts';
import type { PrismaClient } from '../generated/prisma/client.ts';
import { type PrismaExecutor, resolveDb, runInTransaction } from './repositoryUtils.ts';

/**
 * Sanitized refresh-token session metadata. Never returns `tokenHash` or raw tokens.
 */
export interface RefreshTokenMetadata {
  readonly id: number;
  readonly userId: number;
  readonly familyId: string;
  readonly expiresAt: string;
  readonly revokedAt: string | null;
  readonly replacedById: number | null;
  readonly userAgent: string;
  readonly createdAt: string;
}

export interface CreateRefreshTokenInput {
  readonly userId: number;
  readonly familyId?: string;
  readonly tokenHash: string;
  readonly expiresAt: Date;
  readonly userAgent?: string;
}

export interface RotateRefreshTokenInput {
  readonly presentedTokenHash: string;
  readonly replacementTokenHash: string;
  readonly expiresAt: Date;
  readonly userAgent?: string;
}

export type RotateRefreshTokenResult =
  | {
      readonly status: 'rotated';
      readonly token: RefreshTokenMetadata;
      readonly user: UserPublic;
      readonly previousTokenId: number;
    }
  | {
      readonly status: 'reused';
      readonly familyId: string;
      readonly userId: number;
      readonly revokedCount: number;
    }
  | {
      readonly status: 'account_disabled';
      readonly userId: number;
      readonly revokedCount: number;
    }
  | {
      readonly status: 'invalid' | 'expired';
    };

interface LockedRefreshTokenUserRow {
  id: number;
  name: string;
  email: string;
  role: string;
  is_active: boolean;
  created_at: Date;
  updated_at: Date;
}

function mapLockedUserRow(row: LockedRefreshTokenUserRow): UserPublic {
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

const REFRESH_TOKEN_SAFE_SELECT = {
  id: true,
  userId: true,
  familyId: true,
  expiresAt: true,
  revokedAt: true,
  replacedById: true,
  userAgent: true,
  createdAt: true,
} as const;

interface LockedRefreshTokenRow {
  id: number;
  user_id: number;
  family_id: string;
  expires_at: Date;
  revoked_at: Date | null;
  replaced_by_id: number | null;
  user_agent: string;
  created_at: Date;
}

function mapRefreshTokenRow(row: {
  id: number;
  userId: number;
  familyId: string;
  expiresAt: Date;
  revokedAt: Date | null;
  replacedById: number | null;
  userAgent: string;
  createdAt: Date;
}): RefreshTokenMetadata {
  return {
    id: row.id,
    userId: row.userId,
    familyId: row.familyId,
    expiresAt: row.expiresAt.toISOString(),
    revokedAt: row.revokedAt ? row.revokedAt.toISOString() : null,
    replacedById: row.replacedById,
    userAgent: row.userAgent,
    createdAt: row.createdAt.toISOString(),
  };
}

export interface RefreshTokenRepository {
  createRootToken(
    input: CreateRefreshTokenInput,
    tx?: PrismaExecutor,
  ): Promise<RefreshTokenMetadata>;
  findByTokenHash(
    tokenHash: string,
    tx?: PrismaExecutor,
  ): Promise<RefreshTokenMetadata | null>;
  rotateTokenAtomic(input: RotateRefreshTokenInput): Promise<RotateRefreshTokenResult>;
  revokeByTokenHash(tokenHash: string, tx?: PrismaExecutor): Promise<boolean>;
  revokeFamily(familyId: string, tx?: PrismaExecutor): Promise<number>;
  revokeAllForUser(userId: number, tx?: PrismaExecutor): Promise<number>;
  listFamilyTokens(
    familyId: string,
    tx?: PrismaExecutor,
  ): Promise<RefreshTokenMetadata[]>;
  cleanupQuiescentExpiredTokens(
    retentionDays?: number,
    batchSize?: number,
    tx?: PrismaExecutor,
  ): Promise<number>;
}

/**
 * Prisma ORM repository for `refresh_tokens` supporting family-scoped token
 * tracking, transactional `FOR UPDATE` rotation concurrency serialization,
 * whole-family revocation on replay, and safe batch retention cleanup.
 */
export function createRefreshTokenRepository(
  resolvePrisma: () => PrismaClient = getPrismaClient,
): RefreshTokenRepository {
  return {
    async createRootToken(
      input: CreateRefreshTokenInput,
      tx?: PrismaExecutor,
    ): Promise<RefreshTokenMetadata> {
      const db = resolveDb(resolvePrisma, tx);
      const created = await db.refreshToken.create({
        data: {
          userId: input.userId,
          familyId: input.familyId ?? randomUUID(),
          tokenHash: input.tokenHash,
          expiresAt: input.expiresAt,
          userAgent: (input.userAgent ?? '').slice(0, 255),
        },
        select: REFRESH_TOKEN_SAFE_SELECT,
      });

      return mapRefreshTokenRow(created);
    },

    async findByTokenHash(
      tokenHash: string,
      tx?: PrismaExecutor,
    ): Promise<RefreshTokenMetadata | null> {
      const db = resolveDb(resolvePrisma, tx);
      const row = await db.refreshToken.findUnique({
        where: { tokenHash },
        select: REFRESH_TOKEN_SAFE_SELECT,
      });

      return row ? mapRefreshTokenRow(row) : null;
    },

    async rotateTokenAtomic(
      input: RotateRefreshTokenInput,
    ): Promise<RotateRefreshTokenResult> {
      return runInTransaction(resolvePrisma, async (tx) => {
        // Unlocked immutable user_id lookup so lock acquisition strictly preserves global
        // lock order (Tier 1: users FOR UPDATE -> Tier 2: refresh_tokens FOR UPDATE),
        // preventing AB-BA deadlocks with changePassword / admin account updates.
        const ownerLookupRows = await tx.$queryRaw<Array<{ user_id: number }>>`
          SELECT user_id
          FROM refresh_tokens
          WHERE token_hash = ${input.presentedTokenHash}
          LIMIT 1;
        `;

        const ownerLookup = ownerLookupRows[0];
        if (!ownerLookup) {
          return { status: 'invalid' };
        }

        const userRows = await tx.$queryRaw<LockedRefreshTokenUserRow[]>`
          SELECT id, name, email, role, is_active, created_at, updated_at
          FROM users
          WHERE id = ${ownerLookup.user_id}
          LIMIT 1
          FOR UPDATE;
        `;

        const userRow = userRows[0];
        if (!userRow) {
          return { status: 'invalid' };
        }

        const lockedRows = await tx.$queryRaw<LockedRefreshTokenRow[]>`
          SELECT id, user_id, family_id::text AS family_id, expires_at, revoked_at, replaced_by_id, user_agent, created_at
          FROM refresh_tokens
          WHERE token_hash = ${input.presentedTokenHash}
          FOR UPDATE;
        `;

        const current = lockedRows[0];
        if (!current) {
          return { status: 'invalid' };
        }

        const now = new Date();

        if (!userRow.is_active) {
          const revoked = await tx.$executeRaw`
            UPDATE refresh_tokens
            SET revoked_at = ${now}
            WHERE user_id = ${userRow.id}
              AND revoked_at IS NULL;
          `;
          return {
            status: 'account_disabled',
            userId: userRow.id,
            revokedCount: Number(revoked),
          };
        }

        if (current.revoked_at !== null) {
          const revoked = await tx.$executeRaw`
            UPDATE refresh_tokens
            SET revoked_at = ${now}
            WHERE family_id = ${current.family_id}::uuid
              AND revoked_at IS NULL;
          `;
          return {
            status: 'reused',
            familyId: current.family_id,
            userId: current.user_id,
            revokedCount: Number(revoked),
          };
        }

        if (current.expires_at.getTime() <= now.getTime()) {
          return { status: 'expired' };
        }

        const nextToken = await tx.refreshToken.create({
          data: {
            userId: current.user_id,
            familyId: current.family_id,
            tokenHash: input.replacementTokenHash,
            expiresAt: input.expiresAt,
            userAgent: (input.userAgent ?? current.user_agent).slice(0, 255),
          },
          select: REFRESH_TOKEN_SAFE_SELECT,
        });

        await tx.refreshToken.update({
          where: { id: current.id },
          data: {
            revokedAt: now,
            replacedById: nextToken.id,
          },
          select: { id: true },
        });

        return {
          status: 'rotated',
          token: mapRefreshTokenRow(nextToken),
          user: mapLockedUserRow(userRow),
          previousTokenId: current.id,
        };
      });
    },

    async revokeByTokenHash(tokenHash: string, tx?: PrismaExecutor): Promise<boolean> {
      const db = resolveDb(resolvePrisma, tx);
      const updated = await db.refreshToken.updateMany({
        where: {
          tokenHash,
          revokedAt: null,
        },
        data: {
          revokedAt: new Date(),
        },
      });
      return updated.count > 0;
    },

    async revokeFamily(familyId: string, tx?: PrismaExecutor): Promise<number> {
      const db = resolveDb(resolvePrisma, tx);
      const updated = await db.refreshToken.updateMany({
        where: {
          familyId,
          revokedAt: null,
        },
        data: {
          revokedAt: new Date(),
        },
      });
      return updated.count;
    },

    async revokeAllForUser(userId: number, tx?: PrismaExecutor): Promise<number> {
      const db = resolveDb(resolvePrisma, tx);
      const updated = await db.refreshToken.updateMany({
        where: {
          userId,
          revokedAt: null,
        },
        data: {
          revokedAt: new Date(),
        },
      });
      return updated.count;
    },

    async listFamilyTokens(
      familyId: string,
      tx?: PrismaExecutor,
    ): Promise<RefreshTokenMetadata[]> {
      const db = resolveDb(resolvePrisma, tx);
      const rows = await db.refreshToken.findMany({
        where: { familyId },
        select: REFRESH_TOKEN_SAFE_SELECT,
        orderBy: [{ id: 'asc' }],
      });
      return rows.map(mapRefreshTokenRow);
    },

    async cleanupQuiescentExpiredTokens(
      retentionDays = 30,
      batchSize = 1000,
      tx?: PrismaExecutor,
    ): Promise<number> {
      const safeRetention = Math.max(1, Math.floor(retentionDays));
      const safeBatch = Math.max(1, Math.min(5000, Math.floor(batchSize)));
      const db = resolveDb(resolvePrisma, tx);

      const deleted = await db.$executeRaw`
        DELETE FROM refresh_tokens
        WHERE id IN (
          SELECT rt.id
          FROM refresh_tokens rt
          WHERE rt.expires_at < NOW() - (${safeRetention} * INTERVAL '1 day')
            AND (rt.revoked_at IS NULL OR rt.revoked_at < NOW() - (${safeRetention} * INTERVAL '1 day'))
            AND NOT EXISTS (
              SELECT 1
              FROM refresh_tokens active
              WHERE active.family_id = rt.family_id
                AND active.revoked_at IS NULL
                AND active.expires_at > NOW()
            )
          ORDER BY rt.id ASC
          LIMIT ${safeBatch}
        );
      `;

      return Number(deleted);
    },
  };
}
