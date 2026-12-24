import type {
  CreateProjectInput,
  DeleteConfirmationPayload,
  PatchProjectInput,
  Project,
  ProjectFilterParams,
  ReplaceProjectInput,
} from '@ransora/shared';

import {
  type ApiCallOptions,
  apiClient,
  buildQueryString,
  encodePathSegment,
} from './apiClient';

/**
 * Lists projects (with taskCount and completedTaskCount) from GET /api/projects,
 * optionally filtered by project lifecycle status.
 */
export function listProjects(
  filters: ProjectFilterParams = {},
  options: ApiCallOptions = {},
): Promise<Project[]> {
  const query = buildQueryString({
    status: filters.status,
  });
  return apiClient.get<Project[]>(`/projects${query}`, options);
}

/**
 * Retrieves a single project by ID from GET /api/projects/:id.
 */
export function getProjectById(
  id: number,
  options: ApiCallOptions = {},
): Promise<Project> {
  return apiClient.get<Project>(`/projects/${encodePathSegment(id)}`, options);
}

/**
 * Creates a project via POST /api/projects.
 * Rejects with ApiError (409 PROJECT_NAME_CONFLICT) on case-insensitive duplicates.
 */
export function createProject(
  input: CreateProjectInput,
  options: ApiCallOptions = {},
): Promise<Project> {
  return apiClient.post<Project>('/projects', input, options);
}

/**
 * Replaces a project via PUT /api/projects/:id.
 * Rejects with ApiError (409 PROJECT_NAME_CONFLICT) on name collision.
 */
export function replaceProject(
  id: number,
  input: ReplaceProjectInput,
  options: ApiCallOptions = {},
): Promise<Project> {
  return apiClient.put<Project>(
    `/projects/${encodePathSegment(id)}`,
    input,
    options,
  );
}

/**
 * Applies a partial update to a project via PATCH /api/projects/:id.
 * Rejects with ApiError (409 PROJECT_NAME_CONFLICT) on name collision.
 */
export function updateProject(
  id: number,
  patch: PatchProjectInput,
  options: ApiCallOptions = {},
): Promise<Project> {
  return apiClient.patch<Project>(
    `/projects/${encodePathSegment(id)}`,
    patch,
    options,
  );
}

/**
 * Deletes an empty project via DELETE /api/projects/:id.
 * Rejects with ApiError (409 PROJECT_HAS_TASKS) when tasks still reference it.
 */
export function deleteProject(
  id: number,
  options: ApiCallOptions = {},
): Promise<DeleteConfirmationPayload> {
  return apiClient.delete<DeleteConfirmationPayload>(
    `/projects/${encodePathSegment(id)}`,
    options,
  );
}
