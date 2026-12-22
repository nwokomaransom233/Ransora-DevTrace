import { randomBytes } from 'node:crypto';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

import type {
  GlobalRole,
  NotificationType,
  ProjectRole,
  ProjectStatus,
  TaskPriority,
  TaskStatus,
} from '@ransora/shared';

import { createDatabasePool, type Queryable } from '../../src/config/db.ts';
import {
  DatabaseSafetyError,
  FORBIDDEN_PREVIOUS_DATABASES,
  LEVEL3_DEV_DATABASE_NAME,
  loadServerEnv,
} from '../../src/config/env.ts';
import { hashPassword } from '../../src/security/passwordHash.ts';

export interface SeedUserDefinition {
  readonly name: string;
  readonly email: string;
  readonly role: GlobalRole;
}

export interface SeedProjectMembershipDefinition {
  readonly userEmail: string;
  readonly role: Exclude<ProjectRole, 'owner'>;
}

export interface SeedProjectDefinition {
  readonly ownerEmail: string;
  readonly name: string;
  readonly description: string;
  readonly status: ProjectStatus;
  readonly members: readonly SeedProjectMembershipDefinition[];
}

export interface SeedTaskDefinition {
  readonly projectName: string;
  readonly ownerEmail: string;
  readonly createdByEmail: string;
  readonly assigneeEmail: string | null;
  readonly title: string;
  readonly description: string;
  readonly status: TaskStatus;
  readonly priority: TaskPriority;
  readonly dueDate: string | null;
}

export interface SeedNotificationDefinition {
  readonly recipientEmail: string;
  readonly actorEmail: string;
  readonly projectName: string;
  readonly projectOwnerEmail: string;
  readonly taskTitle: string | null;
  readonly type: NotificationType;
  readonly message: string;
}

export interface SeedRunSummary {
  readonly databaseName: string;
  readonly usersInserted: number;
  readonly usersSkipped: number;
  readonly projectsInserted: number;
  readonly projectsSkipped: number;
  readonly membershipsInserted: number;
  readonly membershipsSkipped: number;
  readonly tasksInserted: number;
  readonly tasksSkipped: number;
  readonly notificationsInserted: number;
  readonly notificationsSkipped: number;
}

export interface SeedClient extends Queryable {
  release(): void;
}

export interface SeedPool {
  connect(): Promise<SeedClient>;
}

export const BASELINE_USERS: readonly SeedUserDefinition[] = [
  {
    name: 'Nwokoma Ransom Chidubem',
    email: 'ransom@devtrace.local',
    role: 'admin',
  },
  {
    name: 'Elena Vance',
    email: 'elena@devtrace.local',
    role: 'member',
  },
  {
    name: 'Marcus Chen',
    email: 'marcus@devtrace.local',
    role: 'member',
  },
] as const;

export const BASELINE_PROJECTS: readonly SeedProjectDefinition[] = [
  {
    ownerEmail: 'ransom@devtrace.local',
    name: 'Ransora DevTrace',
    description:
      'Level 3 core engineering tracker with multi-user RBAC, PostgreSQL 17 persistence, and Socket.IO updates.',
    status: 'active',
    members: [
      { userEmail: 'elena@devtrace.local', role: 'editor' },
      { userEmail: 'marcus@devtrace.local', role: 'viewer' },
    ],
  },
  {
    ownerEmail: 'ransom@devtrace.local',
    name: 'API Verification',
    description:
      'Authentication lifecycle, refresh-token family rotation, full-text search, and constraint verification suite.',
    status: 'active',
    members: [{ userEmail: 'elena@devtrace.local', role: 'editor' }],
  },
  {
    ownerEmail: 'elena@devtrace.local',
    name: 'Codveda Frontend Lab',
    description:
      'Declarative React 19 UI components, real-time presence indicators, and responsive WCAG compliance.',
    status: 'active',
    members: [
      { userEmail: 'ransom@devtrace.local', role: 'editor' },
      { userEmail: 'marcus@devtrace.local', role: 'editor' },
    ],
  },
] as const;

