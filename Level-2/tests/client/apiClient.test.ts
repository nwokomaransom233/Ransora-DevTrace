import type {
  DeleteConfirmationPayload,
  HealthStatusPayload,
  Project,
  Task,
  TaskSummary,
} from '@ransora/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  apiClient,
  ApiError,
  buildQueryString,
  encodePathSegment,
  isAbortError,
  isApiError,
  isApiErrorCode,
  requestEnvelope,
  resolveApiBaseUrl,
} from '../../client/src/api/apiClient';
import { checkHealth } from '../../client/src/api/healthApi';
import {
  createProject,
  deleteProject,
  getProjectById,
  listProjects,
  replaceProject,
  updateProject,
} from '../../client/src/api/projectsApi';
import {
  createTask,
  deleteTask,
  getTaskById,
  getTaskSummary,
  listTasks,
  replaceTask,
  updateTask,
} from '../../client/src/api/tasksApi';

function mockJsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function mockTextResponse(text: string, status = 200): Response {
  return new Response(text, {
    status,
    headers: { 'Content-Type': 'text/plain' },
  });
}

const SAMPLE_PROJECT: Project = {
  id: 1,
  name: 'Ransora DevTrace',
  description: 'Core project',
  status: 'active',
  taskCount: 2,
  completedTaskCount: 1,
  createdAt: '2026-12-15T10:00:00.000Z',
  updatedAt: '2026-12-15T10:00:00.000Z',
};

const SAMPLE_TASK: Task = {
  id: 7,
  projectId: 1,
  projectName: 'Ransora DevTrace',
  title: 'Connect typed API client',
  description: 'Use standard envelopes',
  status: 'in-progress',
  priority: 'high',
  assignee: 'Nwokoma Ransom Chidubem',
  dueDate: '2026-12-20',
  createdAt: '2026-12-15T10:00:00.000Z',
  updatedAt: '2026-12-15T10:00:00.000Z',
};

const SAMPLE_SUMMARY: TaskSummary = {
  total: 6,
  todo: 1,
  inProgress: 2,
  inReview: 1,
  done: 2,
};

