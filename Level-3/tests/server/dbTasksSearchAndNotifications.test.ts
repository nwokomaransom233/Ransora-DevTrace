import assert from 'node:assert/strict';
import { after, before, beforeEach, describe, it } from 'node:test';

import { buildFullTextSearchQuery, buildPaginationMeta } from '@ransora/shared';

import {
  isForeignKeyConstraintError,
  mapErrorToApiResponse,
} from '../../server/src/errors/AppError.ts';
import {
  createNotificationRepository,
  createProjectMemberRepository,
  createProjectRepository,
  createTaskRepository,
  createUserRepository,
} from '../../server/src/repositories/index.ts';
import { hashPassword } from '../../server/src/security/passwordHash.ts';
import {
  type DevDatabaseSnapshot,
  readDevDatabaseSnapshot,
  resetVerifiedTestDatabaseTables,
  setupVerifiedTestDbContext,
  teardownTestDbContext,
  type TestDatabaseContext,
} from './helpers/testDbHarness.ts';

void describe('Phase 2 DB Integration — Tasks, Composite Assignee FK, FTS GIN Search & Notification Ownership', () => {
  let ctx: TestDatabaseContext;
  let initialDevSnapshot: DevDatabaseSnapshot;

  before(async () => {
    ctx = await setupVerifiedTestDbContext();
    initialDevSnapshot = await readDevDatabaseSnapshot(ctx.devUrl);
  });

  beforeEach(async () => {
    await resetVerifiedTestDatabaseTables(ctx.testPool);
  });

  after(async () => {
    try {
      await resetVerifiedTestDatabaseTables(ctx.testPool);
      const afterDevSnapshot = await readDevDatabaseSnapshot(ctx.devUrl);
      assert.deepEqual(afterDevSnapshot, initialDevSnapshot);
    } finally {
      await teardownTestDbContext(ctx);
    }
  });

  void it('enforces composite task-assignee project membership FK, safe unassignment on member removal, UTC dueDate, and project delete RESTRICT', async () => {
    const userRepo = createUserRepository(() => ctx.prisma);
    const projectRepo = createProjectRepository(() => ctx.prisma);
    const memberRepo = createProjectMemberRepository(() => ctx.prisma);
    const taskRepo = createTaskRepository(() => ctx.prisma);
    const pw = await hashPassword('TaskTest!123');

    const owner = await userRepo.createUser({
      name: 'Owner User',
      email: 'owner.tasks@example.com',
      passwordHash: pw,
    });
    const member = await userRepo.createUser({
      name: 'Member Assignee',
      email: 'member.tasks@example.com',
      passwordHash: pw,
    });
    const outsider = await userRepo.createUser({
      name: 'Outsider User',
      email: 'outsider@example.com',
      passwordHash: pw,
    });

    const project1 = await projectRepo.createProjectWithOwner(owner.id, {
      name: 'Primary Board',
      description: 'Project 1',
      status: 'active',
    });
    const project2 = await projectRepo.createProjectWithOwner(owner.id, {
      name: 'Secondary Board',
      description: 'Project 2',
      status: 'active',
    });

    await memberRepo.addMember(project1.id, member.id, 'editor');
    await memberRepo.addMember(project2.id, member.id, 'editor');

    // Valid task assigned to member + exact UTC calendar date preservation
    const taskAssigned = await taskRepo.createTask(owner.id, {
      projectId: project1.id,
      title: 'Implement refresh token reuse revocation',
      description: 'Add family_id row locking.',
      status: 'in-progress',
      priority: 'high',
      assigneeId: member.id,
      dueDate: '2026-03-08',
    });
    assert.equal(taskAssigned.assigneeId, member.id);
    assert.equal(taskAssigned.assigneeName, 'Member Assignee');
    assert.equal(taskAssigned.createdByName, 'Owner User');
    assert.equal(taskAssigned.projectName, 'Primary Board');
    assert.equal(taskAssigned.dueDate, '2026-03-08');

    // Nullable unassigned task supported
    const taskUnassigned = await taskRepo.createTask(owner.id, {
      projectId: project1.id,
      title: 'Unassigned backlog item',
      description: '',
      status: 'todo',
      priority: 'low',
      assigneeId: null,
      dueDate: null,
    });
    assert.equal(taskUnassigned.assigneeId, null);
    assert.equal(taskUnassigned.assigneeName, null);

    // Task in project2 assigned to member (should stay assigned when member leaves project1!)
    const taskInProject2 = await taskRepo.createTask(owner.id, {
      projectId: project2.id,
      title: 'Cross-project control task',
      description: 'Verify scoped member removal.',
      status: 'todo',
      priority: 'medium',
      assigneeId: member.id,
      dueDate: null,
    });

    // A4.3: Reject assignment to non-member (fk_tasks_project_assignee -> 400 VALIDATION_ERROR)
    await assert.rejects(
      () =>
        taskRepo.createTask(owner.id, {
          projectId: project1.id,
          title: 'Invalid outsider assignment',
          description: '',
          status: 'todo',
          priority: 'medium',
          assigneeId: outsider.id,
          dueDate: null,
        }),
      (err: unknown) => {
        const mapped = mapErrorToApiResponse(err);
        return (
          isForeignKeyConstraintError(err) &&
          mapped.statusCode === 400 &&
          mapped.body.error.code === 'VALIDATION_ERROR'
        );
      },
    );

    // A4.3: Reject invalid projectId (404 PROJECT_NOT_FOUND) and invalid createdById (404 USER_NOT_FOUND)
    await assert.rejects(
      () =>
        taskRepo.createTask(owner.id, {
          projectId: 99999,
          title: 'Missing project task',
          description: '',
          status: 'todo',
          priority: 'medium',
          assigneeId: null,
          dueDate: null,
        }),
      (err: unknown) => {
        const mapped = mapErrorToApiResponse(err);
        return (
          isForeignKeyConstraintError(err) &&
          mapped.statusCode === 404 &&
          mapped.body.error.code === 'PROJECT_NOT_FOUND'
        );
      },
    );
    await assert.rejects(
      () =>
        taskRepo.createTask(99999, {
          projectId: project1.id,
          title: 'Missing creator task',
          description: '',
          status: 'todo',
          priority: 'medium',
          assigneeId: null,
          dueDate: null,
        }),
      (err: unknown) => {
        const mapped = mapErrorToApiResponse(err);
        return (
          isForeignKeyConstraintError(err) &&
          mapped.statusCode === 404 &&
          mapped.body.error.code === 'USER_NOT_FOUND'
        );
      },
    );

    // Reject invalid status / priority / short title
    await assert.rejects(
      () =>
        ctx.testPool.query(
          "INSERT INTO tasks (project_id, created_by_id, title, status, priority) VALUES ($1, $2, 'Valid title', 'completed', 'medium');",
          [project1.id, owner.id],
        ),
      { code: '23514' },
    );
    await assert.rejects(
      () =>
        ctx.testPool.query(
          "INSERT INTO tasks (project_id, created_by_id, title, status, priority) VALUES ($1, $2, 'Valid title', 'todo', 'urgent');",
          [project1.id, owner.id],
        ),
      { code: '23514' },
    );
    await assert.rejects(
      () =>
        ctx.testPool.query(
          "INSERT INTO tasks (project_id, created_by_id, title, status, priority) VALUES ($1, $2, 'ab', 'todo', 'low');",
          [project1.id, owner.id],
        ),
      { code: '23514' },
    );

    // Removing member from project1 MUST automatically set assignee_id = NULL ONLY on project1 tasks while preserving project_id!
    const removed = await memberRepo.removeMember(project1.id, member.id);
    assert.equal(removed, true);

    const refreshedP1Task = await taskRepo.findTaskByIdForUser(taskAssigned.id, owner.id);
    assert.ok(refreshedP1Task);
    assert.equal(refreshedP1Task.projectId, project1.id);
    assert.equal(refreshedP1Task.assigneeId, null);
    assert.equal(refreshedP1Task.assigneeName, null);

    // Task in project2 keeps its assignee because member is still in project2
    const refreshedP2Task = await taskRepo.findTaskByIdForUser(
      taskInProject2.id,
      owner.id,
    );
    assert.ok(refreshedP2Task);
    assert.equal(refreshedP2Task.assigneeId, member.id);

    // Deleting project1 while tasks exist is blocked by fk_tasks_project_id (409 PROJECT_HAS_TASKS)
    await assert.rejects(
      () => projectRepo.deleteProject(project1.id),
      (err: unknown) => {
        const mapped = mapErrorToApiResponse(err);
        return (
          isForeignKeyConstraintError(err) &&
          mapped.statusCode === 409 &&
          mapped.body.error.code === 'PROJECT_HAS_TASKS'
        );
      },
    );

    // Summary & Pagination checks
    const summary = await taskRepo.getTaskSummaryForUser(owner.id, {
      projectId: project1.id,
    });
    assert.deepEqual(summary, {
      total: 2,
      todo: 1,
      inProgress: 1,
      inReview: 0,
      done: 0,
    });

    const page1 = await taskRepo.listTasksForUser(owner.id, { limit: 2, page: 1 });
    assert.equal(page1.items.length, 2);
    assert.deepEqual(page1.meta, buildPaginationMeta(2, 3, 2, 0));
  });

  void it('uses idx_tasks_fts_gin for full-text tsquery search while keeping ILIKE substring search explicitly separated', async () => {
    const userRepo = createUserRepository(() => ctx.prisma);
    const projectRepo = createProjectRepository(() => ctx.prisma);
    const taskRepo = createTaskRepository(() => ctx.prisma);
    const pw = await hashPassword('SearchTest!123');

    const owner = await userRepo.createUser({
      name: 'Search Owner',
      email: 'search@example.com',
      passwordHash: pw,
    });
    const project = await projectRepo.createProjectWithOwner(owner.id, {
      name: 'Search Bench',
      description: '',
      status: 'active',
    });

    await taskRepo.createTask(owner.id, {
      projectId: project.id,
      title: 'Configure PostgreSQL fulltext search indexing',
      description: 'Add GIN tsvector index for engineering authentication workflows.',
      status: 'todo',
      priority: 'high',
      assigneeId: owner.id,
      dueDate: null,
    });

    // 1. Tokenized stemmed FTS query via GIN index matches stemmed word ("authenticate" -> matches "authentication")
    const parsedStemmed = buildFullTextSearchQuery('authenticate');
    assert.equal(parsedStemmed.primaryStrategy, 'fts_gin');
    const ftsMatches = await taskRepo.listTasksForUser(owner.id, {
      search: 'authenticate',
    });
    assert.equal(ftsMatches.items.length, 1);

    // 2. Verify PostgreSQL query planner utilizes `idx_tasks_fts_gin` when seqscan is discouraged
    const client = await ctx.testPool.connect();
    try {
      await client.query('BEGIN');
      await client.query('SET LOCAL enable_seqscan = off;');
      const planRes = await client.query<{ 'QUERY PLAN': string }>(
        `EXPLAIN SELECT id FROM tasks WHERE to_tsvector('english', COALESCE(title, '') || ' ' || COALESCE(description, '')) @@ to_tsquery('english', 'authenticat:*');`,
      );
      await client.query('COMMIT');
      const planText = planRes.rows.map((r) => r['QUERY PLAN']).join('\n');
      assert.match(planText, /idx_tasks_fts_gin/);
    } finally {
      client.release();
    }

    // 3. Explicit mid-word substring ('thentic') is NOT matched by token FTS, but IS matched by explicit ILIKE substring helper
    const ftsMidword = await taskRepo.listTasksForUser(owner.id, { search: 'thentic' });
    assert.equal(ftsMidword.items.length, 0);

    const ilikeMidword = await taskRepo.searchTasksByIlikeSubstringForUser(
      owner.id,
      'thentic',
    );
    assert.equal(ilikeMidword.length, 1);

    // 4. A4.2: Non-empty punctuation-only search queries producing no FTS tokens MUST return empty results & exact pagination meta
    for (const punctuationSearch of ['!!!', '---', '&|():', '***']) {
      const emptyResult = await taskRepo.listTasksForUser(owner.id, {
        search: punctuationSearch,
        limit: 10,
        page: 1,
      });
      assert.deepEqual(emptyResult.items, []);
      assert.deepEqual(emptyResult.meta, buildPaginationMeta(0, 0, 10, 0));
    }
  });

  void it('enforces notification ownership, task/project consistency, actor deletion SET NULL, and task deletion SET NULL (task_id)', async () => {
    const userRepo = createUserRepository(() => ctx.prisma);
    const projectRepo = createProjectRepository(() => ctx.prisma);
    const taskRepo = createTaskRepository(() => ctx.prisma);
    const notifRepo = createNotificationRepository(() => ctx.prisma);
    const pw = await hashPassword('NotifTest!123');

    const owner = await userRepo.createUser({
      name: 'Project Owner',
      email: 'owner.notif@example.com',
      passwordHash: pw,
    });
    const recipientA = await userRepo.createUser({
      name: 'Recipient A',
      email: 'recipa@example.com',
      passwordHash: pw,
    });
    const actorTemp = await userRepo.createUser({
      name: 'Transient Actor',
      email: 'actor.temp@example.com',
      passwordHash: pw,
    });

    const project1 = await projectRepo.createProjectWithOwner(owner.id, {
      name: 'Notif Project 1',
      description: '',
      status: 'active',
    });
    const project2 = await projectRepo.createProjectWithOwner(owner.id, {
      name: 'Notif Project 2',
      description: '',
      status: 'active',
    });

    const taskP1 = await taskRepo.createTask(owner.id, {
      projectId: project1.id,
      title: 'Notification tracked task',
      description: '',
      status: 'todo',
      priority: 'medium',
      assigneeId: null,
      dueDate: null,
    });

    const validNotif = await notifRepo.createNotification({
      recipientId: recipientA.id,
      actorId: actorTemp.id,
      projectId: project1.id,
      taskId: taskP1.id,
      type: 'task_updated',
      message: 'Transient Actor updated "Notification tracked task".',
    });
    assert.equal(validNotif.recipientId, recipientA.id);
    assert.equal(validNotif.actorName, 'Transient Actor');
    assert.equal(validNotif.projectId, project1.id);
    assert.equal(validNotif.taskId, taskP1.id);
    assert.equal(validNotif.readAt, null);

    // Invalid recipient rejected
    await assert.rejects(
      () =>
        notifRepo.createNotification({
          recipientId: 99999,
          actorId: owner.id,
          projectId: project1.id,
          taskId: taskP1.id,
          type: 'task_updated',
          message: 'Bad recipient',
        }),
      isForeignKeyConstraintError,
    );

    // Task/project consistency: rejecting task_id without project_id (CHECK constraint 23514)
    await assert.rejects(
      () =>
        notifRepo.createNotification({
          recipientId: recipientA.id,
          actorId: owner.id,
          projectId: null,
          taskId: taskP1.id,
          type: 'task_updated',
          message: 'Missing projectId for task',
        }),
      (err: unknown) => mapErrorToApiResponse(err).statusCode === 400,
    );

    // Task/project consistency: rejecting task from project1 paired with project2 (fk_notifications_project_task 23503/P2003)
    await assert.rejects(
      () =>
        notifRepo.createNotification({
          recipientId: recipientA.id,
          actorId: owner.id,
          projectId: project2.id,
          taskId: taskP1.id,
          type: 'task_updated',
          message: 'Mismatched project and task',
        }),
      isForeignKeyConstraintError,
    );

    // Cross-user isolation: owner cannot view or mark recipientA's notifications read
    const ownerList = await notifRepo.listForRecipient(owner.id);
    assert.equal(ownerList.items.length, 0);
    assert.equal(ownerList.unreadCount, 0);
    const crossRead = await notifRepo.markAsReadForRecipient(validNotif.id, owner.id);
    assert.equal(crossRead, null);
    assert.equal(await notifRepo.countUnreadForRecipient(recipientA.id), 1);

    // Deleting actor user sets actorId = NULL while retaining notification
    await ctx.testPool.query('DELETE FROM users WHERE id = $1;', [actorTemp.id]);
    const afterActorDelete = await notifRepo.listForRecipient(recipientA.id);
    assert.equal(afterActorDelete.items[0]?.actorId, null);
    assert.equal(afterActorDelete.items[0]?.actorName, null);

    // Deleting task sets ONLY taskId = NULL while keeping projectId intact!
    await taskRepo.deleteTask(taskP1.id);
    const afterTaskDelete = await notifRepo.listForRecipient(recipientA.id);
    assert.equal(afterTaskDelete.items[0]?.taskId, null);
    assert.equal(afterTaskDelete.items[0]?.projectId, project1.id);

    // Recipient marks own notification read
    const marked = await notifRepo.markAsReadForRecipient(validNotif.id, recipientA.id);
    assert.ok(marked?.readAt);
    assert.equal(await notifRepo.countUnreadForRecipient(recipientA.id), 0);
  });
});
