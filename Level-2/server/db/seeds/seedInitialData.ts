import path from 'node:path';
import { pathToFileURL } from 'node:url';

import type { ProjectStatus, TaskPriority, TaskStatus } from '@ransora/shared';

import {
  createDatabasePool,
  type Queryable,
  verifySafeTestDatabase,
  type VerifyTestDatabaseOptions,
} from '../../src/config/db.ts';
import { loadServerEnv } from '../../src/config/env.ts';

export interface SeedProjectDefinition {
  readonly name: string;
  readonly description: string;
  readonly status: ProjectStatus;
}

export interface SeedTaskDefinition {
  readonly projectName: string;
  readonly title: string;
  readonly description: string;
  readonly status: TaskStatus;
  readonly priority: TaskPriority;
  readonly assignee: string;
  readonly dueDate: string | null;
}

export interface SeedRunSummary {
  readonly projectsInserted: number;
  readonly projectsSkipped: number;
  readonly tasksInserted: number;
  readonly tasksSkipped: number;
}

export interface SeedClient extends Queryable {
  release(): void;
}

export interface SeedPool {
  connect(): Promise<SeedClient>;
}

export const BASELINE_PROJECTS: readonly SeedProjectDefinition[] = [
  {
    name: 'Ransora DevTrace',
    description:
      'Core full-stack engineering workspace for React, Express 5, and PostgreSQL 17 development tracking.',
    status: 'active',
  },
  {
    name: 'API Verification',
    description:
      'Automated REST API contract validation, error handling, and database persistence verification suites.',
    status: 'active',
  },
  {
    name: 'Codveda Frontend Lab',
    description:
      'Declarative React component architecture, responsive layout parity, and accessibility QA.',
    status: 'active',
  },
] as const;

export const BASELINE_TASKS: readonly SeedTaskDefinition[] = [
  {
    projectName: 'Ransora DevTrace',
    title: 'Verify local Node.js, Git, and PostgreSQL 17 environment',
    description:
      'Audit development tools, verify PostgreSQL 17.12 connectivity, and configure environment isolation.',
    status: 'done',
    priority: 'high',
    assignee: 'Nwokoma Ransom Chidubem',
    dueDate: '2026-12-15',
  },
  {
    projectName: 'Ransora DevTrace',
    title: 'Design normalized PostgreSQL schema for projects and tasks',
    description:
      'Implement transactional SQL migrations with foreign-key ON DELETE RESTRICT constraints and indexes.',
    status: 'done',
    priority: 'high',
    assignee: 'Nwokoma Ransom Chidubem',
    dueDate: '2026-12-18',
  },
  {
    projectName: 'API Verification',
    title: 'Implement parameterized pg repositories and summary SQL endpoint',
    description:
      'Replace volatile in-memory storage with parameterized node-postgres queries and COUNT FILTER aggregation.',
    status: 'in-progress',
    priority: 'high',
    assignee: 'Nwokoma Ransom Chidubem',
    dueDate: '2026-12-20',
  },
  {
    projectName: 'API Verification',
    title: 'Verify foreign-key ON DELETE RESTRICT and validation envelopes',
    description:
      'Ensure deleting a project with tasks returns 409 PROJECT_HAS_TASKS and multi-field errors return 400.',
    status: 'in-review',
    priority: 'medium',
    assignee: 'Nwokoma Ransom Chidubem',
    dueDate: '2026-12-22',
  },
  {
    projectName: 'Codveda Frontend Lab',
    title: 'Rebuild declarative React task board and inline status PATCH',
    description:
      'Port Level 1 visual tokens into modular React + TypeScript components with quick status updates.',
    status: 'in-progress',
    priority: 'medium',
    assignee: 'Nwokoma Ransom Chidubem',
    dueDate: '2026-12-24',
  },
  {
    projectName: 'Codveda Frontend Lab',
    title: 'Audit responsive breakpoints down to 320px and dialog focus trap',
    description:
      'Verify zero horizontal overflow from 1440px to 320px, native dialog focus restoration, and reduced motion.',
    status: 'todo',
    priority: 'low',
    assignee: 'Nwokoma Ransom Chidubem',
    dueDate: '2026-12-27',
  },
] as const;

