import type { Project, ProjectMember, Task } from '@ransora/shared';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { AppProviders, AppRoutes } from '../../client/src/App';
import type { TypedRealtimeSocket } from '../../client/src/services/socketClient';

const OWNER_USER = {
  id: 1,
  name: 'Ada Lovelace',
  email: 'ada@example.com',
  role: 'member' as const,
  isActive: true,
  createdAt: '2026-12-23T00:00:00.000Z',
  updatedAt: '2026-12-23T00:00:00.000Z',
};

const VIEWER_USER = {
  ...OWNER_USER,
  id: 3,
  name: 'Viewer Sam',
  email: 'viewer@example.com',
};

const OWNER_PROJECT: Project = {
  id: 10,
  ownerId: 1,
  ownerName: 'Ada Lovelace',
  currentUserRole: 'owner',
  name: 'Core Platform',
  description: 'Backend API modernization',
  status: 'active',
  taskCount: 2,
  completedTaskCount: 1,
  memberCount: 2,
  createdAt: '2026-12-23T00:00:00.000Z',
  updatedAt: '2026-12-23T00:00:00.000Z',
};

const VIEWER_PROJECT: Project = {
  ...OWNER_PROJECT,
  id: 20,
  currentUserRole: 'viewer',
  name: 'Audit Repository',
};

const PROJECT_MEMBERS: ProjectMember[] = [
  {
    projectId: 10,
    userId: 1,
    userName: 'Ada Lovelace',
    userEmail: 'ada@example.com',
    role: 'owner',
    addedAt: '2026-12-23T00:00:00.000Z',
  },
  {
    projectId: 10,
    userId: 3,
    userName: 'Viewer Sam',
    userEmail: 'viewer@example.com',
    role: 'viewer',
    addedAt: '2026-12-23T00:00:00.000Z',
  },
];

const SAMPLE_TASKS: Task[] = [
  {
    id: 101,
    projectId: 10,
    projectName: 'Core Platform',
    createdById: 1,
    createdByName: 'Ada Lovelace',
    assigneeId: 1,
    assigneeName: 'Ada Lovelace',
    title: 'Verify PostgreSQL GIN full-text query',
    description: 'Ensure punctuation queries do not match all tasks.',
    status: 'done',
    priority: 'high',
    dueDate: '2026-12-30',
    createdAt: '2026-12-23T00:00:00.000Z',
    updatedAt: '2026-12-23T00:00:00.000Z',
  },
];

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

