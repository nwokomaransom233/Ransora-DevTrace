import type {
  Project,
  ProjectFilterParams,
  SanitizedProjectPatchPayload,
  SanitizedProjectPayload,
  UserPublic,
} from '@ransora/shared';

import { getPrismaClient } from '../config/prisma.ts';
import { AppError } from '../errors/AppError.ts';
import type { PrismaClient } from '../generated/prisma/client.ts';
import type { ProjectMemberRepository } from '../repositories/projectMemberRepository.ts';
import type { ProjectRepository } from '../repositories/projectRepository.ts';
import { runInTransaction } from '../repositories/repositoryUtils.ts';
import type { UserRepository } from '../repositories/userRepository.ts';
import { assertActiveActor, authorizeProjectAccess } from './projectAuthorization.ts';

export interface ProjectServiceDependencies {
  readonly projectRepository: ProjectRepository;
  readonly projectMemberRepository: ProjectMemberRepository;
  readonly userRepository: UserRepository;
  readonly resolvePrisma?: () => PrismaClient;
}

export interface DeleteProjectResult {
  readonly deleted: true;
  readonly projectId: number;
}

export interface ProjectService {
  createProject(actor: UserPublic, input: SanitizedProjectPayload): Promise<Project>;
  getProjectById(actor: UserPublic, projectId: number): Promise<Project>;
  listProjects(actor: UserPublic, filters?: ProjectFilterParams): Promise<Project[]>;
  searchProjects(
    actor: UserPublic,
    query: string,
    filters?: Omit<ProjectFilterParams, 'search'>,
  ): Promise<Project[]>;
  replaceProject(
    actor: UserPublic,
    projectId: number,
    input: SanitizedProjectPayload,
  ): Promise<Project>;
  updateProject(
    actor: UserPublic,
    projectId: number,
    patch: SanitizedProjectPatchPayload,
  ): Promise<Project>;
  deleteProject(actor: UserPublic, projectId: number): Promise<DeleteProjectResult>;
}

/**
 * Domain business service for Projects.
 * Enforces owner/member authorization strictly against `project_members`,
 * ensuring global administrators never gain implicit project membership or ownership.
 */
export function createProjectService(deps: ProjectServiceDependencies): ProjectService {
  const resolvePrisma = deps.resolvePrisma ?? getPrismaClient;

  async function mutateOwnerProject(
    actor: UserPublic,
    projectId: number,
    mutate: (
      tx: Parameters<Parameters<typeof runInTransaction>[1]>[0],
    ) => Promise<Project | null>,
  ): Promise<Project> {
    return runInTransaction(resolvePrisma, async (tx) => {
      const liveActor = await assertActiveActor(deps.userRepository, actor, tx);
      await authorizeProjectAccess(
        {
          projectRepository: deps.projectRepository,
          projectMemberRepository: deps.projectMemberRepository,
        },
        projectId,
        liveActor.id,
        ['owner'],
        tx,
        {
          lockProject: true,
          deniedMessage: 'Only the project owner can update this project.',
        },
      );

      const updated = await mutate(tx);
      if (!updated) {
        throw new AppError(404, 'PROJECT_NOT_FOUND', 'Project was not found.');
      }
      return updated;
    });
  }

  return {
    async createProject(
      actor: UserPublic,
      input: SanitizedProjectPayload,
    ): Promise<Project> {
      const liveActor = await assertActiveActor(deps.userRepository, actor);
      return deps.projectRepository.createProjectWithOwner(liveActor.id, input);
    },

    async getProjectById(actor: UserPublic, projectId: number): Promise<Project> {
      const liveActor = await assertActiveActor(deps.userRepository, actor);
      await authorizeProjectAccess(
        {
          projectRepository: deps.projectRepository,
          projectMemberRepository: deps.projectMemberRepository,
        },
        projectId,
        liveActor.id,
        ['owner', 'editor', 'viewer'],
      );

      const project = await deps.projectRepository.findProjectByIdForUser(
        projectId,
        liveActor.id,
      );
      if (!project) {
        throw new AppError(404, 'PROJECT_NOT_FOUND', 'Project was not found.');
      }

      return project;
    },

    async listProjects(
      actor: UserPublic,
      filters: ProjectFilterParams = {},
    ): Promise<Project[]> {
      const liveActor = await assertActiveActor(deps.userRepository, actor);
      return deps.projectRepository.listProjectsForUser(liveActor.id, filters);
    },

    async searchProjects(
      actor: UserPublic,
      query: string,
      filters: Omit<ProjectFilterParams, 'search'> = {},
    ): Promise<Project[]> {
      return this.listProjects(actor, { ...filters, search: query });
    },

    async replaceProject(
      actor: UserPublic,
      projectId: number,
      input: SanitizedProjectPayload,
    ): Promise<Project> {
      return mutateOwnerProject(actor, projectId, (tx) =>
        deps.projectRepository.replaceProject(projectId, actor.id, input, tx),
      );
    },

    async updateProject(
      actor: UserPublic,
      projectId: number,
      patch: SanitizedProjectPatchPayload,
    ): Promise<Project> {
      return mutateOwnerProject(actor, projectId, (tx) =>
        deps.projectRepository.updateProject(projectId, actor.id, patch, tx),
      );
    },

    async deleteProject(
      actor: UserPublic,
      projectId: number,
    ): Promise<DeleteProjectResult> {
      return runInTransaction(resolvePrisma, async (tx) => {
        const liveActor = await assertActiveActor(deps.userRepository, actor, tx);
        await authorizeProjectAccess(
          {
            projectRepository: deps.projectRepository,
            projectMemberRepository: deps.projectMemberRepository,
          },
          projectId,
          liveActor.id,
          ['owner'],
          tx,
          {
            lockProject: true,
            deniedMessage: 'Only the project owner can delete this project.',
          },
        );

        const deleted = await deps.projectRepository.deleteProjectByOwner(
          projectId,
          liveActor.id,
          tx,
        );
        if (!deleted) {
          throw new AppError(404, 'PROJECT_NOT_FOUND', 'Project was not found.');
        }

        return {
          deleted: true,
          projectId,
        };
      });
    },
  };
}
