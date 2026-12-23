import {
  buildPaginationMeta,
  type Notification,
  type NotificationQueryParams,
  type NotificationType,
  type PaginationMeta,
} from '@ransora/shared';

import { getPrismaClient } from '../config/prisma.ts';
import type { Prisma, PrismaClient } from '../generated/prisma/client.ts';
import {
  normalizePagination,
  type PrismaExecutor,
  resolveDb,
} from './repositoryUtils.ts';

export interface CreateNotificationInput {
  readonly recipientId: number;
  readonly actorId?: number | null;
  readonly projectId?: number | null;
  readonly taskId?: number | null;
  readonly type: NotificationType;
  readonly message: string;
}

interface PrismaNotificationJoinedRow {
  id: number;
  recipientId: number;
  actorId: number | null;
  projectId: number | null;
  taskId: number | null;
  type: string;
  message: string;
  readAt: Date | null;
  createdAt: Date;
  actor: { name: string } | null;
  project: { name: string } | null;
}

const NOTIFICATION_INCLUDE = {
  actor: { select: { name: true } },
  project: { select: { name: true } },
} as const;

function mapNotification(record: PrismaNotificationJoinedRow): Notification {
  return {
    id: record.id,
    recipientId: record.recipientId,
    actorId: record.actorId,
    actorName: record.actor ? record.actor.name : null,
    projectId: record.projectId,
    projectName: record.project ? record.project.name : null,
    taskId: record.taskId,
    type: record.type as NotificationType,
    message: record.message,
    readAt: record.readAt ? record.readAt.toISOString() : null,
    createdAt: record.createdAt.toISOString(),
  };
}

export interface NotificationRepository {
  createNotification(
    input: CreateNotificationInput,
    tx?: PrismaExecutor,
  ): Promise<Notification>;
  listForRecipient(
    recipientId: number,
    query?: NotificationQueryParams,
    tx?: PrismaExecutor,
  ): Promise<{ items: Notification[]; meta: PaginationMeta; unreadCount: number }>;
  countUnreadForRecipient(recipientId: number, tx?: PrismaExecutor): Promise<number>;
  findRecipientIdById(
    notificationId: number,
    tx?: PrismaExecutor,
  ): Promise<number | null>;
  findByIdForRecipient(
    notificationId: number,
    recipientId: number,
    tx?: PrismaExecutor,
  ): Promise<Notification | null>;
  markAsReadForRecipient(
    notificationId: number,
    recipientId: number,
    tx?: PrismaExecutor,
  ): Promise<Notification | null>;
  markAllAsReadForRecipient(recipientId: number, tx?: PrismaExecutor): Promise<number>;
}

/**
 * Prisma ORM repository for `notifications` enforcing strict server-side
 * `recipient_id` ownership on every query and mutation.
 */
export function createNotificationRepository(
  resolvePrisma: () => PrismaClient = getPrismaClient,
): NotificationRepository {
  return {
    async createNotification(
      input: CreateNotificationInput,
      tx?: PrismaExecutor,
    ): Promise<Notification> {
      const db = resolveDb(resolvePrisma, tx);
      const created = await db.notification.create({
        data: {
          recipientId: input.recipientId,
          actorId: input.actorId ?? null,
          projectId: input.projectId ?? null,
          taskId: input.taskId ?? null,
          type: input.type,
          message: input.message.trim(),
        },
        include: NOTIFICATION_INCLUDE,
      });

      return mapNotification(created);
    },

    async listForRecipient(
      recipientId: number,
      query: NotificationQueryParams = {},
      tx?: PrismaExecutor,
    ): Promise<{ items: Notification[]; meta: PaginationMeta; unreadCount: number }> {
      const db = resolveDb(resolvePrisma, tx);
      const { limit, offset } = normalizePagination(query);

      const where: Prisma.NotificationWhereInput = {
        recipientId,
        ...(query.unreadOnly === true ? { readAt: null } : {}),
      };

      const total = await db.notification.count({ where });
      const unreadCount = await db.notification.count({
        where: {
          recipientId,
          readAt: null,
        },
      });
      const records = await db.notification.findMany({
        where,
        include: NOTIFICATION_INCLUDE,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: limit,
        skip: offset,
      });

      return {
        items: records.map(mapNotification),
        meta: buildPaginationMeta(records.length, total, limit, offset),
        unreadCount,
      };
    },

    async countUnreadForRecipient(
      recipientId: number,
      tx?: PrismaExecutor,
    ): Promise<number> {
      const db = resolveDb(resolvePrisma, tx);
      return db.notification.count({
        where: {
          recipientId,
          readAt: null,
        },
      });
    },

    async findRecipientIdById(
      notificationId: number,
      tx?: PrismaExecutor,
    ): Promise<number | null> {
      const db = resolveDb(resolvePrisma, tx);
      const row = await db.notification.findUnique({
        where: { id: notificationId },
        select: { recipientId: true },
      });
      return row ? row.recipientId : null;
    },

    async findByIdForRecipient(
      notificationId: number,
      recipientId: number,
      tx?: PrismaExecutor,
    ): Promise<Notification | null> {
      const db = resolveDb(resolvePrisma, tx);
      const row = await db.notification.findFirst({
        where: {
          id: notificationId,
          recipientId,
        },
        include: NOTIFICATION_INCLUDE,
      });
      return row ? mapNotification(row) : null;
    },

    async markAsReadForRecipient(
      notificationId: number,
      recipientId: number,
      tx?: PrismaExecutor,
    ): Promise<Notification | null> {
      const db = resolveDb(resolvePrisma, tx);
      const existing = await db.notification.findFirst({
        where: {
          id: notificationId,
          recipientId,
        },
        include: NOTIFICATION_INCLUDE,
      });

      if (!existing) {
        return null;
      }

      if (existing.readAt !== null) {
        return mapNotification(existing);
      }

      const updated = await db.notification.update({
        where: { id: existing.id },
        data: { readAt: new Date() },
        include: NOTIFICATION_INCLUDE,
      });

      return mapNotification(updated);
    },

    async markAllAsReadForRecipient(
      recipientId: number,
      tx?: PrismaExecutor,
    ): Promise<number> {
      const db = resolveDb(resolvePrisma, tx);
      const result = await db.notification.updateMany({
        where: {
          recipientId,
          readAt: null,
        },
        data: { readAt: new Date() },
      });
      return result.count;
    },
  };
}
