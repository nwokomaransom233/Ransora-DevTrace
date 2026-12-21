import assert from 'node:assert/strict';
import { after, before, beforeEach, describe, it } from 'node:test';

import { closePool } from '../../server/src/config/db.ts';
import { closePrismaClient, getPrismaClient } from '../../server/src/config/prisma.ts';
import {
  isForeignKeyConstraintError,
  isPrismaKnownErrorWithCode,
  isUniqueConstraintError,
} from '../../server/src/errors/AppError.ts';
import { createProjectRepository } from '../../server/src/repositories/projectRepository.ts';
import { createTaskRepository } from '../../server/src/repositories/taskRepository.ts';
import {
  captureDevDatabaseSnapshot,
  createDevDbReadOnlyPool,
  type DevDatabaseSnapshot,
  resetTestDatabaseWithSeed,
} from './testHelpers.ts';

describe('Prisma ORM Integration — Models, Relations, Error Codes & Repositories', () => {
  const previousNodeEnv = process.env.NODE_ENV;

  let devPool: ReturnType<typeof createDevDbReadOnlyPool>;
  let devSnapshotBefore: DevDatabaseSnapshot;

  const projectRepository = createProjectRepository();
  const taskRepository = createTaskRepository();

  before(async () => {
    process.env.NODE_ENV = 'test';
    devPool = createDevDbReadOnlyPool();
    devSnapshotBefore = await captureDevDatabaseSnapshot(devPool);
  });

  beforeEach(async () => {
    await resetTestDatabaseWithSeed();
  });

  after(async () => {
    try {
      if (devPool && devSnapshotBefore) {
        const devSnapshotAfter = await captureDevDatabaseSnapshot(devPool);
        assert.deepEqual(
          devSnapshotAfter,
          devSnapshotBefore,
          'Development database ransora_devtrace must never be modified by Prisma tests.',
        );
      }
    } finally {
      process.env.NODE_ENV = previousNodeEnv;
      await closePrismaClient();
      await closePool();
      if (devPool) {
        await devPool.end();
      }
    }
  });

  it('binds PrismaClient strictly to ransora_devtrace_test and queries Project <-> Task relations', async () => {
    const prisma = getPrismaClient();

    const dbProbe = await prisma.$queryRaw<Array<{ db_name: string }>>`
      SELECT current_database() AS db_name;
    `;
    assert.equal(dbProbe[0]?.db_name, 'ransora_devtrace_test');

    const projectsWithTasks = await prisma.project.findMany({
      include: {
        tasks: true,
        _count: { select: { tasks: true } },
      },
      orderBy: { id: 'asc' },
    });
    assert.equal(projectsWithTasks.length, 3);
    for (const proj of projectsWithTasks) {
      assert.equal(proj._count.tasks, 2);
      assert.equal(proj.tasks.length, 2);
    }
  });

  it('maps uq_projects_name_lower collisions to P2002 and ON DELETE RESTRICT to P2003', async () => {
    const prisma = getPrismaClient();

    // Case-insensitive duplicate against seeded project name
    await assert.rejects(
      () =>
        prisma.project.create({
          data: {
            name: 'ransora devtrace',
            description: 'Duplicate case-insensitive attempt',
            status: 'active',
          },
        }),
      (error: unknown) => {
        assert.equal(isPrismaKnownErrorWithCode(error, 'P2002'), true);
        assert.equal(isUniqueConstraintError(error), true);
        return true;
      },
    );

    const existingProject = await prisma.project.findFirst({
      where: { name: 'Ransora DevTrace' },
      include: { _count: { select: { tasks: true } } },
    });
    assert.ok(existingProject && existingProject._count.tasks > 0);

    // Deleting a project with associated tasks violates fk_tasks_project_id (ON DELETE RESTRICT)
    await assert.rejects(
      () =>
        prisma.project.delete({
          where: { id: existingProject.id },
        }),
      (error: unknown) => {
        assert.equal(isPrismaKnownErrorWithCode(error, 'P2003'), true);
        assert.equal(isForeignKeyConstraintError(error), true);
        return true;
      },
    );
  });

  it('preserves exact YYYY-MM-DD UTC dates and handles P2025 missing records as null/false', async () => {
    const projects = await projectRepository.listProjects();
    assert.equal(projects.length, 3);
    const targetProject = projects[0];
    assert.ok(targetProject);

    // Create task with explicit boundary date and verify round-trip without timezone shift
    const created = await taskRepository.createTask({
      projectId: targetProject.id,
      title: 'Verify Prisma DATE round-trip',
      description: 'Boundary check for @db.Date UTC semantics',
      status: 'todo',
      priority: 'high',
      assignee: 'Prisma Auditor',
      dueDate: '2026-01-01',
    });
    assert.equal(created.dueDate, '2026-01-01');
    assert.equal(created.projectName, targetProject.name);

    const fetched = await taskRepository.findTaskById(created.id);
    assert.equal(fetched?.dueDate, '2026-01-01');

    // Update clears dueDate cleanly and refreshes summary via Prisma groupBy
    const updated = await taskRepository.updateTask(created.id, {
      status: 'done',
      dueDate: null,
    });
    assert.equal(updated?.status, 'done');
    assert.equal(updated?.dueDate, null);

    const summary = await taskRepository.getTaskSummary({ projectId: targetProject.id });
    assert.equal(summary.total, 3);
    assert.equal(summary.done, 1);

    // Missing IDs produce null/false cleanly instead of leaking P2025
    assert.equal(
      await projectRepository.replaceProject(99999, {
        name: 'Missing Project',
        description: '',
        status: 'active',
      }),
      null,
    );
    assert.equal(await projectRepository.updateProject(99999, { status: 'archived' }), null);
    assert.equal(await projectRepository.deleteProject(99999), false);

    assert.equal(
      await taskRepository.replaceTask(99999, {
        projectId: targetProject.id,
        title: 'Missing Task',
        description: '',
        status: 'todo',
        priority: 'low',
        assignee: '',
        dueDate: null,
      }),
      null,
    );
    assert.equal(await taskRepository.updateTask(99999, { status: 'done' }), null);
    assert.equal(await taskRepository.deleteTask(99999), false);

    assert.equal(await taskRepository.deleteTask(created.id), true);
  });
});
