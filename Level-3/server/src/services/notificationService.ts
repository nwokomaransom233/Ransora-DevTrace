import type {
  MarkAllNotificationsReadPayload,
  Notification,
  NotificationQueryParams,
  NotificationUnreadSummary,
  PaginationMeta,
  UserPublic,
} from '@ransora/shared';

import { AppError } from '../errors/AppError.ts';
import type { RealtimePublisher } from '../realtime/realtimeTypes.ts';
import type { NotificationRepository } from '../repositories/notificationRepository.ts';
import type { UserRepository } from '../repositories/userRepository.ts';
import { assertActiveActor } from './projectAuthorization.ts';

export interface NotificationServiceDependencies {
  readonly notificationRepository: NotificationRepository;
  readonly userRepository: UserRepository;
  readonly realtimePublisher?: RealtimePublisher;
}

export interface NotificationService {
  listNotifications(
    actor: UserPublic,
    query?: NotificationQueryParams,
  ): Promise<{ items: Notification[]; meta: PaginationMeta; unreadCount: number }>;
  getUnreadCount(actor: UserPublic): Promise<NotificationUnreadSummary>;
  getNotificationById(actor: UserPublic, notificationId: number): Promise<Notification>;
  markAsRead(actor: UserPublic, notificationId: number): Promise<Notification>;
  markAllAsRead(actor: UserPublic): Promise<MarkAllNotificationsReadPayload>;
}

/**
 * Recipient-scoped notification domain service.
 * Strictly isolates reads and read-state mutations to `recipientId = actor.id`;
 * global `admin` or `super_admin` privileges never allow accessing another user's inbox.
 */
export function createNotificationService(
  deps: NotificationServiceDependencies,
): NotificationService {
  async function assertNotificationRecipientOwnership(
    notificationId: number,
    actorId: number,
  ): Promise<void> {
    const recipientId =
      await deps.notificationRepository.findRecipientIdById(notificationId);
    if (recipientId === null) {
      throw new AppError(404, 'NOTIFICATION_NOT_FOUND', 'Notification was not found.');
    }

    if (recipientId !== actorId) {
      throw new AppError(
        403,
        'FORBIDDEN',
        'You do not have permission to access another user notification.',
      );
    }
  }

  return {
    async listNotifications(
      actor: UserPublic,
      query: NotificationQueryParams = {},
    ): Promise<{ items: Notification[]; meta: PaginationMeta; unreadCount: number }> {
      const liveActor = await assertActiveActor(deps.userRepository, actor);
      return deps.notificationRepository.listForRecipient(liveActor.id, query);
    },

    async getUnreadCount(actor: UserPublic): Promise<NotificationUnreadSummary> {
      const liveActor = await assertActiveActor(deps.userRepository, actor);
      const unreadCount = await deps.notificationRepository.countUnreadForRecipient(
        liveActor.id,
      );
      return { unreadCount };
    },

    async getNotificationById(
      actor: UserPublic,
      notificationId: number,
    ): Promise<Notification> {
      const liveActor = await assertActiveActor(deps.userRepository, actor);
      await assertNotificationRecipientOwnership(notificationId, liveActor.id);

      const notification = await deps.notificationRepository.findByIdForRecipient(
        notificationId,
        liveActor.id,
      );
      if (!notification) {
        throw new AppError(404, 'NOTIFICATION_NOT_FOUND', 'Notification was not found.');
      }
      return notification;
    },

    async markAsRead(actor: UserPublic, notificationId: number): Promise<Notification> {
      const liveActor = await assertActiveActor(deps.userRepository, actor);
      await assertNotificationRecipientOwnership(notificationId, liveActor.id);

      const updated = await deps.notificationRepository.markAsReadForRecipient(
        notificationId,
        liveActor.id,
      );
      if (!updated) {
        throw new AppError(404, 'NOTIFICATION_NOT_FOUND', 'Notification was not found.');
      }

      deps.realtimePublisher?.publishNotificationUpdated(updated);
      return updated;
    },

    async markAllAsRead(actor: UserPublic): Promise<MarkAllNotificationsReadPayload> {
      const liveActor = await assertActiveActor(deps.userRepository, actor);
      const updatedCount = await deps.notificationRepository.markAllAsReadForRecipient(
        liveActor.id,
      );

      if (updatedCount > 0) {
        deps.realtimePublisher?.publishNotificationsReadAll(liveActor.id, updatedCount);
      }

      return { updatedCount };
    },
  };
}