export const BASELINE_TASKS: readonly SeedTaskDefinition[] = [
  {
    projectName: 'Ransora DevTrace',
    ownerEmail: 'ransom@devtrace.local',
    createdByEmail: 'ransom@devtrace.local',
    assigneeEmail: 'ransom@devtrace.local',
    title: 'Design relational Level 3 PostgreSQL schema and ownership triggers',
    description:
      'Author SQL-first migrations with composite task-assignee FKs, deferred owner consistency triggers, and GIN FTS indexes.',
    status: 'done',
    priority: 'high',
    dueDate: '2026-12-20',
  },
  {
    projectName: 'Ransora DevTrace',
    ownerEmail: 'ransom@devtrace.local',
    createdByEmail: 'ransom@devtrace.local',
    assigneeEmail: 'elena@devtrace.local',
    title: 'Verify Prisma 7 adapter-pg connection lifecycle and repositories',
    description:
      'Ensure single pg.Pool ownership, safe shutdown ordering, and strict omission of password_hash and token_hash from DTOs.',
    status: 'in-progress',
    priority: 'high',
    dueDate: '2026-12-24',
  },
  {
    projectName: 'API Verification',
    ownerEmail: 'ransom@devtrace.local',
    createdByEmail: 'elena@devtrace.local',
    assigneeEmail: 'elena@devtrace.local',
    title: 'Validate refresh-token family rotation and reuse revocation',
    description:
      'Serialize concurrent refresh requests with FOR UPDATE row locks and revoke compromised token families atomically.',
    status: 'in-review',
    priority: 'high',
    dueDate: '2026-12-26',
  },
  {
    projectName: 'API Verification',
    ownerEmail: 'ransom@devtrace.local',
    createdByEmail: 'ransom@devtrace.local',
    assigneeEmail: null,
    title: 'Benchmark full-text search tsquery plan against GIN index',
    description:
      'Confirm English to_tsvector/to_tsquery queries match idx_tasks_fts_gin while separating ILIKE substring queries.',
    status: 'todo',
    priority: 'medium',
    dueDate: '2026-12-29',
  },
  {
    projectName: 'Codveda Frontend Lab',
    ownerEmail: 'elena@devtrace.local',
    createdByEmail: 'elena@devtrace.local',
    assigneeEmail: 'marcus@devtrace.local',
    title: 'Build accessible dialog modals and notification inbox drawer',
    description:
      'Maintain focus trapping, WCAG contrast ratios, and canonical done-to-Completed terminology across React views.',
    status: 'in-progress',
    priority: 'medium',
    dueDate: '2026-12-28',
  },
  {
    projectName: 'Codveda Frontend Lab',
    ownerEmail: 'elena@devtrace.local',
    createdByEmail: 'ransom@devtrace.local',
    assigneeEmail: 'ransom@devtrace.local',
    title: 'Integrate Socket.IO room subscriptions and presence indicators',
    description:
      'Deliver live task board mutations and private unread notifications over authenticated Socket.IO connections.',
    status: 'todo',
    priority: 'low',
    dueDate: null,
  },
] as const;

export const BASELINE_NOTIFICATIONS: readonly SeedNotificationDefinition[] = [
  {
    recipientEmail: 'elena@devtrace.local',
    actorEmail: 'ransom@devtrace.local',
    projectName: 'Ransora DevTrace',
    projectOwnerEmail: 'ransom@devtrace.local',
    taskTitle: null,
    type: 'project_member_added',
    message: 'Nwokoma Ransom Chidubem added you as Editor on "Ransora DevTrace".',
  },
  {
    recipientEmail: 'elena@devtrace.local',
    actorEmail: 'ransom@devtrace.local',
    projectName: 'Ransora DevTrace',
    projectOwnerEmail: 'ransom@devtrace.local',
    taskTitle: 'Verify Prisma 7 adapter-pg connection lifecycle and repositories',
    type: 'task_assigned',
    message:
      'Nwokoma Ransom Chidubem assigned you "Verify Prisma 7 adapter-pg connection lifecycle and repositories".',
  },
  {
    recipientEmail: 'marcus@devtrace.local',
    actorEmail: 'elena@devtrace.local',
    projectName: 'Codveda Frontend Lab',
    projectOwnerEmail: 'elena@devtrace.local',
    taskTitle: 'Build accessible dialog modals and notification inbox drawer',
    type: 'task_assigned',
    message:
      'Elena Vance assigned you "Build accessible dialog modals and notification inbox drawer".',
  },
] as const;