const SAMPLE_HEALTH: HealthStatusPayload = {
  status: 'ok',
  service: 'Ransora DevTrace API',
  environment: 'development',
  database: 'connected',
  uptimeSeconds: 120,
  timestamp: '2026-12-19T12:00:00.000Z',
};

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('apiClient core helpers & HTTP handling', () => {
  it('defaults base URL to /api and normalises trailing slashes', () => {
    expect(resolveApiBaseUrl(undefined)).toBe('/api');
    expect(resolveApiBaseUrl('')).toBe('/api');
    expect(resolveApiBaseUrl('   ')).toBe('/api');
    expect(resolveApiBaseUrl('/')).toBe('/api');
    expect(resolveApiBaseUrl('/api/')).toBe('/api');
    expect(resolveApiBaseUrl('/api///')).toBe('/api');
    expect(resolveApiBaseUrl('https://api.example.com/api///')).toBe(
      'https://api.example.com/api',
    );
  });

  it('encodes path segments and serialises query strings cleanly', () => {
    expect(encodePathSegment(42)).toBe('42');
    expect(encodePathSegment('a/b c')).toBe('a%2Fb%20c');

    expect(
      buildQueryString({
        status: 'done',
        priority: undefined,
        projectId: 3,
        search: '  PostgreSQL 17  ',
        blank: '   ',
        empty: null,
      }),
    ).toBe('?status=done&projectId=3&search=PostgreSQL+17');
    expect(buildQueryString({ status: undefined, search: '   ' })).toBe('');
  });

  it('unwraps successful envelopes, preserves meta/message in requestEnvelope, and sets headers correctly', async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        mockJsonResponse({
          success: true,
          data: [SAMPLE_TASK],
          meta: { count: 1 },
        }),
      )
      .mockResolvedValueOnce(
        mockJsonResponse(
          {
            success: true,
            data: { id: 7, deleted: true },
            message: 'Task deleted successfully.',
          },
          200,
        ),
      );
    vi.stubGlobal('fetch', fetchMock);

    const unwrapped = await apiClient.get<Task[]>('/tasks');
    expect(unwrapped).toEqual([SAMPLE_TASK]);

    const [firstUrl, firstInit] = fetchMock.mock.calls[0]!;
    expect(firstUrl).toBe('/api/tasks');
    expect(firstInit?.method).toBe('GET');
    expect(firstInit?.body).toBeUndefined();
    const firstHeaders = new Headers(firstInit?.headers);
    expect(firstHeaders.get('Accept')).toBe('application/json');
    expect(firstHeaders.get('Content-Type')).toBeNull();

    const envelope = await requestEnvelope<DeleteConfirmationPayload>('/tasks/7', {
      method: 'DELETE',
    });
    expect(envelope).toEqual({
      success: true,
      data: { id: 7, deleted: true },
      message: 'Task deleted successfully.',
    });
  });

  it('throws typed ApiError preserving 400 VALIDATION_ERROR details', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValueOnce(
      mockJsonResponse(
        {
          success: false,
          error: {
            code: 'VALIDATION_ERROR',
            message: 'Task validation failed.',
            details: [
              'title must be between 3 and 120 characters.',
              'dueDate must be a valid calendar date in YYYY-MM-DD format.',
            ],
          },
        },
        400,
      ),
    );
    vi.stubGlobal('fetch', fetchMock);

    await expect(apiClient.post('/tasks', { title: 'ab' })).rejects.toMatchObject({
      name: 'ApiError',
      status: 400,
      code: 'VALIDATION_ERROR',
      message: 'Task validation failed.',
      details: [
        'title must be between 3 and 120 characters.',
        'dueDate must be a valid calendar date in YYYY-MM-DD format.',
      ],
    });
  });

  it('throws typed ApiError for 404, 409 conflicts, and 503 DATABASE_UNAVAILABLE', async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        mockJsonResponse(
          {
            success: false,
            error: {
              code: 'TASK_NOT_FOUND',
              message: 'Task with id 999 was not found.',
            },
          },
          404,
        ),
      )
      .mockResolvedValueOnce(
        mockJsonResponse(
          {
            success: false,
            error: {
              code: 'PROJECT_HAS_TASKS',
              message: 'Cannot delete project because tasks are still assigned to it.',
            },
          },
          409,
        ),
      )
      .mockResolvedValueOnce(
        mockJsonResponse(
          {
            success: false,
            error: {
              code: 'DATABASE_UNAVAILABLE',
              message: 'PostgreSQL database connectivity check failed.',
            },
          },
          503,
        ),
      );
    vi.stubGlobal('fetch', fetchMock);

    await expect(apiClient.get('/tasks/999')).rejects.toMatchObject({
      status: 404,
      code: 'TASK_NOT_FOUND',
    });

    try {
      await apiClient.delete('/projects/1');
      expect.unreachable('Expected ApiError to be thrown');
    } catch (error) {
      expect(isApiError(error)).toBe(true);
      expect(isApiErrorCode(error, 'PROJECT_HAS_TASKS')).toBe(true);
      expect((error as ApiError).status).toBe(409);
    }

    await expect(apiClient.get('/health')).rejects.toMatchObject({
      status: 503,
      code: 'DATABASE_UNAVAILABLE',
    });
  });

  it('handles invalid JSON, empty responses, and unexpected envelopes safely', async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(mockTextResponse('<html>502 Bad Gateway</html>', 502))
      .mockResolvedValueOnce(mockTextResponse('{not-json', 200))
      .mockResolvedValueOnce(mockTextResponse('', 200))
      .mockResolvedValueOnce(mockJsonResponse({ ok: true }, 200))
      .mockResolvedValueOnce(
        mockJsonResponse(
          {
            success: false,
            error: { code: 'VALIDATION_ERROR', message: 'Unexpected 200 failure' },
          },
          200,
        ),
      );
    vi.stubGlobal('fetch', fetchMock);

    await expect(apiClient.get('/tasks')).rejects.toMatchObject({
      status: 502,
      code: 'INVALID_JSON',
    });
    await expect(apiClient.get('/tasks')).rejects.toMatchObject({
      status: 200,
      code: 'INVALID_JSON',
    });
    await expect(apiClient.get('/tasks')).rejects.toMatchObject({
      status: 200,
      code: 'INVALID_JSON',
    });
    await expect(apiClient.get('/tasks')).rejects.toMatchObject({
      status: 200,
      code: 'INVALID_JSON',
    });
    await expect(apiClient.get('/tasks')).rejects.toMatchObject({
      status: 200,
      code: 'VALIDATION_ERROR',
      message: 'Unexpected 200 failure',
    });
  });

  it('classifies fetch rejections as NETWORK_ERROR without leaking sensitive details', async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockRejectedValueOnce(new TypeError('Failed to fetch postgresql://secret@db'));
    vi.stubGlobal('fetch', fetchMock);

    try {
      await apiClient.get('/tasks');
      expect.unreachable('Expected ApiError to be thrown');
    } catch (error) {
      expect(isApiError(error)).toBe(true);
      const apiErr = error as ApiError;
      expect(apiErr.status).toBe(0);
      expect(apiErr.code).toBe('NETWORK_ERROR');
      expect(apiErr.message).not.toContain('secret');
      expect(apiErr.message).not.toContain('postgresql://');
    }
  });

  it('rethrows AbortError verbatim without misclassifying cancellation as NETWORK_ERROR', async () => {
    const controller = new AbortController();
    const abortErr = new DOMException('The operation was aborted.', 'AbortError');
    controller.abort(abortErr);

    const fetchMock = vi.fn<typeof fetch>().mockRejectedValueOnce(abortErr);
    vi.stubGlobal('fetch', fetchMock);

    try {
      await apiClient.get('/tasks', { signal: controller.signal });
      expect.unreachable('Expected AbortError to be thrown');
    } catch (error) {
      expect(isApiError(error)).toBe(false);
      expect(isAbortError(error, controller.signal)).toBe(true);
      expect(error).toBe(abortErr);
    }

    const bodyAbortController = new AbortController();
    const bodyAbortErr = new DOMException('Aborted reading body', 'AbortError');
    bodyAbortController.abort(bodyAbortErr);
    const bodyAbortResponse = {
      ok: true,
      status: 200,
      text: vi.fn().mockRejectedValueOnce(bodyAbortErr),
    } as unknown as Response;

    const fetchMock2 = vi.fn<typeof fetch>().mockResolvedValueOnce(bodyAbortResponse);
    vi.stubGlobal('fetch', fetchMock2);

    try {
      await apiClient.get('/tasks', { signal: bodyAbortController.signal });
      expect.unreachable('Expected AbortError to be thrown');
    } catch (error) {
      expect(isApiError(error)).toBe(false);
      expect(isAbortError(error, bodyAbortController.signal)).toBe(true);
    }
  });
});

