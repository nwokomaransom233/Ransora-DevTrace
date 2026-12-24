import {
  SERVER_TO_CLIENT_EVENTS,
  type Notification,
  type UserPublic,
} from '@ransora/shared';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { AppProviders, AppRoutes } from '../../client/src/App';
import type { TypedRealtimeSocket } from '../../client/src/services/socketClient';

type EventHandler = (...args: unknown[]) => void;

class MockRealtimeSocket {
  connected = false;
  auth: Record<string, unknown> = {};
  private readonly listeners = new Map<string, Set<EventHandler>>();
  readonly ioListeners = new Map<string, Set<EventHandler>>();

  readonly connect = vi.fn(() => {
    this.connected = true;
    this.trigger('connect');
  });

  readonly disconnect = vi.fn(() => {
    this.connected = false;
  });

  readonly emit = vi.fn();

  readonly io = {
    on: vi.fn((event: string, handler: EventHandler) => {
      const bucket = this.ioListeners.get(event) ?? new Set<EventHandler>();
      bucket.add(handler);
      this.ioListeners.set(event, bucket);
    }),
    off: vi.fn((event: string, handler: EventHandler) => {
      this.ioListeners.get(event)?.delete(handler);
    }),
  };

  on(event: string, handler: EventHandler) {
    const bucket = this.listeners.get(event) ?? new Set<EventHandler>();
    bucket.add(handler);
    this.listeners.set(event, bucket);
    return this;
  }

  off(event: string, handler: EventHandler) {
    this.listeners.get(event)?.delete(handler);
    return this;
  }

  removeAllListeners() {
    this.listeners.clear();
    this.ioListeners.clear();
    return this;
  }

  trigger(event: string, ...args: unknown[]) {
    for (const handler of this.listeners.get(event) ?? []) {
      handler(...args);
    }
  }
}

const SUPER_ADMIN: UserPublic = {
  id: 1,
  name: 'Root Admin',
  email: 'super@example.com',
  role: 'super_admin',
  isActive: true,
  createdAt: '2026-12-23T00:00:00.000Z',
  updatedAt: '2026-12-23T00:00:00.000Z',
};

const ORDINARY_ADMIN: UserPublic = {
  ...SUPER_ADMIN,
  id: 2,
  name: 'Ops Admin',
  email: 'admin@example.com',
  role: 'admin',
};

const STANDARD_MEMBER: UserPublic = {
  ...SUPER_ADMIN,
  id: 3,
  name: 'Member User',
  email: 'member@example.com',
  role: 'member',
};

const BASELINE_NOTIFICATION: Notification = {
  id: 501,
  recipientId: 3,
  actorId: 1,
  actorName: 'Root Admin',
  projectId: 10,
  projectName: 'Core Platform',
  taskId: 101,
  type: 'task_assigned',
  message: 'Assigned task "Setup Socket.IO".',
  readAt: null,
  createdAt: '2026-12-23T10:00:00.000Z',
};

function toUrl(input: RequestInfo | URL): string {
  return typeof input === 'string'
    ? input
    : input instanceof URL
      ? input.toString()
      : input.url;
}

