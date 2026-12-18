import type {
  SanitizedTaskPatchPayload,
  SanitizedTaskPayload,
  Task,
  TaskFilterParams,
  TaskPriority,
  TaskStatus,
  TaskSummary,
  TaskSummaryQueryParams,
} from '@ransora/shared';

import { getPool, type Queryable } from '../config/db.ts';

interface TaskRow {
  id: number;
  project_id: number;
  project_name: string;
  title: string;
  description: string;
  status: TaskStatus;
  priority: TaskPriority;
  assignee: string;
  due_date: string | null;
  created_at: Date | string;
  updated_at: Date | string;
}

interface TaskSummaryRow {
  total: number;
  todo: number;
  in_progress: number;
  in_review: number;
  done: number;
}

function toIsoTimestamp(value: Date | string): string {
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

function escapeLikePattern(rawSearch: string): string {
  return rawSearch.replace(/[\\%_]/g, (char) => `\\${char}`);
}

function mapTaskRow(row: TaskRow): Task {
  return {
    id: row.id,
    projectId: row.project_id,
    projectName: row.project_name,
    title: row.title,
    description: row.description,
    status: row.status,
    priority: row.priority,
    assignee: row.assignee,
    dueDate: row.due_date,
    createdAt: toIsoTimestamp(row.created_at),
    updatedAt: toIsoTimestamp(row.updated_at),
  };
}

export interface TaskRepository {
  getTaskSummary(params?: TaskSummaryQueryParams): Promise<TaskSummary>;
  listTasks(filters?: TaskFilterParams): Promise<Task[]>;
  findTaskById(id: number): Promise<Task | null>;
  createTask(input: SanitizedTaskPayload): Promise<Task>;
  replaceTask(id: number, input: SanitizedTaskPayload): Promise<Task | null>;
  updateTask(id: number, patch: SanitizedTaskPatchPayload): Promise<Task | null>;
  deleteTask(id: number): Promise<boolean>;
}

export function createTaskRepository(
  resolveQueryable: () => Queryable = getPool,
): TaskRepository {
  return {
    async getTaskSummary(params: TaskSummaryQueryParams = {}): Promise<TaskSummary> {
      const db = resolveQueryable();
      const queryParams: unknown[] = [];
      let whereClause = '';

      if (params.projectId !== undefined) {
        queryParams.push(params.projectId);
        whereClause = 'WHERE project_id = $1';
      }

      const result = await db.query<TaskSummaryRow>(
        `SELECT
           COUNT(*)::int AS total,
           COUNT(*) FILTER (WHERE status = 'todo')::int AS todo,
           COUNT(*) FILTER (WHERE status = 'in-progress')::int AS in_progress,
           COUNT(*) FILTER (WHERE status = 'in-review')::int AS in_review,
           COUNT(*) FILTER (WHERE status = 'done')::int AS done
         FROM tasks
         ${whereClause};`,
        queryParams,
      );

      const row = result.rows[0];
      return {
        total: row?.total ?? 0,
        todo: row?.todo ?? 0,
        inProgress: row?.in_progress ?? 0,
        inReview: row?.in_review ?? 0,
        done: row?.done ?? 0,
      };
    },

    async listTasks(filters: TaskFilterParams = {}): Promise<Task[]> {
      const db = resolveQueryable();
      const params: unknown[] = [];
      const conditions: string[] = [];

      if (filters.status !== undefined) {
        params.push(filters.status);
        conditions.push(`t.status = $${params.length}`);
      }

      if (filters.priority !== undefined) {
        params.push(filters.priority);
        conditions.push(`t.priority = $${params.length}`);
      }

      if (filters.projectId !== undefined) {
        params.push(filters.projectId);
        conditions.push(`t.project_id = $${params.length}`);
      }

      if (filters.search !== undefined && filters.search.length > 0) {
        const escapedPattern = `%${escapeLikePattern(filters.search)}%`;
        params.push(escapedPattern);
        const idx = params.length;
        conditions.push(
          `(t.title ILIKE $${idx} ESCAPE '\\' OR t.description ILIKE $${idx} ESCAPE '\\' OR t.assignee ILIKE $${idx} ESCAPE '\\' OR p.name ILIKE $${idx} ESCAPE '\\')`,
        );
      }

      const whereClause =
        conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';

      const result = await db.query<TaskRow>(
        `SELECT
           t.id,
           t.project_id,
           p.name AS project_name,
           t.title,
           t.description,
           t.status,
           t.priority,
           t.assignee,
           t.due_date,
           t.created_at,
           t.updated_at
         FROM tasks t
         INNER JOIN projects p ON p.id = t.project_id
         ${whereClause}
         ORDER BY t.created_at DESC, t.id DESC;`,
        params,
      );

      return result.rows.map(mapTaskRow);
    },

    async findTaskById(id: number): Promise<Task | null> {
      const db = resolveQueryable();
      const result = await db.query<TaskRow>(
        `SELECT
           t.id,
           t.project_id,
           p.name AS project_name,
           t.title,
           t.description,
           t.status,
           t.priority,
           t.assignee,
           t.due_date,
           t.created_at,
           t.updated_at
         FROM tasks t
         INNER JOIN projects p ON p.id = t.project_id
         WHERE t.id = $1;`,
        [id],
      );

      const row = result.rows[0];
      return row ? mapTaskRow(row) : null;
    },

    async createTask(input: SanitizedTaskPayload): Promise<Task> {
      const db = resolveQueryable();
      const result = await db.query<TaskRow>(
        `WITH inserted AS (
           INSERT INTO tasks (project_id, title, description, status, priority, assignee, due_date)
           VALUES ($1, $2, $3, $4, $5, $6, $7)
           RETURNING id, project_id, title, description, status, priority, assignee, due_date, created_at, updated_at
         )
         SELECT
           i.id,
           i.project_id,
           p.name AS project_name,
           i.title,
           i.description,
           i.status,
           i.priority,
           i.assignee,
           i.due_date,
           i.created_at,
           i.updated_at
         FROM inserted i
         INNER JOIN projects p ON p.id = i.project_id;`,
        [
          input.projectId,
          input.title,
          input.description,
          input.status,
          input.priority,
          input.assignee,
          input.dueDate,
        ],
      );

      const row = result.rows[0];
      if (!row) {
        throw new Error('Failed to retrieve created task row.');
      }
      return mapTaskRow(row);
    },

    async replaceTask(id: number, input: SanitizedTaskPayload): Promise<Task | null> {
      const db = resolveQueryable();
      const result = await db.query<TaskRow>(
        `WITH updated AS (
           UPDATE tasks
           SET project_id = $2,
               title = $3,
               description = $4,
               status = $5,
               priority = $6,
               assignee = $7,
               due_date = $8,
               updated_at = NOW()
           WHERE id = $1
           RETURNING id, project_id, title, description, status, priority, assignee, due_date, created_at, updated_at
         )
         SELECT
           u.id,
           u.project_id,
           p.name AS project_name,
           u.title,
           u.description,
           u.status,
           u.priority,
           u.assignee,
           u.due_date,
           u.created_at,
           u.updated_at
         FROM updated u
         INNER JOIN projects p ON p.id = u.project_id;`,
        [
          id,
          input.projectId,
          input.title,
          input.description,
          input.status,
          input.priority,
          input.assignee,
          input.dueDate,
        ],
      );

      const row = result.rows[0];
      return row ? mapTaskRow(row) : null;
    },

    async updateTask(
      id: number,
      patch: SanitizedTaskPatchPayload,
    ): Promise<Task | null> {
      const db = resolveQueryable();
      const params: unknown[] = [id];
      const assignments: string[] = [];

      if (patch.projectId !== undefined) {
        params.push(patch.projectId);
        assignments.push(`project_id = $${params.length}`);
      }
      if (patch.title !== undefined) {
        params.push(patch.title);
        assignments.push(`title = $${params.length}`);
      }
      if (patch.description !== undefined) {
        params.push(patch.description);
        assignments.push(`description = $${params.length}`);
      }
      if (patch.status !== undefined) {
        params.push(patch.status);
        assignments.push(`status = $${params.length}`);
      }
      if (patch.priority !== undefined) {
        params.push(patch.priority);
        assignments.push(`priority = $${params.length}`);
      }
      if (patch.assignee !== undefined) {
        params.push(patch.assignee);
        assignments.push(`assignee = $${params.length}`);
      }
      if (patch.dueDate !== undefined) {
        params.push(patch.dueDate);
        assignments.push(`due_date = $${params.length}`);
      }

      assignments.push('updated_at = NOW()');

      const result = await db.query<TaskRow>(
        `WITH updated AS (
           UPDATE tasks
           SET ${assignments.join(', ')}
           WHERE id = $1
           RETURNING id, project_id, title, description, status, priority, assignee, due_date, created_at, updated_at
         )
         SELECT
           u.id,
           u.project_id,
           p.name AS project_name,
           u.title,
           u.description,
           u.status,
           u.priority,
           u.assignee,
           u.due_date,
           u.created_at,
           u.updated_at
         FROM updated u
         INNER JOIN projects p ON p.id = u.project_id;`,
        params,
      );

      const row = result.rows[0];
      return row ? mapTaskRow(row) : null;
    },

    async deleteTask(id: number): Promise<boolean> {
      const db = resolveQueryable();
      const result = await db.query<{ id: number }>(
        'DELETE FROM tasks WHERE id = $1 RETURNING id;',
        [id],
      );
      return result.rows.length > 0;
    },
  };
}