function resolveLocalSeedPassword(): string {
  const configured = process.env.SEED_DEMO_PASSWORD?.trim();
  if (configured !== undefined && configured.length > 0) {
    if (configured.length < 8) {
      throw new Error(
        'SEED_DEMO_PASSWORD must be at least 8 characters when explicitly supplied.',
      );
    }
    return configured;
  }

  // Generate an ephemeral per-run local credential — never hardcode, print, or commit secrets.
  return randomBytes(24).toString('base64url');
}

function projectKey(ownerEmail: string, projectName: string): string {
  return `${ownerEmail.toLowerCase()}::${projectName.toLowerCase()}`;
}

/**
 * Repeatable transactional seed routine intended to be called on an already verified
 * database client (either `ransora_devtrace_l3` for dev CLI or `ransora_devtrace_l3_test`
 * inside P2.5 seed-idempotency integration tests).
 */
export async function seedBaselineDataWithClient(
  client: Queryable,
  options: { readonly passwordHash?: string; readonly databaseName?: string } = {},
): Promise<SeedRunSummary> {
  const effectivePasswordHash =
    options.passwordHash ?? (await hashPassword(resolveLocalSeedPassword()));

  let usersInserted = 0;
  let usersSkipped = 0;
  let projectsInserted = 0;
  let projectsSkipped = 0;
  let membershipsInserted = 0;
  let membershipsSkipped = 0;
  let tasksInserted = 0;
  let tasksSkipped = 0;
  let notificationsInserted = 0;
  let notificationsSkipped = 0;

  const userIdByLowerEmail = new Map<string, number>();

  for (const userDef of BASELINE_USERS) {
    const normalizedEmail = userDef.email.toLowerCase();
    const existing = await client.query<{ id: number }>(
      'SELECT id FROM users WHERE LOWER(email) = LOWER($1) LIMIT 1;',
      [normalizedEmail],
    );

    const existingRow = existing.rows[0];
    if (existingRow) {
      userIdByLowerEmail.set(normalizedEmail, existingRow.id);
      usersSkipped += 1;
      continue;
    }

    const inserted = await client.query<{ id: number }>(
      `INSERT INTO users (name, email, password_hash, role, is_active)
       VALUES ($1, $2, $3, $4, TRUE)
       RETURNING id;`,
      [userDef.name, normalizedEmail, effectivePasswordHash, userDef.role],
    );

    const insertedRow = inserted.rows[0];
    if (!insertedRow) {
      throw new Error(`Failed to insert baseline user "${normalizedEmail}".`);
    }

    userIdByLowerEmail.set(normalizedEmail, insertedRow.id);
    usersInserted += 1;
  }

  const projectIdByKey = new Map<string, number>();

  for (const projectDef of BASELINE_PROJECTS) {
    const ownerId = userIdByLowerEmail.get(projectDef.ownerEmail.toLowerCase());
    if (ownerId === undefined) {
      throw new Error(`Unknown project owner email "${projectDef.ownerEmail}".`);
    }

    const key = projectKey(projectDef.ownerEmail, projectDef.name);
    const existingProject = await client.query<{ id: number }>(
      `SELECT id
       FROM projects
       WHERE owner_id = $1 AND LOWER(name) = LOWER($2)
       LIMIT 1;`,
      [ownerId, projectDef.name],
    );

    let projectId = existingProject.rows[0]?.id;
    if (projectId !== undefined) {
      projectsSkipped += 1;
      membershipsSkipped += 1; // Owner membership already exists for existing project
    } else {
      const insertedProject = await client.query<{ id: number }>(
        `INSERT INTO projects (owner_id, name, description, status)
         VALUES ($1, $2, $3, $4)
         RETURNING id;`,
        [ownerId, projectDef.name, projectDef.description, projectDef.status],
      );

      projectId = insertedProject.rows[0]?.id;
      if (projectId === undefined) {
        throw new Error(`Failed to insert baseline project "${projectDef.name}".`);
      }

      await client.query(
        `INSERT INTO project_members (project_id, user_id, role)
         VALUES ($1, $2, 'owner');`,
        [projectId, ownerId],
      );

      projectsInserted += 1;
      membershipsInserted += 1;
    }

    projectIdByKey.set(key, projectId);

    for (const memberDef of projectDef.members) {
      const memberUserId = userIdByLowerEmail.get(memberDef.userEmail.toLowerCase());
      if (memberUserId === undefined) {
        throw new Error(`Unknown project member email "${memberDef.userEmail}".`);
      }

      const existingMembership = await client.query<{ role: string }>(
        `SELECT role
         FROM project_members
         WHERE project_id = $1 AND user_id = $2
         LIMIT 1;`,
        [projectId, memberUserId],
      );

      if (existingMembership.rows[0]) {
        membershipsSkipped += 1;
        continue;
      }

      await client.query(
        `INSERT INTO project_members (project_id, user_id, role)
         VALUES ($1, $2, $3);`,
        [projectId, memberUserId, memberDef.role],
      );
      membershipsInserted += 1;
    }
  }

  const taskIdByProjectAndTitle = new Map<string, number>();

  for (const taskDef of BASELINE_TASKS) {
    const pKey = projectKey(taskDef.ownerEmail, taskDef.projectName);
    const projectId = projectIdByKey.get(pKey);
    if (projectId === undefined) {
      throw new Error(
        `Seed task "${taskDef.title}" references unknown project "${taskDef.projectName}".`,
      );
    }

    const createdById = userIdByLowerEmail.get(taskDef.createdByEmail.toLowerCase());
    if (createdById === undefined) {
      throw new Error(`Unknown task creator email "${taskDef.createdByEmail}".`);
    }

    const assigneeId =
      taskDef.assigneeEmail === null
        ? null
        : (userIdByLowerEmail.get(taskDef.assigneeEmail.toLowerCase()) ?? null);

    if (taskDef.assigneeEmail !== null && assigneeId === null) {
      throw new Error(`Unknown task assignee email "${taskDef.assigneeEmail}".`);
    }

    const existingTask = await client.query<{ id: number }>(
      `SELECT id
       FROM tasks
       WHERE project_id = $1 AND LOWER(title) = LOWER($2)
       LIMIT 1;`,
      [projectId, taskDef.title],
    );

    const existingTaskRow = existingTask.rows[0];
    if (existingTaskRow) {
      taskIdByProjectAndTitle.set(
        `${projectId}::${taskDef.title.toLowerCase()}`,
        existingTaskRow.id,
      );
      tasksSkipped += 1;
      continue;
    }

    const insertedTask = await client.query<{ id: number }>(
      `INSERT INTO tasks (project_id, created_by_id, assignee_id, title, description, status, priority, due_date)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
       RETURNING id;`,
      [
        projectId,
        createdById,
        assigneeId,
        taskDef.title,
        taskDef.description,
        taskDef.status,
        taskDef.priority,
        taskDef.dueDate,
      ],
    );

    const insertedTaskRow = insertedTask.rows[0];
    if (!insertedTaskRow) {
      throw new Error(`Failed to insert baseline task "${taskDef.title}".`);
    }

    taskIdByProjectAndTitle.set(
      `${projectId}::${taskDef.title.toLowerCase()}`,
      insertedTaskRow.id,
    );
    tasksInserted += 1;
  }

  for (const notifDef of BASELINE_NOTIFICATIONS) {
    const recipientId = userIdByLowerEmail.get(notifDef.recipientEmail.toLowerCase());
    const actorId = userIdByLowerEmail.get(notifDef.actorEmail.toLowerCase());
    const projectId = projectIdByKey.get(
      projectKey(notifDef.projectOwnerEmail, notifDef.projectName),
    );

    if (recipientId === undefined || actorId === undefined || projectId === undefined) {
      throw new Error(`Invalid notification baseline mapping for "${notifDef.message}".`);
    }

    const taskId =
      notifDef.taskTitle === null
        ? null
        : (taskIdByProjectAndTitle.get(
            `${projectId}::${notifDef.taskTitle.toLowerCase()}`,
          ) ?? null);

    if (notifDef.taskTitle !== null && taskId === null) {
      throw new Error(
        `Notification baseline references missing task "${notifDef.taskTitle}".`,
      );
    }

    const existingNotif = await client.query<{ id: number }>(
      `SELECT id
       FROM notifications
       WHERE recipient_id = $1 AND type = $2 AND message = $3
       LIMIT 1;`,
      [recipientId, notifDef.type, notifDef.message],
    );

    if (existingNotif.rows[0]) {
      notificationsSkipped += 1;
      continue;
    }

    await client.query(
      `INSERT INTO notifications (recipient_id, actor_id, project_id, task_id, type, message)
       VALUES ($1, $2, $3, $4, $5, $6);`,
      [recipientId, actorId, projectId, taskId, notifDef.type, notifDef.message],
    );
    notificationsInserted += 1;
  }

  return {
    databaseName: options.databaseName ?? 'verified',
    usersInserted,
    usersSkipped,
    projectsInserted,
    projectsSkipped,
    membershipsInserted,
    membershipsSkipped,
    tasksInserted,
    tasksSkipped,
    notificationsInserted,
    notificationsSkipped,
  };
}