describe('healthApi', () => {
  it('calls GET /api/health and returns HealthStatusPayload', async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(mockJsonResponse({ success: true, data: SAMPLE_HEALTH }));
    vi.stubGlobal('fetch', fetchMock);

    const result = await checkHealth();
    expect(result).toEqual(SAMPLE_HEALTH);
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/health',
      expect.objectContaining({ method: 'GET' }),
    );
  });

  it('propagates 503 DATABASE_UNAVAILABLE from GET /api/health', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValueOnce(
      mockJsonResponse(
        {
          success: false,
          error: {
            code: 'DATABASE_UNAVAILABLE',
            message: 'PostgreSQL database connectivity check failed.',
          },
        },
        503,
      ),
    );
    vi.stubGlobal('fetch', fetchMock);

    await expect(checkHealth()).rejects.toMatchObject({
      status: 503,
      code: 'DATABASE_UNAVAILABLE',
    });
  });
});

describe('tasksApi', () => {
  it('supports listTasks with query serialisation, getTaskById, getTaskSummary, and AbortSignal', async () => {
    const controller = new AbortController();
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        mockJsonResponse({ success: true, data: [SAMPLE_TASK], meta: { count: 1 } }),
      )
      .mockResolvedValueOnce(mockJsonResponse({ success: true, data: SAMPLE_TASK }))
      .mockResolvedValueOnce(mockJsonResponse({ success: true, data: SAMPLE_SUMMARY }))
      .mockResolvedValueOnce(mockJsonResponse({ success: true, data: SAMPLE_SUMMARY }));
    vi.stubGlobal('fetch', fetchMock);

    const tasks = await listTasks(
      {
        status: 'in-progress',
        priority: 'high',
        projectId: 1,
        search: '  API client  ',
      },
      { signal: controller.signal },
    );
    expect(tasks).toEqual([SAMPLE_TASK]);
    expect(fetchMock.mock.calls[0]?.[0]).toBe(
      '/api/tasks?status=in-progress&priority=high&projectId=1&search=API+client',
    );
    expect(fetchMock.mock.calls[0]?.[1]?.signal).toBe(controller.signal);

    const task = await getTaskById(7, { signal: controller.signal });
    expect(task).toEqual(SAMPLE_TASK);
    expect(fetchMock.mock.calls[1]?.[0]).toBe('/api/tasks/7');
    expect(fetchMock.mock.calls[1]?.[1]?.signal).toBe(controller.signal);

    const globalSummary = await getTaskSummary();
    expect(globalSummary).toEqual(SAMPLE_SUMMARY);
    expect(fetchMock.mock.calls[2]?.[0]).toBe('/api/tasks/summary');

    const scopedSummary = await getTaskSummary(
      { projectId: 1 },
      { signal: controller.signal },
    );
    expect(scopedSummary).toEqual(SAMPLE_SUMMARY);
    expect(fetchMock.mock.calls[3]?.[0]).toBe('/api/tasks/summary?projectId=1');
  });

  it('serialises request bodies and uses correct HTTP methods for POST, PUT, PATCH, and DELETE', async () => {
    const deleteConfirmation: DeleteConfirmationPayload = { id: 7, deleted: true };
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        mockJsonResponse({ success: true, data: SAMPLE_TASK }, 201),
      )
      .mockResolvedValueOnce(mockJsonResponse({ success: true, data: SAMPLE_TASK }))
      .mockResolvedValueOnce(
        mockJsonResponse({
          success: true,
          data: { ...SAMPLE_TASK, status: 'done' },
        }),
      )
      .mockResolvedValueOnce(
        mockJsonResponse({
          success: true,
          data: deleteConfirmation,
          message: 'Task deleted successfully.',
        }),
      );
    vi.stubGlobal('fetch', fetchMock);

    const createPayload = {
      projectId: 1,
      title: 'Connect typed API client',
      priority: 'high' as const,
      dueDate: '2026-12-20',
    };
    const created = await createTask(createPayload);
    expect(created).toEqual(SAMPLE_TASK);
    expect(fetchMock.mock.calls[0]?.[0]).toBe('/api/tasks');
    expect(fetchMock.mock.calls[0]?.[1]?.method).toBe('POST');
    expect(fetchMock.mock.calls[0]?.[1]?.body).toBe(JSON.stringify(createPayload));
    expect(new Headers(fetchMock.mock.calls[0]?.[1]?.headers).get('Content-Type')).toBe(
      'application/json',
    );

    const replacePayload = {
      projectId: 1,
      title: 'Replaced task',
      description: 'Updated description',
      status: 'in-review' as const,
      priority: 'medium' as const,
      assignee: 'Nwokoma Ransom Chidubem',
      dueDate: null,
    };
    await replaceTask(7, replacePayload);
    expect(fetchMock.mock.calls[1]?.[0]).toBe('/api/tasks/7');
    expect(fetchMock.mock.calls[1]?.[1]?.method).toBe('PUT');
    expect(fetchMock.mock.calls[1]?.[1]?.body).toBe(JSON.stringify(replacePayload));

    const patched = await updateTask(7, { status: 'done' });
    expect(patched.status).toBe('done');
    expect(fetchMock.mock.calls[2]?.[0]).toBe('/api/tasks/7');
    expect(fetchMock.mock.calls[2]?.[1]?.method).toBe('PATCH');
    expect(fetchMock.mock.calls[2]?.[1]?.body).toBe(JSON.stringify({ status: 'done' }));

    const deleted = await deleteTask(7);
    expect(deleted).toEqual(deleteConfirmation);
    expect(fetchMock.mock.calls[3]?.[0]).toBe('/api/tasks/7');
    expect(fetchMock.mock.calls[3]?.[1]?.method).toBe('DELETE');
  });
});

