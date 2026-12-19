import { useCallback, useEffect, useRef, useState } from 'react';
import type {
  CreateProjectInput,
  DeleteConfirmationPayload,
  PatchProjectInput,
  Project,
  ProjectFilterParams,
  ProjectStatus,
  ReplaceProjectInput,
} from '@ransora/shared';

import { isAbortError } from '../api/apiClient';
import {
  createProject as createProjectApi,
  deleteProject as deleteProjectApi,
  listProjects as listProjectsApi,
  replaceProject as replaceProjectApi,
  updateProject as updateProjectApi,
} from '../api/projectsApi';
import { type HookErrorState, normalizeHookError } from './hookErrors';

export interface UseProjectsOptions {
  readonly status?: ProjectStatus;
  readonly autoLoad?: boolean;
}

export interface UseProjectsResult {
  readonly projects: readonly Project[];
  readonly isLoading: boolean;
  readonly isMutating: boolean;
  readonly deletingProjectId: number | null;
  readonly error: HookErrorState | null;
  readonly mutationError: HookErrorState | null;
  readonly clearMutationError: () => void;
  readonly refresh: (overrideFilters?: ProjectFilterParams) => Promise<Project[] | null>;
  readonly createProject: (input: CreateProjectInput) => Promise<Project>;
  readonly replaceProject: (id: number, input: ReplaceProjectInput) => Promise<Project>;
  readonly updateProject: (id: number, patch: PatchProjectInput) => Promise<Project>;
  readonly deleteProject: (id: number) => Promise<DeleteConfirmationPayload>;
}

function sortProjects(list: readonly Project[]): Project[] {
  return [...list].sort((a, b) => {
    const nameDiff = a.name.toLowerCase().localeCompare(b.name.toLowerCase());
    return nameDiff !== 0 ? nameDiff : a.id - b.id;
  });
}

function upsertProjectInList(
  current: readonly Project[],
  saved: Project,
  statusFilter: ProjectStatus | undefined,
): Project[] {
  const withoutExisting = current.filter((item) => item.id !== saved.id);
  if (statusFilter !== undefined && saved.status !== statusFilter) {
    return withoutExisting;
  }
  return sortProjects([...withoutExisting, saved]);
}

/**
 * Manages relational project loading, status filtering, and CRUD mutations
 * against /api/projects. Preserves backend conflict codes such as
 * PROJECT_NAME_CONFLICT and PROJECT_HAS_TASKS on failed mutations.
 */