/**
 * Verifies STRICTLY that the live PostgreSQL connection targets the Level 3
 * development database (`ransora_devtrace_l3`), never production, protected Level 1/2
 * DBs, or the test DB, then applies baseline seed data inside one atomic transaction.
 */
export async function seedDevelopmentDatabase(pool: SeedPool): Promise<SeedRunSummary> {
  const client = await pool.connect();

  try {
    const dbCheck = await client.query<{ current_db: string }>(
      'SELECT current_database() AS current_db;',
    );
    const currentDb = dbCheck.rows[0]?.current_db?.trim();

    if (!currentDb) {
      throw new DatabaseSafetyError(
        'Seed aborted: could not verify current_database() from PostgreSQL.',
      );
    }

    if (FORBIDDEN_PREVIOUS_DATABASES.has(currentDb.toLowerCase())) {
      throw new DatabaseSafetyError(
        `Seed aborted: database "${currentDb}" is protected.`,
      );
    }

    if (currentDb !== LEVEL3_DEV_DATABASE_NAME) {
      throw new DatabaseSafetyError(
        `Seed aborted: CLI development seeds may run ONLY against "${LEVEL3_DEV_DATABASE_NAME}", received "${currentDb}".`,
      );
    }

    const passwordHash = await hashPassword(resolveLocalSeedPassword());

    await client.query('BEGIN');
    try {
      const summary = await seedBaselineDataWithClient(client, {
        passwordHash,
        databaseName: currentDb,
      });
      await client.query('COMMIT');
      return summary;
    } catch (error) {
      try {
        await client.query('ROLLBACK');
      } catch {
        // Preserve original seed failure
      }
      throw error;
    }
  } finally {
    client.release();
  }
}