async function seedWithClient(client: Queryable): Promise<SeedRunSummary> {
  let projectsInserted = 0;
  let projectsSkipped = 0;
  let tasksInserted = 0;
  let tasksSkipped = 0;

  const projectIdByLowerName = new Map<string, number>();

  for (const project of BASELINE_PROJECTS) {
    const existingProject = await client.query<{ id: number }>(
      'SELECT id FROM projects WHERE LOWER(name) = LOWER($1) LIMIT 1;',
      [project.name],
    );

    const existingRow = existingProject.rows[0];
    if (existingRow) {
      projectIdByLowerName.set(project.name.toLowerCase(), existingRow.id);
      projectsSkipped += 1;
      continue;
    }

    const insertedProject = await client.query<{ id: number }>(
      `INSERT INTO projects (name, description, status)
       VALUES ($1, $2, $3)
       RETURNING id;`,
      [project.name, project.description, project.status],
    );

    const insertedRow = insertedProject.rows[0];
    if (!insertedRow) {
      throw new Error(`Failed to insert baseline project "${project.name}".`);
    }

    projectIdByLowerName.set(project.name.toLowerCase(), insertedRow.id);
    projectsInserted += 1;
  }

  for (const task of BASELINE_TASKS) {
    const projectId = projectIdByLowerName.get(task.projectName.toLowerCase());
    if (projectId === undefined) {
      throw new Error(
        `Seed task "${task.title}" references unknown baseline project "${task.projectName}".`,
      );
    }

    const existingTask = await client.query<{ id: number }>(
      `SELECT id
       FROM tasks
       WHERE project_id = $1 AND LOWER(title) = LOWER($2)
       LIMIT 1;`,
      [projectId, task.title],
    );

    if (existingTask.rows[0]) {
      tasksSkipped += 1;
      continue;
    }

    await client.query(
      `INSERT INTO tasks (project_id, title, description, status, priority, assignee, due_date)
       VALUES ($1, $2, $3, $4, $5, $6, $7);`,
      [
        projectId,
        task.title,
        task.description,
        task.status,
        task.priority,
        task.assignee,
        task.dueDate,
      ],
    );
    tasksInserted += 1;
  }

  return {
    projectsInserted,
    projectsSkipped,
    tasksInserted,
    tasksSkipped,
  };
}

/**
 * Non-destructive, repeatable baseline seed runner.
 * Safe to run multiple times against development: inserts missing baseline
 * projects and tasks inside a single transaction without duplicating or
 * deleting existing records.
 */
export async function seedInitialData(pool: SeedPool): Promise<SeedRunSummary> {
  const client = await pool.connect();

  try {
    await client.query('BEGIN');
    const summary = await seedWithClient(client);
    await client.query('COMMIT');
    return summary;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

/**
 * Dedicated test-only reset and seed helper.
 * Positively verifies live connection to the *_test database via
 * SELECT current_database() BEFORE executing TRUNCATE.
 */
export async function resetAndSeedTestDatabase(
  pool: SeedPool,
  safetyOptions: VerifyTestDatabaseOptions,
): Promise<SeedRunSummary> {
  const client = await pool.connect();

  try {
    await verifySafeTestDatabase(client, safetyOptions);

    await client.query('BEGIN');
    await client.query('TRUNCATE TABLE tasks, projects RESTART IDENTITY CASCADE;');
    const summary = await seedWithClient(client);
    await client.query('COMMIT');
    return summary;
  } catch (error) {
    try {
      await client.query('ROLLBACK');
    } catch {
      // Ignore rollback errors if transaction has not started
    }
    throw error;
  } finally {
    client.release();
  }
}

async function runCli(): Promise<void> {
  const isTestTarget = process.argv.includes('--target=test');
  const env = loadServerEnv(process.env, { requireTestDatabase: isTestTarget });
  const targetUrl = isTestTarget ? env.testDatabaseUrl : env.databaseUrl;
  const targetMeta = isTestTarget ? env.testDbTarget : env.devDbTarget;

  if (!targetUrl || !targetMeta) {
    throw new Error('Target database configuration is missing.');
  }

  const pool = createDatabasePool(targetUrl, { max: 2 });
  try {
    console.log(
      `[db:seed] Seeding baseline data in "${targetMeta.databaseName}" (${targetMeta.host}:${targetMeta.port})...`,
    );
    const summary = await seedInitialData(pool);
    console.log(
      `[db:seed] Complete on "${targetMeta.databaseName}": projects (${summary.projectsInserted} inserted, ${summary.projectsSkipped} existing), tasks (${summary.tasksInserted} inserted, ${summary.tasksSkipped} existing).`,
    );
  } finally {
    await pool.end();
  }
}

const isExecutedDirectly =
  process.argv[1] !== undefined &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;

if (isExecutedDirectly) {
  runCli().catch((error: unknown) => {
    const message = error instanceof Error ? error.message : 'Unknown seed error.';
    console.error(`[db:seed] Failed: ${message}`);
    process.exitCode = 1;
  });
}
