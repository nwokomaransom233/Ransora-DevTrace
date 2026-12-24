const DEFAULT_API_BASE_URL = '/api';

/**
 * Resolves the configured API base URL, falling back to single-origin `/api`.
 */
export function getApiBaseUrl(): string {
  const configured = import.meta.env.VITE_API_BASE_URL?.trim();
  if (!configured) {
    return DEFAULT_API_BASE_URL;
  }

  return configured.endsWith('/') ? configured.slice(0, -1) : configured;
}

/**
 * Resolves an optional explicit Socket.IO server URL. Returning `undefined` instructs
 * Socket.IO to connect cleanly to the current origin (`/socket.io`).
 */
export function getSocketUrl(): string | undefined {
  const configured = import.meta.env.VITE_SOCKET_URL?.trim();
  if (!configured) {
    return undefined;
  }

  return configured.endsWith('/') ? configured.slice(0, -1) : configured;
}