async function runCli(): Promise<void> {
  if (process.argv.some((arg) => arg.startsWith('--target=test'))) {
    throw new DatabaseSafetyError(
      'Development seeding CLI refuses --target=test. Automated tests manage ransora_devtrace_l3_test explicitly.',
    );
  }

  const env = loadServerEnv(process.env);
  if (env.nodeEnv !== 'development') {
    throw new DatabaseSafetyError(
      `Development seed CLI is forbidden in "${env.nodeEnv}" mode (allowed only in development).`,
    );
  }

  if (env.devDbTarget.databaseName !== LEVEL3_DEV_DATABASE_NAME) {
    throw new DatabaseSafetyError(
      `Seed CLI target "${env.devDbTarget.databaseName}" must equal "${LEVEL3_DEV_DATABASE_NAME}".`,
    );
  }

  const pool = createDatabasePool(env.databaseUrl, { max: 2 });
  try {
    console.log(
      `[db:seed] Seeding development baseline data into "${env.devDbTarget.databaseName}" (${env.devDbTarget.host}:${env.devDbTarget.port})...`,
    );
    const summary = await seedDevelopmentDatabase(pool);
    console.log(
      `[db:seed] Complete on "${summary.databaseName}": users (${summary.usersInserted} inserted, ${summary.usersSkipped} skipped), projects (${summary.projectsInserted} inserted, ${summary.projectsSkipped} skipped), memberships (${summary.membershipsInserted} inserted, ${summary.membershipsSkipped} skipped), tasks (${summary.tasksInserted} inserted, ${summary.tasksSkipped} skipped), notifications (${summary.notificationsInserted} inserted, ${summary.notificationsSkipped} skipped).`,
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