function parseJsonBody(body: BodyInit | null | undefined): Record<string, unknown> {
  return typeof body === 'string' ? (JSON.parse(body) as Record<string, unknown>) : {};
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

describe('Phase 5 real-time notifications and admin governance', () => {
  const originalFetch = globalThis.fetch;

  afterEach(() => {
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  it('syncs HTTP and Socket.IO notifications with deduplication, refresh recovery, and disconnect on disable/logout', async () => {
    const sockets: MockRealtimeSocket[] = [];
    const seenTokens: string[] = [];

    globalThis.fetch = vi.fn().mockImplementation((input: RequestInfo | URL) => {
      const url = toUrl(input);
      if (url.endsWith('/api/auth/refresh')) {
        return Promise.resolve(
          jsonResponse({
            success: true,
            data: {
              accessToken: 'refreshed-socket-jwt',
              tokenType: 'Bearer',
              expiresInSeconds: 900,
              user: STANDARD_MEMBER,
            },
          }),
        );
      }
      if (url.includes('/api/notifications')) {
        return Promise.resolve(
          jsonResponse({
            success: true,
            data: [BASELINE_NOTIFICATION],
            meta: {
              count: 1,
              total: 1,
              limit: 20,
              offset: 0,
              page: 1,
              totalPages: 1,
              hasMore: false,
              unreadCount: 1,
            },
          }),
        );
      }
      if (url.endsWith('/api/auth/logout')) {
        return Promise.resolve(
          jsonResponse({ success: true, data: { loggedOut: true } }),
        );
      }
      return Promise.resolve(jsonResponse({ success: true, data: null }));
    });

    render(
      <MemoryRouter initialEntries={['/notifications']}>
        <AppProviders
          authProps={{
            disableInitialRefresh: true,
            initialSession: {
              accessToken: 'initial-socket-jwt',
              user: STANDARD_MEMBER,
            },
          }}
          realtimeProps={{
            socketFactory: ({ token }) => {
              seenTokens.push(token);
              const socket = new MockRealtimeSocket();
              socket.auth = { token };
              sockets.push(socket);
              return socket as unknown as TypedRealtimeSocket;
            },
          }}
        >
          <AppRoutes />
        </AppProviders>
      </MemoryRouter>,
    );

    expect(
      await screen.findByText('Assigned task "Setup Socket.IO".'),
    ).toBeInTheDocument();
    expect(seenTokens).toEqual(['initial-socket-jwt']);
    expect(screen.getByText('Inbox (1)')).toBeInTheDocument();

    const activeSocket = sockets[0];
    expect(activeSocket).toBeDefined();

    act(() => {
      activeSocket?.trigger(SERVER_TO_CLIENT_EVENTS.READY, {
        user: STANDARD_MEMBER,
        room: 'user:3',
        connectedAt: '2026-12-23T10:00:05.000Z',
        expiresAt: '2026-12-23T10:15:05.000Z',
      });
    });

    expect(await screen.findByText('Socket.IO Connected')).toBeInTheDocument();

    // Push new notification twice with identical ID -> must render only once!
    const liveNotification: Notification = {
      ...BASELINE_NOTIFICATION,
      id: 502,
      message: 'Task status changed to Completed.',
      type: 'task_status_changed',
    };

    act(() => {
      activeSocket?.trigger(SERVER_TO_CLIENT_EVENTS.NOTIFICATION_CREATED, {
        notification: liveNotification,
      });
      activeSocket?.trigger(SERVER_TO_CLIENT_EVENTS.NOTIFICATION_CREATED, {
        notification: liveNotification,
      });
    });

    // Inbox has 2 articles (502 + 501) and live toast stack shows 1 deduplicated toast.
    expect(screen.getAllByRole('article')).toHaveLength(2);
    expect(screen.getByText('Inbox (2)')).toBeInTheDocument();

    // Mark notification 502 updated via Socket.IO
    act(() => {
      activeSocket?.trigger(SERVER_TO_CLIENT_EVENTS.NOTIFICATION_UPDATED, {
        notification: { ...liveNotification, readAt: '2026-12-23T10:05:00.000Z' },
      });
    });
    expect(screen.getByText('Inbox (1)')).toBeInTheDocument();

    // Mark all read event
    act(() => {
      activeSocket?.trigger(SERVER_TO_CLIENT_EVENTS.NOTIFICATIONS_READ_ALL, {
        recipientId: 3,
        updatedCount: 1,
      });
    });
    expect(screen.getByText('Inbox (0)')).toBeInTheDocument();

    // Token expired socket error triggers single refresh & updates handshake auth token
    act(() => {
      activeSocket?.trigger(SERVER_TO_CLIENT_EVENTS.ERROR, {
        code: 'TOKEN_EXPIRED',
        message: 'Access token expired.',
      });
    });

    await waitFor(() => {
      expect(activeSocket?.auth.token).toBe('refreshed-socket-jwt');
    });
    expect(sockets).toHaveLength(1);

    // Account disabled socket error clears session & disconnects cleanly
    act(() => {
      activeSocket?.trigger(SERVER_TO_CLIENT_EVENTS.ERROR, {
        code: 'ACCOUNT_DISABLED',
        message: 'Account disabled by administrator.',
      });
    });

    expect(
      await screen.findByRole('heading', { name: 'Sign in to Ransora DevTrace' }),
    ).toBeInTheDocument();
    expect(screen.getByText('Account disabled by administrator.')).toBeInTheDocument();
    expect(activeSocket?.disconnect).toHaveBeenCalled();
  });

  it('enforces distinct AdminPage capabilities for super_admin, ordinary admin, and member', async () => {
    let rolePatchTarget: { userId: number; role: string } | null = null;
    const requestedUrls: string[] = [];

    globalThis.fetch = vi
      .fn()
      .mockImplementation((input: RequestInfo | URL, init?: RequestInit) => {
        const url = toUrl(input);
        requestedUrls.push(url);
        if (url.includes('/api/notifications')) {
          return Promise.resolve(
            jsonResponse({
              success: true,
              data: [],
              meta: {
                count: 0,
                total: 0,
                limit: 20,
                offset: 0,
                page: 1,
                totalPages: 0,
                hasMore: false,
                unreadCount: 0,
              },
            }),
          );
        }
        if (url.includes('/api/admin/users/3/role') && init?.method === 'PATCH') {
          const parsed = parseJsonBody(init.body) as { role: string };
          rolePatchTarget = { userId: 3, role: parsed.role };
          return Promise.resolve(
            jsonResponse({
              success: true,
              data: { ...STANDARD_MEMBER, role: 'admin' },
            }),
          );
        }
        if (url.includes('/api/admin/users')) {
          return Promise.resolve(
            jsonResponse({
              success: true,
              data: [SUPER_ADMIN, ORDINARY_ADMIN, STANDARD_MEMBER],
              meta: {
                count: 3,
                total: 3,
                limit: 20,
                offset: 0,
                page: 1,
                totalPages: 1,
                hasMore: false,
              },
            }),
          );
        }
        return Promise.resolve(jsonResponse({ success: true, data: null }));
      });

    // 1. Super Admin view: full directory + role governance (never self-editable or super_admin option)
    const { unmount } = render(
      <MemoryRouter initialEntries={['/admin']}>
        <AppProviders
          authProps={{
            disableInitialRefresh: true,
            initialSession: { accessToken: 'sa-jwt', user: SUPER_ADMIN },
          }}
          realtimeProps={{
            socketFactory: () =>
              new MockRealtimeSocket() as unknown as TypedRealtimeSocket,
          }}
        >
          <AppRoutes />
        </AppProviders>
      </MemoryRouter>,
    );

    expect(await screen.findByText('Platform User Directory (3)')).toBeInTheDocument();

    const memberRoleSelect = screen.getByLabelText<HTMLSelectElement>(
      'Global role for Member User',
    );
    expect(Array.from(memberRoleSelect.options).map((option) => option.value)).toEqual([
      'admin',
      'member',
    ]);

    fireEvent.change(memberRoleSelect, { target: { value: 'admin' } });
    await waitFor(() => {
      expect(rolePatchTarget).toEqual({ userId: 3, role: 'admin' });
    });
    unmount();

    // 2. Ordinary Admin view: does NOT call /api/admin/users directory, shows scoped moderation notice
    requestedUrls.length = 0;
    const ordinaryView = render(
      <MemoryRouter initialEntries={['/admin']}>
        <AppProviders
          authProps={{
            disableInitialRefresh: true,
            initialSession: { accessToken: 'admin-jwt', user: ORDINARY_ADMIN },
          }}
          realtimeProps={{
            socketFactory: () =>
              new MockRealtimeSocket() as unknown as TypedRealtimeSocket,
          }}
        >
          <AppRoutes />
        </AppProviders>
      </MemoryRouter>,
    );

    expect(await screen.findByText('Standard Administrator Scope')).toBeInTheDocument();
    expect(requestedUrls.some((url) => url.includes('/api/admin/users'))).toBe(false);
    ordinaryView.unmount();

    // 3. Standard Member view: blocked by RoleRoute + sidebar Administration link omitted
    render(
      <MemoryRouter initialEntries={['/admin']}>
        <AppProviders
          authProps={{
            disableInitialRefresh: true,
            initialSession: { accessToken: 'member-jwt', user: STANDARD_MEMBER },
          }}
          realtimeProps={{
            socketFactory: () =>
              new MockRealtimeSocket() as unknown as TypedRealtimeSocket,
          }}
        >
          <AppRoutes />
        </AppProviders>
      </MemoryRouter>,
    );

    expect(await screen.findByText('Access Restricted')).toBeInTheDocument();
    expect(
      screen.queryByRole('link', { name: 'Administration' }),
    ).not.toBeInTheDocument();
  });
});
