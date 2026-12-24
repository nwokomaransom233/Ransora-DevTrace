import type {
  AddProjectMemberInput,
  CollectionMeta,
  CreateProjectInput,
  DeleteConfirmationPayload,
  PatchProjectInput,
  Project,
  ProjectFilterParams,
  ProjectMember,
  ProjectMembershipSummary,
  ProjectSearchQueryParams,
  RemoveProjectMemberConfirmationPayload,
  ReplaceProjectInput,
  TransferProjectOwnershipInput,
  UpdateProjectMemberRoleInput,
} from '@ransora/shared';

import { httpClient } from './httpClient';

export const projectsApi = {
  async listProjects(
    filters?: ProjectFilterParams,
    signal?: AbortSignal,
  ): Promise<{ items: Project[]; meta: CollectionMeta }> {
    const response = await httpClient.requestEnvelope<Project[], CollectionMeta>(
      '/projects',
      {
        query: filters
          ? {
              status: filters.status,
              search: filters.search,
            }
          : undefined,
        ...(signal ? { signal } : {}),
      },
    );

    return {
      items: response.data,
      meta: response.meta ?? { count: response.data.length },
    };
  },

  async searchProjects(
    params: ProjectSearchQueryParams,
    signal?: AbortSignal,
  ): Promise<{ items: Project[]; meta: CollectionMeta }> {
    const response = await httpClient.requestEnvelope<Project[], CollectionMeta>(
      '/projects/search',
      {
        query: {
          q: params.query,
          status: params.status,
        },
        ...(signal ? { signal } : {}),
      },
    );

    return {
      items: response.data,
      meta: response.meta ?? { count: response.data.length },
    };
  },

  getProject(projectId: number, signal?: AbortSignal): Promise<Project> {
    return httpClient.request<Project>(`/projects/${projectId}`, {
      ...(signal ? { signal } : {}),
    });
  },

  createProject(input: CreateProjectInput): Promise<Project> {
    return httpClient.request<Project>('/projects', {
      method: 'POST',
      body: input,
    });
  },

  replaceProject(projectId: number, input: ReplaceProjectInput): Promise<Project> {
    return httpClient.request<Project>(`/projects/${projectId}`, {
      method: 'PUT',
      body: input,
    });
  },

  patchProject(projectId: number, input: PatchProjectInput): Promise<Project> {
    return httpClient.request<Project>(`/projects/${projectId}`, {
      method: 'PATCH',
      body: input,
    });
  },

  deleteProject(projectId: number): Promise<DeleteConfirmationPayload> {
    return httpClient.request<DeleteConfirmationPayload>(`/projects/${projectId}`, {
      method: 'DELETE',
    });
  },

  transferOwnership(
    projectId: number,
    input: TransferProjectOwnershipInput,
  ): Promise<Project> {
    return httpClient.request<Project>(`/projects/${projectId}/transfer-ownership`, {
      method: 'POST',
      body: input,
    });
  },

  async listMembers(
    projectId: number,
    signal?: AbortSignal,
  ): Promise<{ items: ProjectMember[]; meta: CollectionMeta }> {
    const response = await httpClient.requestEnvelope<ProjectMember[], CollectionMeta>(
      `/projects/${projectId}/members`,
      {
        ...(signal ? { signal } : {}),
      },
    );

    return {
      items: response.data,
      meta: response.meta ?? { count: response.data.length },
    };
  },

  getMyMembership(
    projectId: number,
    signal?: AbortSignal,
  ): Promise<ProjectMembershipSummary> {
    return httpClient.request<ProjectMembershipSummary>(
      `/projects/${projectId}/members/me`,
      {
        ...(signal ? { signal } : {}),
      },
    );
  },

  addMember(projectId: number, input: AddProjectMemberInput): Promise<ProjectMember> {
    return httpClient.request<ProjectMember>(`/projects/${projectId}/members`, {
      method: 'POST',
      body: input,
    });
  },

  updateMemberRole(
    projectId: number,
    userId: number,
    input: UpdateProjectMemberRoleInput,
  ): Promise<ProjectMember> {
    return httpClient.request<ProjectMember>(`/projects/${projectId}/members/${userId}`, {
      method: 'PATCH',
      body: input,
    });
  },

  removeMember(
    projectId: number,
    userId: number,
  ): Promise<RemoveProjectMemberConfirmationPayload> {
    return httpClient.request<RemoveProjectMemberConfirmationPayload>(
      `/projects/${projectId}/members/${userId}`,
      {
        method: 'DELETE',
      },
    );
  },
};