export function useProjects(options: UseProjectsOptions = {}): UseProjectsResult {
  const { status: statusFilter, autoLoad = true } = options;

  const [projects, setProjects] = useState<readonly Project[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [isMutating, setIsMutating] = useState(false);
  const [deletingProjectId, setDeletingProjectId] = useState<number | null>(null);
  const [error, setError] = useState<HookErrorState | null>(null);
  const [mutationError, setMutationError] = useState<HookErrorState | null>(null);

  const mountedRef = useRef(true);
  const listRequestIdRef = useRef(0);
  const listAbortControllerRef = useRef<AbortController | null>(null);
  const mutatingCountRef = useRef(0);

  const beginMutation = useCallback(() => {
    mutatingCountRef.current += 1;
    if (mountedRef.current) {
      setIsMutating(true);
      setMutationError(null);
    }
  }, []);

  const endMutation = useCallback(() => {
    mutatingCountRef.current = Math.max(0, mutatingCountRef.current - 1);
    if (mountedRef.current) {
      setIsMutating(mutatingCountRef.current > 0);
    }
  }, []);

  const clearMutationError = useCallback(() => {
    if (mountedRef.current) {
      setMutationError(null);
    }
  }, []);

  const refresh = useCallback(
    async (overrideFilters?: ProjectFilterParams): Promise<Project[] | null> => {
      listAbortControllerRef.current?.abort();
      const controller = new AbortController();
      listAbortControllerRef.current = controller;

      const requestId = ++listRequestIdRef.current;
      const effectiveFilters: ProjectFilterParams =
        overrideFilters ?? (statusFilter !== undefined ? { status: statusFilter } : {});

      if (mountedRef.current) {
        setIsLoading(true);
        setError(null);
      }

      try {
        const fetched = await listProjectsApi(effectiveFilters, {
          signal: controller.signal,
        });

        if (!mountedRef.current || requestId !== listRequestIdRef.current) {
          return null;
        }

        setProjects(fetched);
        setError(null);
        return fetched;
      } catch (err) {
        if (isAbortError(err, controller.signal)) {
          return null;
        }

        if (!mountedRef.current || requestId !== listRequestIdRef.current) {
          return null;
        }

        setError(normalizeHookError(err, 'Unable to load projects from the server.'));
        return null;
      } finally {
        if (mountedRef.current && requestId === listRequestIdRef.current) {
          setIsLoading(false);
        }
        if (listAbortControllerRef.current === controller) {
          listAbortControllerRef.current = null;
        }
      }
    },
    [statusFilter],
  );

  const createProject = useCallback(
    async (input: CreateProjectInput): Promise<Project> => {
      beginMutation();
      try {
        const created = await createProjectApi(input);
        if (mountedRef.current) {
          setProjects((prev) => upsertProjectInList(prev, created, statusFilter));
        }
        return created;
      } catch (err) {
        if (!isAbortError(err) && mountedRef.current) {
          setMutationError(normalizeHookError(err, 'Unable to create project.'));
        }
        throw err;
      } finally {
        endMutation();
      }
    },
    [beginMutation, endMutation, statusFilter],
  );

  const replaceProject = useCallback(
    async (id: number, input: ReplaceProjectInput): Promise<Project> => {
      beginMutation();
      try {
        const replaced = await replaceProjectApi(id, input);
        if (mountedRef.current) {
          setProjects((prev) => upsertProjectInList(prev, replaced, statusFilter));
        }
        return replaced;
      } catch (err) {
        if (!isAbortError(err) && mountedRef.current) {
          setMutationError(normalizeHookError(err, 'Unable to update project.'));
        }
        throw err;
      } finally {
        endMutation();
      }
    },
    [beginMutation, endMutation, statusFilter],
  );

  const updateProject = useCallback(
    async (id: number, patch: PatchProjectInput): Promise<Project> => {
      beginMutation();
      try {
        const updated = await updateProjectApi(id, patch);
        if (mountedRef.current) {
          setProjects((prev) => upsertProjectInList(prev, updated, statusFilter));
        }
        return updated;
      } catch (err) {
        if (!isAbortError(err) && mountedRef.current) {
          setMutationError(normalizeHookError(err, 'Unable to update project.'));
        }
        throw err;
      } finally {
        endMutation();
      }
    },
    [beginMutation, endMutation, statusFilter],
  );

  const deleteProject = useCallback(
    async (id: number): Promise<DeleteConfirmationPayload> => {
      beginMutation();
      if (mountedRef.current) {
        setDeletingProjectId(id);
      }

      try {
        const confirmation = await deleteProjectApi(id);
        if (mountedRef.current) {
          setProjects((prev) => prev.filter((item) => item.id !== id));
        }
        return confirmation;
      } catch (err) {
        if (!isAbortError(err) && mountedRef.current) {
          setMutationError(
            normalizeHookError(err, 'Unable to delete project.'),
          );
        }
        throw err;
      } finally {
        if (mountedRef.current) {
          setDeletingProjectId((current) => (current === id ? null : current));
        }
        endMutation();
      }
    },
    [beginMutation, endMutation],
  );

  useEffect(() => {
    mountedRef.current = true;

    if (autoLoad) {
      void refresh();
    }

    return () => {
      mountedRef.current = false;
      listAbortControllerRef.current?.abort();
      listAbortControllerRef.current = null;
    };
  }, [autoLoad, refresh]);

  return {
    projects,
    isLoading,
    isMutating,
    deletingProjectId,
    error,
    mutationError,
    clearMutationError,
    refresh,
    createProject,
    replaceProject,
    updateProject,
    deleteProject,
  };
}
