import type {
  ApiSuccessResponse,
  MarkAllNotificationsReadPayload,
  Notification,
  NotificationListMeta,
  NotificationQueryParams,
  NotificationUnreadSummary,
} from '@ransora/shared';
import type { Request, RequestHandler, Response } from 'express';

import { getAuthenticatedUser } from '../middleware/authenticate.ts';
import { getValidatedParam, getValidatedQuery } from '../middleware/validateRequest.ts';
import type { NotificationService } from '../services/notificationService.ts';

export interface NotificationControllerDependencies {
  readonly notificationService: NotificationService;
}

export interface NotificationController {
  readonly listNotifications: RequestHandler;
  readonly getUnreadCount: RequestHandler;
  readonly getNotificationById: RequestHandler;
  readonly markAsRead: RequestHandler;
  readonly markAllAsRead: RequestHandler;
}

/**
 * Thin HTTP controller for recipient-isolated `/api/notifications/*` endpoints.
 * List responses return standard `PaginationMeta` extended cleanly with `unreadCount`
 * (`NotificationListMeta`) inside the canonical `ApiSuccessResponse.meta` envelope.
 */
export function createNotificationController(
  deps: NotificationControllerDependencies,
): NotificationController {
  return {
    async listNotifications(
      _req: Request,
      res: Response<ApiSuccessResponse<Notification[], NotificationListMeta>>,
    ): Promise<void> {
      const actor = getAuthenticatedUser(res);
      const query = getValidatedQuery<NotificationQueryParams>(res);
      const result = await deps.notificationService.listNotifications(actor, query);

      res.status(200).json({
        success: true,
        data: result.items,
        meta: {
          ...result.meta,
          unreadCount: result.unreadCount,
        },
      });
    },

    async getUnreadCount(
      _req: Request,
      res: Response<ApiSuccessResponse<NotificationUnreadSummary>>,
    ): Promise<void> {
      const actor = getAuthenticatedUser(res);
      const summary = await deps.notificationService.getUnreadCount(actor);

      res.status(200).json({
        success: true,
        data: summary,
      });
    },

    async getNotificationById(
      _req: Request,
      res: Response<ApiSuccessResponse<Notification>>,
    ): Promise<void> {
      const actor = getAuthenticatedUser(res);
      const notificationId = getValidatedParam(res, 'id');
      const notification = await deps.notificationService.getNotificationById(
        actor,
        notificationId,
      );

      res.status(200).json({
        success: true,
        data: notification,
      });
    },

    async markAsRead(
      _req: Request,
      res: Response<ApiSuccessResponse<Notification>>,
    ): Promise<void> {
      const actor = getAuthenticatedUser(res);
      const notificationId = getValidatedParam(res, 'id');
      const updated = await deps.notificationService.markAsRead(actor, notificationId);

      res.status(200).json({
        success: true,
        data: updated,
      });
    },

    async markAllAsRead(
      _req: Request,
      res: Response<ApiSuccessResponse<MarkAllNotificationsReadPayload>>,
    ): Promise<void> {
      const actor = getAuthenticatedUser(res);
      const result = await deps.notificationService.markAllAsRead(actor);

      res.status(200).json({
        success: true,
        data: result,
      });
    },
  };
}