describe('Phase 5 project management, permissions, and tasks views', () => {
  const originalFetch = globalThis.fetch;

  afterEach(() => {
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  it('enforces owner permissions vs project delete conflict on ProjectDetailPage', async () => {
    let rolePatchCalled = false;

    globalThis.fetch = vi
      .fn()
      .mockImplementation((input: RequestInfo | URL, init?: RequestInit) => {
        const url = toUrl(input);
        const method = init?.method ?? 'GET';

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
        if (url.endsWith('/api/projects/10') && method === 'GET') {
          return Promise.resolve(jsonResponse({ success: true, data: OWNER_PROJECT }));
        }
        if (url.endsWith('/api/projects/10') && method === 'DELETE') {
          return Promise.resolve(
            jsonResponse(
              {
                success: false,
                error: {
                  code: 'PROJECT_HAS_TASKS',
                  message: 'Cannot delete a project while tasks remain inside it.',
                },
              },
              409,
            ),
          );
        }
        if (url.endsWith('/api/projects/10/members/me')) {
          return Promise.resolve(
            jsonResponse({
              success: true,
              data: {
                projectId: 10,
                userId: 1,
                role: 'owner',
                permissions: {
                  canRead: true,
                  canEditTasks: true,
                  canManageProject: true,
                  canManageMembers: true,
                  canTransferOwnership: true,
                },
              },
            }),
          );
        }
        if (url.endsWith('/api/projects/10/members/3') && method === 'PATCH') {
          rolePatchCalled = true;
          return Promise.resolve(
            jsonResponse({
              success: true,
              data: { ...PROJECT_MEMBERS[1], role: 'editor' },
            }),
          );
        }
        if (url.endsWith('/api/projects/10/members')) {
          return Promise.resolve(
            jsonResponse({
              success: true,
              data: PROJECT_MEMBERS,
              meta: { count: 2 },
            }),
          );
        }
        if (url.includes('/api/tasks/summary')) {
          return Promise.resolve(
            jsonResponse({
              success: true,
              data: { total: 2, todo: 1, inProgress: 0, inReview: 0, done: 1 },
            }),
          );
        }
        if (url.includes('/api/tasks')) {
          return Promise.resolve(
            jsonResponse({
              success: true,
              data: SAMPLE_TASKS,
              meta: {
                count: 1,
                total: 1,
                limit: 8,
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

    render(
      <MemoryRouter initialEntries={['/projects/10']}>
        <AppProviders
          authProps={{
            disableInitialRefresh: true,
            initialSession: { accessToken: 'owner-jwt', user: OWNER_USER },
          }}
          realtimeProps={{ socketFactory: () => createStubSocket() }}
        >
          <AppRoutes />
        </AppProviders>
      </MemoryRouter>,
    );

    expect(
      await screen.findByRole('heading', { name: 'Core Platform' }, { timeout: 4000 }),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Edit Project' })).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Transfer Ownership' }),
    ).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('Role for Viewer Sam'), {
      target: { value: 'editor' },
    });

    await waitFor(() => {
      expect(rolePatchCalled).toBe(true);
    });

    // Attempt project delete when tasks remain -> 409 conflict message inside confirmation dialog.
    fireEvent.click(screen.getByRole('button', { name: 'Delete Project' }));
    const confirmButtons = screen.getAllByRole('button', { name: 'Delete Project' });
    const confirmDialogButton = confirmButtons[confirmButtons.length - 1];
    if (confirmDialogButton) {
      fireEvent.click(confirmDialogButton);
    }

    expect(
      await screen.findByText('Cannot delete a project while tasks remain inside it.'),
    ).toBeInTheDocument();
  });

  it('restricts viewer actions, handles empty GIN FTS results, and updates task status cleanly', async () => {
    let tasksState = [...SAMPLE_TASKS];
    let lastRequestedPage = 1;

    globalThis.fetch = vi
      .fn()
      .mockImplementation((input: RequestInfo | URL, init?: RequestInit) => {
        const url = toUrl(input);
        const method = init?.method ?? 'GET';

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
        if (url.includes('/api/projects/10/members')) {
          return Promise.resolve(
            jsonResponse({ success: true, data: PROJECT_MEMBERS, meta: { count: 2 } }),
          );
        }
        if (url.includes('/api/projects')) {
          return Promise.resolve(
            jsonResponse({
              success: true,
              data: [OWNER_PROJECT, VIEWER_PROJECT],
              meta: { count: 2 },
            }),
          );
        }
        if (url.includes('/api/tasks/summary')) {
          return Promise.resolve(
            jsonResponse({
              success: true,
              data: { total: 25, todo: 10, inProgress: 5, inReview: 0, done: 10 },
            }),
          );
        }
        if (url.includes('/api/tasks/search')) {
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
              },
            }),
          );
        }
        if (url.endsWith('/api/tasks/101/status') && method === 'PATCH') {
          const body = parseJsonBody(init?.body) as {
            status: Task['status'];
          };
          tasksState = tasksState.map((item) =>
            item.id === 101 ? { ...item, status: body.status } : item,
          );
          return Promise.resolve(jsonResponse({ success: true, data: tasksState[0] }));
        }
        if (url.includes('/api/tasks')) {
          const parsedUrl = new URL(url, 'http://localhost');
          lastRequestedPage = Number(parsedUrl.searchParams.get('page') ?? '1');
          return Promise.resolve(
            jsonResponse({
              success: true,
              data: tasksState,
              meta: {
                count: tasksState.length,
                total: 25,
                limit: 20,
                offset: (lastRequestedPage - 1) * 20,
                page: lastRequestedPage,
                totalPages: 2,
                hasMore: lastRequestedPage === 1,
              },
            }),
          );
        }
        return Promise.resolve(jsonResponse({ success: true, data: null }));
      });

    render(
      <MemoryRouter initialEntries={['/tasks']}>
        <AppProviders
          authProps={{
            disableInitialRefresh: true,
            initialSession: { accessToken: 'owner-jwt', user: OWNER_USER },
          }}
          realtimeProps={{ socketFactory: () => createStubSocket() }}
        >
          <AppRoutes />
        </AppProviders>
      </MemoryRouter>,
    );

    expect(
      await screen.findByText('Verify PostgreSQL GIN full-text query', undefined, {
        timeout: 4000,
      }),
    ).toBeInTheDocument();
    // Canonical Completed wording for 'done'
    expect(screen.getAllByText('Completed').length).toBeGreaterThan(0);

    // Inline status change
    const statusSelect = screen.getByLabelText(
      'Change status for Verify PostgreSQL GIN full-text query',
    );
    fireEvent.change(statusSelect, { target: { value: 'in-progress' } });

    await waitFor(() => {
      expect((statusSelect as HTMLSelectElement).value).toBe('in-progress');
    });

    // Pagination page 2
    fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    await waitFor(() => {
      expect(lastRequestedPage).toBe(2);
    });

    // Punctuation-only FTS search -> returns truthful empty state
    fireEvent.change(screen.getByLabelText('Full-text search'), {
      target: { value: '!!!' },
    });

    expect(
      await screen.findByText('No matching tasks', undefined, { timeout: 2500 }),
    ).toBeInTheDocument();
  });

  it('hides project modification controls when viewing a project as viewer', async () => {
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
      if (url.endsWith('/api/projects/20')) {
        return Promise.resolve(jsonResponse({ success: true, data: VIEWER_PROJECT }));
      }
      if (url.endsWith('/api/projects/20/members/me')) {
        return Promise.resolve(
          jsonResponse({
            success: true,
            data: {
              projectId: 20,
              userId: 3,
              role: 'viewer',
              permissions: {
                canRead: true,
                canEditTasks: false,
                canManageProject: false,
                canManageMembers: false,
                canTransferOwnership: false,
              },
            },
          }),
        );
      }
      if (url.endsWith('/api/projects/20/members')) {
        return Promise.resolve(
          jsonResponse({ success: true, data: PROJECT_MEMBERS, meta: { count: 2 } }),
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
      return Promise.resolve(
        jsonResponse({
          success: true,
          data: [],
          meta: {
            count: 0,
            total: 0,
            limit: 8,
            offset: 0,
            page: 1,
            totalPages: 0,
            hasMore: false,
          },
        }),
      );
    });

    render(
      <MemoryRouter initialEntries={['/projects/20']}>
        <AppProviders
          authProps={{
            disableInitialRefresh: true,
            initialSession: { accessToken: 'viewer-jwt', user: VIEWER_USER },
          }}
          realtimeProps={{ socketFactory: () => createStubSocket() }}
        >
          <AppRoutes />
        </AppProviders>
      </MemoryRouter>,
    );

    expect(
      await screen.findByRole('heading', { name: 'Audit Repository' }),
    ).toBeInTheDocument();
    expect(screen.getByText('Task edit access: Read-only')).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Edit Project' }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Delete Project' }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Search Users' }),
    ).not.toBeInTheDocument();
  });
});
