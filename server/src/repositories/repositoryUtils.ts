import type {
  NormalizedPagination,
  PaginationQueryParams,
  UserPublic,
  UserSummary,
} from '@ransora/shared';
import { resolvePagination } from '@ransora/shared';

import { getPrismaClient } from '../config/prisma.ts';
import type { Prisma, PrismaClient } from '../generated/prisma/client.ts';

export type PrismaExecutor = PrismaClient | Prisma.TransactionClient;

/**
 * Projection that physically excludes `passwordHash` from public user queries.
 */
export const USER_PUBLIC_SELECT = {
  id: true,
  name: true,
  email: true,
  role: true,
  isActive: true,
  createdAt: true,
  updatedAt: true,
} as const satisfies Prisma.UserSelect;

export const USER_SUMMARY_SELECT = {
  id: true,
  name: true,
  email: true,
} as const satisfies Prisma.UserSelect;

export type SelectedUserPublicRow = Prisma.UserGetPayload<{
  select: typeof USER_PUBLIC_SELECT;
}>;

export type SelectedUserSummaryRow = Prisma.UserGetPayload<{
  select: typeof USER_SUMMARY_SELECT;
}>;

export function mapUserPublic(record: SelectedUserPublicRow): UserPublic {
  return {
    id: record.id,
    name: record.name,
    email: record.email,
    role: record.role as UserPublic['role'],
    isActive: record.isActive,
    createdAt: record.createdAt.toISOString(),
    updatedAt: record.updatedAt.toISOString(),
  };
}

export function mapUserSummary(record: SelectedUserSummaryRow): UserSummary {
  return {
    id: record.id,
    name: record.name,
    email: record.email,
  };
}

export function resolveDb(
  resolvePrisma: () => PrismaClient = getPrismaClient,
  tx?: PrismaExecutor,
): PrismaExecutor {
  return tx ?? resolvePrisma();
}

/**
 * Runs work inside a single Prisma transaction when no outer `tx` was provided,
 * or participates directly in an existing `Prisma.TransactionClient`.
 */
export async function runInTransaction<T>(
  resolvePrisma: () => PrismaClient,
  work: (tx: Prisma.TransactionClient) => Promise<T>,
  existingTx?: PrismaExecutor,
): Promise<T> {
  if (existingTx && !('$transaction' in existingTx)) {
    return work(existingTx);
  }
  const client =
    existingTx && '$transaction' in existingTx ? existingTx : resolvePrisma();
  return client.$transaction((tx) => work(tx));
}

export function toPrismaDateOnly(isoDate: string | null): Date | null {
  if (isoDate === null) {
    return null;
  }
  return new Date(`${isoDate}T00:00:00.000Z`);
}

export function formatPrismaDateOnly(value: Date | null): string | null {
  if (value === null) {
    return null;
  }
  return value.toISOString().slice(0, 10);
}

export function normalizePagination(
  params: PaginationQueryParams = {},
): NormalizedPagination {
  return resolvePagination(params);
}
