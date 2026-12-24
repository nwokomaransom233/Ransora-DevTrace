import { render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { App, AppProviders, AppRoutes } from '../../client/src/App';
import type { TypedRealtimeSocket } from '../../client/src/services/socketClient';

function toUrl(input: RequestInfo | URL): string {
  return typeof input === 'string'
    ? input
    : input instanceof URL
      ? input.toString()
      : input.url;
}

function createNoopSocket(): TypedRealtimeSocket {
  const socket = {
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
  };
  return socket as unknown as TypedRealtimeSocket;
}

describe('Phase 5 client application routing and workspace shell', () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    window.history.replaceState(null, '', '/');
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  it('routes unauthenticated visitors to the sign-in screen when refresh returns 401', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          success: false,
          error: { code: 'UNAUTHORIZED', message: 'No refresh session cookie.' },
        }),
        { status: 401, headers: { 'content-type': 'application/json' } },
      ),
    );

    render(<App />);

    expect(
      await screen.findByRole('heading', { name: 'Sign in to Ransora DevTrace' }),
    ).toBeInTheDocument();
  });

  it('renders the authenticated workspace shell with canonical Completed terminology', async () => {
    globalThis.fetch = vi.fn().mockImplementation((input: RequestInfo | URL) => {
      const url = toUrl(input);
      if (url.includes('/api/notifications')) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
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
            { status: 200, headers: { 'content-type': 'application/json' } },
          ),
        );
      }
      if (url.includes('/api/health')) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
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
            { status: 200, headers: { 'content-type': 'application/json' } },
          ),
        );
      }
      if (url.includes('/api/projects')) {
        return Promise.resolve(
          new Response(JSON.stringify({ success: true, data: [], meta: { count: 0 } }), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          }),
        );
      }
      if (url.includes('/api/tasks/summary')) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              success: true,
              data: { total: 4, todo: 1, inProgress: 1, inReview: 0, done: 2 },
            }),
            { status: 200, headers: { 'content-type': 'application/json' } },
          ),
        );
      }
      return Promise.resolve(
        new Response(
          JSON.stringify({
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
          { status: 200, headers: { 'content-type': 'application/json' } },
        ),
      );
    });

    render(
      <MemoryRouter initialEntries={['/']}>
        <AppProviders
          authProps={{
            disableInitialRefresh: true,
            initialSession: {
              accessToken: 'test-jwt-token',
              user: {
                id: 1,
                name: 'Ada Lovelace',
                email: 'ada@example.com',
                role: 'member',
                isActive: true,
                createdAt: '2026-12-23T00:00:00.000Z',
                updatedAt: '2026-12-23T00:00:00.000Z',
              },
            },
          }}
          realtimeProps={{ socketFactory: () => createNoopSocket() }}
        >
          <AppRoutes />
        </AppProviders>
      </MemoryRouter>,
    );

    expect(screen.getByText('Ransora DevTrace')).toBeInTheDocument();
    await waitFor(() => {
      expect(screen.getByText('Completed')).toBeInTheDocument();
    });
    expect(screen.getByText('Welcome back, Ada Lovelace')).toBeInTheDocument();
  });
});
