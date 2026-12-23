import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { AppProviders, AppRoutes } from '../../client/src/App';
import { ApiClientError } from '../../client/src/lib/errors';
import { httpClient } from '../../client/src/services/httpClient';
import type { TypedRealtimeSocket } from '../../client/src/services/socketClient';

const SAMPLE_MEMBER = {
  id: 2,
  name: 'Grace Hopper',
  email: 'grace@example.com',
  role: 'member' as const,
  isActive: true,
  createdAt: '2026-12-23T00:00:00.000Z',
  updatedAt: '2026-12-23T00:00:00.000Z',
};

function createStubSocket(): TypedRealtimeSocket {
  return {
    connected: false,
    auth: {},
    connect: vi.fn(),
    disconnect: vi.fn(),
    on: vi.fn(),
    off: vi.fn(),
    removeAllListeners: vi.fn(),
    emit: vi.fn(),
    io: {
      on: vi.fn(),
      off: vi.fn(),
    },
  } as unknown as TypedRealtimeSocket;
}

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

describe('Phase 5 API client and authentication flows', () => {
  const originalFetch = globalThis.fetch;

  afterEach(() => {
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  it('restores session via cookie refresh, redirects guests cleanly, and redirects back after login', async () => {
    const fetchMock = vi
      .fn()
      .mockImplementation((input: RequestInfo | URL, init?: RequestInit) => {
        const url = toUrl(input);
        if (url.endsWith('/api/auth/refresh')) {
          expect(init?.credentials).toBe('include');
          return Promise.resolve(
            jsonResponse(
              {
                success: false,
                error: { code: 'UNAUTHORIZED', message: 'Missing cookie' },
              },
              401,
            ),
          );
        }
        if (url.endsWith('/api/auth/login')) {
          expect(init?.credentials).toBe('include');
          return Promise.resolve(
            jsonResponse({
              success: true,
              data: {
                accessToken: 'jwt-after-login',
                tokenType: 'Bearer',
                expiresInSeconds: 900,
                user: SAMPLE_MEMBER,
              },
            }),
          );
        }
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
        if (url.includes('/api/projects')) {
          const headers = init?.headers as Record<string, string>;
          expect(headers.Authorization).toBe('Bearer jwt-after-login');
          return Promise.resolve(
            jsonResponse({ success: true, data: [], meta: { count: 0 } }),
          );
        }
        if (url.includes('/api/health')) {
          return Promise.resolve(
            jsonResponse({
              success: true,
              data: {
                status: 'ok',
                check: 'readiness',
                service: 'ransora-devtrace-l3',
                database: 'connected',
                uptimeSeconds: 10,
                timestamp: '2026-12-23T00:00:00.000Z',
              },
            }),
          );
        }
        return Promise.resolve(jsonResponse({ success: true, data: null }));
      });
    globalThis.fetch = fetchMock;

    render(
      <MemoryRouter initialEntries={['/projects']}>
        <AppProviders realtimeProps={{ socketFactory: () => createStubSocket() }}>
          <AppRoutes />
        </AppProviders>
      </MemoryRouter>,
    );

    expect(
      await screen.findByRole('heading', { name: 'Sign in to Ransora DevTrace' }),
    ).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('Email address'), {
      target: { value: 'grace@example.com' },
    });
    fireEvent.change(screen.getByLabelText('Password'), {
      target: { value: 'StrongPass123!' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));

    expect(await screen.findByRole('heading', { name: 'Projects' })).toBeInTheDocument();
  });

  it('registers members without submitting elevated roles and displays conflict errors', async () => {
    const requestBodies: Record<string, unknown>[] = [];
    let attempt = 0;

    globalThis.fetch = vi
      .fn()
      .mockImplementation((input: RequestInfo | URL, init?: RequestInit) => {
        const url = toUrl(input);
        if (url.endsWith('/api/auth/register')) {
          attempt += 1;
          const parsed = parseJsonBody(init?.body);
          requestBodies.push(parsed);
          if (attempt === 1) {
            return Promise.resolve(
              jsonResponse(
                {
                  success: false,
                  error: {
                    code: 'EMAIL_CONFLICT',
                    message: 'An account with that email already exists.',
                  },
                },
                409,
              ),
            );
          }
          return Promise.resolve(
            jsonResponse(
              {
                success: true,
                data: {
                  accessToken: 'jwt-registered',
                  tokenType: 'Bearer',
                  expiresInSeconds: 900,
                  user: SAMPLE_MEMBER,
                },
              },
              201,
            ),
          );
        }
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
        if (url.includes('/api/projects')) {
          return Promise.resolve(
            jsonResponse({ success: true, data: [], meta: { count: 0 } }),
          );
        }
        if (url.includes('/api/tasks/summary')) {
          return Promise.resolve(
            jsonResponse({
              success: true,
              data: { total: 0, todo: 0, inProgress: 0, inReview: 0, done: 0 },
            }),
          );
        }
        if (url.includes('/api/tasks')) {
          return Promise.resolve(
            jsonResponse({
              success: true,
              data: [],
              meta: {
                count: 0,
                total: 0,
                limit: 5,
                offset: 0,
                page: 1,
                totalPages: 0,
                hasMore: false,
              },
            }),
          );
        }
        return Promise.resolve(jsonResponse({ success: true, data: null }));
      });

    render(
      <MemoryRouter initialEntries={['/register']}>
        <AppProviders
          authProps={{ disableInitialRefresh: true }}
          realtimeProps={{ socketFactory: () => createStubSocket() }}
        >
          <AppRoutes />
        </AppProviders>
      </MemoryRouter>,
    );

    expect(
      await screen.findByRole('heading', { name: 'Create your account' }),
    ).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('Full name'), {
      target: { value: 'Grace Hopper' },
    });
    fireEvent.change(screen.getByLabelText('Email address'), {
      target: { value: 'grace@example.com' },
    });
    fireEvent.change(screen.getByLabelText('Password'), {
      target: { value: 'StrongPass123!' },
    });
    fireEvent.change(screen.getByLabelText('Confirm password'), {
      target: { value: 'StrongPass123!' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Create account' }));

    expect(
      await screen.findByText('An account with that email already exists.'),
    ).toBeInTheDocument();
    expect(requestBodies[0]).not.toHaveProperty('role');

    fireEvent.click(screen.getByRole('button', { name: 'Create account' }));
    expect(await screen.findByText('Welcome back, Grace Hopper')).toBeInTheDocument();
  });

  it('serializes concurrent 401 refresh attempts with a single refresh call and stops loops when refresh fails', async () => {
    let refreshCallCount = 0;

    globalThis.fetch = vi
      .fn()
      .mockImplementation((input: RequestInfo | URL, init?: RequestInit) => {
        const url = toUrl(input);
        if (url.endsWith('/api/auth/refresh')) {
          refreshCallCount += 1;
          return Promise.resolve(
            jsonResponse({
              success: true,
              data: {
                accessToken: 'rotated-jwt-token',
                tokenType: 'Bearer',
                expiresInSeconds: 900,
                user: SAMPLE_MEMBER,
              },
            }),
          );
        }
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
        if (url.endsWith('/api/projects/probe')) {
          const headers = init?.headers as Record<string, string>;
          if (headers.Authorization === 'Bearer expired-jwt-token') {
            return Promise.resolve(
              jsonResponse(
                {
                  success: false,
                  error: { code: 'TOKEN_EXPIRED', message: 'Access token expired.' },
                },
                401,
              ),
            );
          }
          expect(headers.Authorization).toBe('Bearer rotated-jwt-token');
          return Promise.resolve(jsonResponse({ success: true, data: { ok: true } }));
        }
        return Promise.resolve(jsonResponse({ success: true, data: null }));
      });

    render(
      <MemoryRouter initialEntries={['/profile']}>
        <AppProviders
          authProps={{
            disableInitialRefresh: true,
            initialSession: {
              accessToken: 'expired-jwt-token',
              user: SAMPLE_MEMBER,
            },
          }}
          realtimeProps={{ socketFactory: () => createStubSocket() }}
        >
          <AppRoutes />
        </AppProviders>
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByText('Account Overview')).toBeInTheDocument();
    });

    const results = await Promise.all([
      httpClient.request<{ ok: boolean }>('/projects/probe'),
      httpClient.request<{ ok: boolean }>('/projects/probe'),
      httpClient.request<{ ok: boolean }>('/projects/probe'),
    ]);

    expect(results).toEqual([{ ok: true }, { ok: true }, { ok: true }]);
    expect(refreshCallCount).toBe(1);

    // Now simulate persistent 401 refresh failure: must NOT loop and must reject cleanly.
    globalThis.fetch = vi.fn().mockImplementation((input: RequestInfo | URL) => {
      const url = toUrl(input);
      if (url.endsWith('/api/auth/refresh')) {
        refreshCallCount += 1;
        return Promise.resolve(
          jsonResponse(
            {
              success: false,
              error: { code: 'UNAUTHORIZED', message: 'Refresh revoked.' },
            },
            401,
          ),
        );
      }
      return Promise.resolve(
        jsonResponse(
          {
            success: false,
            error: { code: 'TOKEN_EXPIRED', message: 'Access token expired.' },
          },
          401,
        ),
      );
    });

    await expect(httpClient.request('/projects/probe')).rejects.toBeInstanceOf(
      ApiClientError,
    );
    expect(refreshCallCount).toBe(2);
  });

  it('terminates the session when password change revokes refresh tokens', async () => {
    globalThis.fetch = vi.fn().mockImplementation((input: RequestInfo | URL) => {
      const url = toUrl(input);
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
      if (url.endsWith('/api/auth/change-password')) {
        return Promise.resolve(
          jsonResponse({
            success: true,
            data: { passwordChanged: true, revokedSessionCount: 2 },
          }),
        );
      }
      return Promise.resolve(jsonResponse({ success: true, data: null }));
    });

    render(
      <MemoryRouter initialEntries={['/profile']}>
        <AppProviders
          authProps={{
            disableInitialRefresh: true,
            initialSession: {
              accessToken: 'jwt-valid',
              user: SAMPLE_MEMBER,
            },
          }}
          realtimeProps={{ socketFactory: () => createStubSocket() }}
        >
          <AppRoutes />
        </AppProviders>
      </MemoryRouter>,
    );

    expect(
      await screen.findByRole('heading', { name: 'Profile & Security' }),
    ).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('Current password'), {
      target: { value: 'OldPass123!' },
    });
    fireEvent.change(screen.getByLabelText('New password'), {
      target: { value: 'NewStrongPass456!' },
    });
    fireEvent.change(screen.getByLabelText('Confirm new password'), {
      target: { value: 'NewStrongPass456!' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Change Password' }));

    expect(
      await screen.findByRole('heading', { name: 'Sign in to Ransora DevTrace' }),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/Password updated and 2 refresh sessions revoked/i),
    ).toBeInTheDocument();
  });
});
