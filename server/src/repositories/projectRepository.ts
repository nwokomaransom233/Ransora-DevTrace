import type {
  Project,
  ProjectFilterParams,
  ProjectStatus,
  SanitizedProjectPatchPayload,
  SanitizedProjectPayload,
} from '@ransora/shared';

import { getPool, type Queryable } from '../config/db.ts';

interface ProjectRow {
  id: number;
  name: string;
  description: string;
  status: ProjectStatus;
  task_count: number;
  completed_task_count: number;
  created_at: Date | string;
  updated_at: Date | string;
}

function toIsoTimestamp(value: Date | string): string {
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

function mapProjectRow(row: ProjectRow): Project {
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    status: row.status,
    taskCount: row.task_count,
    completedTaskCount: row.completed_task_count,
    createdAt: toIsoTimestamp(row.created_at),
    updatedAt: toIsoTimestamp(row.updated_at),
  };
}

export interface ProjectRepository {
  listProjects(filters?: ProjectFilterParams): Promise<Project[]>;
  findProjectById(id: number): Promise<Project | null>;
  existsById(id: number): Promise<boolean>;
  createProject(input: SanitizedProjectPayload): Promise<Project>;
  replaceProject(id: number, input: SanitizedProjectPayload): Promise<Project | null>;
  updateProject(id: number, patch: SanitizedProjectPatchPayload): Promise<Project | null>;
  deleteProject(id: number): Promise<boolean>;
}

export function createProjectRepository(
  resolveQueryable: () => Queryable = getPool,
): ProjectRepository {
  return {
    async listProjects(filters: ProjectFilterParams = {}): Promise<Project[]> {
      const db = resolveQueryable();
      const params: unknown[] = [];
      const conditions: string[] = [];

      if (filters.status !== undefined) {
        params.push(filters.status);
        conditions.push(`p.status = $${params.length}`);
      }

      const whereClause =
        conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';

      const result = await db.query<ProjectRow>(
        `SELECT
           p.id,
           p.name,
           p.description,
           p.status,
           COUNT(t.id)::int AS task_count,
           COUNT(t.id) FILTER (WHERE t.status = 'done')::int AS completed_task_count,
           p.created_at,
           p.updated_at
         FROM projects p
         LEFT JOIN tasks t ON t.project_id = p.id
         ${whereClause}
         GROUP BY p.id
         ORDER BY LOWER(p.name) ASC, p.id ASC;`,
        params,
      );

      return result.rows.map(mapProjectRow);
    },

    async findProjectById(id: number): Promise<Project | null> {
      const db = resolveQueryable();
      const result = await db.query<ProjectRow>(
        `SELECT
           p.id,
           p.name,
           p.description,
           p.status,
           COUNT(t.id)::int AS task_count,
           COUNT(t.id) FILTER (WHERE t.status = 'done')::int AS completed_task_count,
           p.created_at,
           p.updated_at
         FROM projects p
         LEFT JOIN tasks t ON t.project_id = p.id
         WHERE p.id = $1
         GROUP BY p.id;`,
        [id],
      );

      const row = result.rows[0];
      return row ? mapProjectRow(row) : null;
    },

    async existsById(id: number): Promise<boolean> {
      const db = resolveQueryable();
      const result = await db.query<{ exists: boolean }>(
        'SELECT EXISTS (SELECT 1 FROM projects WHERE id = $1) AS exists;',
        [id],
      );
      return result.rows[0]?.exists === true;
    },

    async createProject(input: SanitizedProjectPayload): Promise<Project> {
      const db = resolveQueryable();
      const result = await db.query<ProjectRow>(
        `INSERT INTO projects (name, description, status)
         VALUES ($1, $2, $3)
         RETURNING
           id,
           name,
           description,
           status,
           0::int AS task_count,
           0::int AS completed_task_count,
           created_at,
           updated_at;`,
        [input.name, input.description, input.status],
      );

      const row = result.rows[0];
      if (!row) {
        throw new Error('Failed to retrieve created project row.');
      }
      return mapProjectRow(row);
    },

    async replaceProject(
      id: number,
      input: SanitizedProjectPayload,
    ): Promise<Project | null> {
      const db = resolveQueryable();
      const result = await db.query<ProjectRow>(
        `WITH updated AS (
           UPDATE projects
           SET name = $2,
               description = $3,
               status = $4,
               updated_at = NOW()
           WHERE id = $1
           RETURNING id, name, description, status, created_at, updated_at
         )
         SELECT
           u.id,
           u.name,
           u.description,
           u.status,
           (SELECT COUNT(*)::int FROM tasks t WHERE t.project_id = u.id) AS task_count,
           (SELECT COUNT(*)::int FROM tasks t WHERE t.project_id = u.id AND t.status = 'done') AS completed_task_count,
           u.created_at,
           u.updated_at
         FROM updated u;`,
        [id, input.name, input.description, input.status],
      );

      const row = result.rows[0];
      return row ? mapProjectRow(row) : null;
    },

    async updateProject(
      id: number,
      patch: SanitizedProjectPatchPayload,
    ): Promise<Project | null> {
      const db = resolveQueryable();
      const params: unknown[] = [id];
      const assignments: string[] = [];

      if (patch.name !== undefined) {
        params.push(patch.name);
        assignments.push(`name = $${params.length}`);
      }
      if (patch.description !== undefined) {
        params.push(patch.description);
        assignments.push(`description = $${params.length}`);
      }
      if (patch.status !== undefined) {
        params.push(patch.status);
        assignments.push(`status = $${params.length}`);
      }

      assignments.push('updated_at = NOW()');

      const result = await db.query<ProjectRow>(
        `WITH updated AS (
           UPDATE projects
           SET ${assignments.join(', ')}
           WHERE id = $1
           RETURNING id, name, description, status, created_at, updated_at
         )
         SELECT
           u.id,
           u.name,
           u.description,
           u.status,
           (SELECT COUNT(*)::int FROM tasks t WHERE t.project_id = u.id) AS task_count,
           (SELECT COUNT(*)::int FROM tasks t WHERE t.project_id = u.id AND t.status = 'done') AS completed_task_count,
           u.created_at,
           u.updated_at
         FROM updated u;`,
        params,
      );

      const row = result.rows[0];
      return row ? mapProjectRow(row) : null;
    },

    async deleteProject(id: number): Promise<boolean> {
      const db = resolveQueryable();
      const result = await db.query<{ id: number }>(
        'DELETE FROM projects WHERE id = $1 RETURNING id;',
        [id],
      );
      return result.rows.length > 0;
    },
  };
}
