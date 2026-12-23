import { formatUserRoomName, type UserPublic } from '@ransora/shared';

/**
 * Derives the sole private Socket.IO room for an authenticated database user.
 * Client inputs must NEVER be trusted to specify or override room identifiers.
 */
export function deriveAuthenticatedUserRoom(user: Pick<UserPublic, 'id'>): string {
  return formatUserRoomName(user.id);
}

/**
 * Verifies a room identifier matches the caller's exact authenticated user room.
 */
export function isServerDerivedUserRoom(roomName: string, userId: number): boolean {
  return roomName === formatUserRoomName(userId);
}