describe('projectsApi', () => {
  it('supports listProjects with optional status filter, getProjectById, and AbortSignal', async () => {
    const controller = new AbortController();
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        mockJsonResponse({ success: true, data: [SAMPLE_PROJECT], meta: { count: 1 } }),
      )
      .mockResolvedValueOnce(mockJsonResponse({ success: true, data: SAMPLE_PROJECT }));
    vi.stubGlobal('fetch', fetchMock);

    const projects = await listProjects(
      { status: 'active' },
      { signal: controller.signal },
    );
    expect(projects).toEqual([SAMPLE_PROJECT]);
    expect(fetchMock.mock.calls[0]?.[0]).toBe('/api/projects?status=active');
    expect(fetchMock.mock.calls[0]?.[1]?.signal).toBe(controller.signal);

    const project = await getProjectById(1, { signal: controller.signal });
    expect(project).toEqual(SAMPLE_PROJECT);
    expect(fetchMock.mock.calls[1]?.[0]).toBe('/api/projects/1');
  });

  it('executes POST/PUT/PATCH/DELETE and preserves 409 PROJECT_NAME_CONFLICT and PROJECT_HAS_TASKS', async () => {
    const deleteConfirmation: DeleteConfirmationPayload = { id: 1, deleted: true };
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        mockJsonResponse({ success: true, data: SAMPLE_PROJECT }, 201),
      )
      .mockResolvedValueOnce(
        mockJsonResponse(
          {
            success: false,
            error: {
              code: 'PROJECT_NAME_CONFLICT',
              message: 'A project named "Ransora DevTrace" already exists.',
            },
          },
          409,
        ),
      )
      .mockResolvedValueOnce(mockJsonResponse({ success: true, data: SAMPLE_PROJECT }))
      .mockResolvedValueOnce(
        mockJsonResponse({
          success: true,
          data: { ...SAMPLE_PROJECT, status: 'completed' },
        }),
      )
      .mockResolvedValueOnce(
        mockJsonResponse(
          {
            success: false,
            error: {
              code: 'PROJECT_HAS_TASKS',
              message: 'Cannot delete project because it still has 2 task(s).',
            },
          },
          409,
        ),
      )
      .mockResolvedValueOnce(
        mockJsonResponse({
          success: true,
          data: deleteConfirmation,
          message: 'Project deleted successfully.',
        }),
      );
    vi.stubGlobal('fetch', fetchMock);

    const created = await createProject({ name: 'Ransora DevTrace' });
    expect(created).toEqual(SAMPLE_PROJECT);
    expect(fetchMock.mock.calls[0]?.[1]?.method).toBe('POST');

    await expect(createProject({ name: 'ransora devtrace' })).rejects.toMatchObject({
      status: 409,
      code: 'PROJECT_NAME_CONFLICT',
    });

    await replaceProject(1, {
      name: 'Ransora DevTrace',
      description: 'Core project',
      status: 'active',
    });
    expect(fetchMock.mock.calls[2]?.[0]).toBe('/api/projects/1');
    expect(fetchMock.mock.calls[2]?.[1]?.method).toBe('PUT');

    const patched = await updateProject(1, { status: 'completed' });
    expect(patched.status).toBe('completed');
    expect(fetchMock.mock.calls[3]?.[0]).toBe('/api/projects/1');
    expect(fetchMock.mock.calls[3]?.[1]?.method).toBe('PATCH');

    await expect(deleteProject(1)).rejects.toMatchObject({
      status: 409,
      code: 'PROJECT_HAS_TASKS',
    });

    const deleted = await deleteProject(1);
    expect(deleted).toEqual(deleteConfirmation);
    expect(fetchMock.mock.calls[5]?.[0]).toBe('/api/projects/1');
    expect(fetchMock.mock.calls[5]?.[1]?.method).toBe('DELETE');
  });
});
