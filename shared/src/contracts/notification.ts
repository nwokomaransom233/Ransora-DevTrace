import type { PaginationMeta, PaginationQueryParams } from './pagination.js';

/**
 * Persistent user-specific notification DTOs for offline & real-time delivery.
 */

export const NOTIFICATION_TYPES = [
  'task_assigned',
  'task_status_changed',
  'task_updated',
  'task_deleted',
  'project_member_added',
  'project_role_updated',
] as const;

export type NotificationType = (typeof NOTIFICATION_TYPES)[number];

export function isNotificationType(value: unknown): value is NotificationType {
  return (
    typeof value === 'string' && (NOTIFICATION_TYPES as readonly string[]).includes(value)
  );
}

export interface Notification {
  id: number;
  recipientId: number;
  actorId: number | null;
  actorName: string | null;
  projectId: number | null;
  projectName: string | null;
  taskId: number | null;
  type: NotificationType;
  message: string;
  readAt: string | null;
  createdAt: string;
}

export interface NotificationQueryParams extends PaginationQueryParams {
  unreadOnly?: boolean;
}

export interface NotificationListMeta extends PaginationMeta {
  unreadCount: number;
}

export interface NotificationUnreadSummary {
  unreadCount: number;
}

export interface MarkAllNotificationsReadPayload {
  updatedCount: number;
}
