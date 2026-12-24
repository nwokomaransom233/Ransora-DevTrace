import {
  SOCKET_IO_PATH,
  type ClientToServerEvents,
  type ServerToClientEvents,
} from '@ransora/shared';
import { io, type Socket } from 'socket.io-client';

import { getSocketUrl } from '../lib/env';

export type TypedRealtimeSocket = Socket<ServerToClientEvents, ClientToServerEvents>;

export interface CreateRealtimeSocketOptions {
  readonly token: string;
  readonly url?: string;
}

export type RealtimeSocketFactory = (
  options: CreateRealtimeSocketOptions,
) => TypedRealtimeSocket;

/**
 * Creates a configured Socket.IO client sending the short-lived access JWT
 * strictly in the handshake `auth` payload (never via URL query strings).
 */
export function createRealtimeSocket({
  token,
  url,
}: CreateRealtimeSocketOptions): TypedRealtimeSocket {
  const targetUrl = url ?? getSocketUrl();

  const clientOptions = {
    path: SOCKET_IO_PATH,
    auth: { token },
    withCredentials: true,
    autoConnect: false,
    transports: ['websocket', 'polling'] as ('websocket' | 'polling')[],
    reconnection: true,
    reconnectionAttempts: 5,
    reconnectionDelay: 1000,
  };

  if (targetUrl) {
    return io(targetUrl, clientOptions);
  }

  return io(clientOptions);
}
