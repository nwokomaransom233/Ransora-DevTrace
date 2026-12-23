import assert from 'node:assert/strict';
import { Writable } from 'node:stream';
import { after, before, beforeEach, describe, it } from 'node:test';

import { SENSITIVE_INTERNAL_USER_FIELDS, type UserPublic } from '@ransora/shared';

import { AppError } from '../../server/src/errors/AppError.ts';
import { createAuditLogger } from '../../server/src/logging/auditLogger.ts';
import { createAppLogger } from '../../server/src/logging/logger.ts';
import {
  createNotificationRepository,
  createProjectMemberRepository,
  createProjectRepository,
  createRefreshTokenRepository,
  createTaskRepository,
  createUserRepository,
} from '../../server/src/repositories/index.ts';
import { hashPassword } from '../../server/src/security/passwordHash.ts';
import {
  createAdminGovernanceService,
  createNotificationService,
  createProjectMembershipService,
  createProjectOwnershipService,
  createProjectService,
  createTaskService,
  createUserService,
} from '../../server/src/services/index.ts';
import {
  type DevDatabaseSnapshot,
  readDevDatabaseSnapshot,
  resetVerifiedTestDatabaseTables,
  setupVerifiedTestDbContext,
  teardownTestDbContext,
  type TestDatabaseContext,
} from './helpers/testDbHarness.ts';

function assertNoInternalFields(obj: object): void {
  for (const field of SENSITIVE_INTERNAL_USER_FIELDS) {
    assert.equal(field in obj, false, `Unexpected exposed sensitive field "${field}"`);
  }
}

function buildServices(ctx: TestDatabaseContext) {
  const chunks: string[] = [];
  const sink = new Writable({
    write(chunk: Buffer | string, _enc, cb) {
      chunks.push(typeof chunk === 'string' ? chunk : chunk.toString('utf8'));
      cb();
    },
  });
  const logger = createAppLogger({ level: 'info', stream: sink });
  const auditLogger = createAuditLogger(logger);

  const userRepository = createUserRepository(() => ctx.prisma);
  const refreshTokenRepository = createRefreshTokenRepository(() => ctx.prisma);
  const projectRepository = createProjectRepository(() => ctx.prisma);
  const projectMemberRepository = createProjectMemberRepository(() => ctx.prisma);
  const taskRepository = createTaskRepository(() => ctx.prisma);
  const notificationRepository = createNotificationRepository(() => ctx.prisma);

  const projectService = createProjectService({
    projectRepository,
    projectMemberRepository,
    userRepository,
    resolvePrisma: () => ctx.prisma,
  });

  const projectMembershipService = createProjectMembershipService({
    projectRepository,
    projectMemberRepository,
    userRepository,
    notificationRepository,
    resolvePrisma: () => ctx.prisma,
  });

  const projectOwnershipService = createProjectOwnershipService({
    projectRepository,
    projectMemberRepository,
    userRepository,
    notificationRepository,
    resolvePrisma: () => ctx.prisma,
  });

  const taskService = createTaskService({
    taskRepository,
    projectRepository,
    projectMemberRepository,
    userRepository,
    notificationRepository,
    resolvePrisma: () => ctx.prisma,
  });

  const notificationService = createNotificationService({
    notificationRepository,
    userRepository,
  });

  const userService = createUserService({
    userRepository,
  });

  const adminGovernanceService = createAdminGovernanceService({
    userRepository,
    auditLogger,
  });

  return {
    userRepository,
    refreshTokenRepository,
    projectService,
    projectMembershipService,
    projectOwnershipService,
    taskService,
    notificationService,
    userService,
    adminGovernanceService,
    getAuditLines: () =>
      chunks
        .join('')
        .split('\n')
        .map((line) => line.trim())
        .filter((line) => line.length > 0)
        .map((line) => JSON.parse(line) as Record<string, unknown>),
  };
}

void describe('Phase P3.5 PostgreSQL Integration — Projects, Memberships, Tasks, Ownership Transfer, Notifications & Admin Governance', () => {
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

  void it('enforces Project CRUD, per-owner unique names, search, delete restriction, and blocks non-member global admins & super_admin', async () => {
    const svc = buildServices(ctx);
    const pw = await hashPassword('ProjectSvc!2026');

    const superAdmin = await svc.userRepository.createBootstrapSuperAdmin({
      name: 'Root Super Admin',
      email: 'root@devtrace.local',
      passwordHash: pw,
    });
    const globalAdmin = await svc.userRepository.createUser({
      name: 'Global Admin',
      email: 'admin@devtrace.local',
      passwordHash: pw,
      role: 'admin',
    });
    const alice = await svc.userRepository.createUser({
      name: 'Alice Owner',
      email: 'alice@devtrace.local',
      passwordHash: pw,
      role: 'member',
    });
    const bob = await svc.userRepository.createUser({
      name: 'Bob Owner',
      email: 'bob@devtrace.local',
      passwordHash: pw,
      role: 'member',
    });

    // Creator becomes project owner
    const aliceProj = await svc.projectService.createProject(alice, {
      name: 'Atlas Platform',
      description: 'Core engineering workspace',
      status: 'active',
    });
    assert.equal(aliceProj.ownerId, alice.id);
    assert.equal(aliceProj.currentUserRole, 'owner');
    assert.equal(aliceProj.memberCount, 1);
    assertNoInternalFields(aliceProj);

    // Same owner case-insensitive duplicate rejected; different owner allowed
    await assert.rejects(
      () =>
        svc.projectService.createProject(alice, {
          name: 'atlas platform',
          description: 'Dup',
          status: 'active',
        }),
      (err: unknown) =>
        'code' in (err as object) ||
        (err instanceof Error && err.message.includes('Unique')),
    );

    const bobProj = await svc.projectService.createProject(bob, {
      name: 'Atlas Platform',
      description: 'Bob independent project',
      status: 'completed',
    });
    assert.equal(bobProj.ownerId, bob.id);

    // Global admin and super_admin have zero implicit access to projects they are not members of
    for (const outsider of [globalAdmin, superAdmin, bob]) {
      const visible = await svc.projectService.listProjects(outsider);
      assert.equal(
        visible.some((p) => p.id === aliceProj.id),
        false,
      );

      await assert.rejects(
        () => svc.projectService.getProjectById(outsider, aliceProj.id),
        (err: unknown) =>
          err instanceof AppError && err.statusCode === 403 && err.code === 'FORBIDDEN',
      );
      await assert.rejects(
        () =>
          svc.projectService.updateProject(outsider, aliceProj.id, {
            name: 'Unauthorized Rename',
          }),
        (err: unknown) =>
          err instanceof AppError && err.statusCode === 403 && err.code === 'FORBIDDEN',
      );
      await assert.rejects(
        () => svc.projectService.deleteProject(outsider, aliceProj.id),
        (err: unknown) =>
          err instanceof AppError && err.statusCode === 403 && err.code === 'FORBIDDEN',
      );
    }

    // Search & filter projects cleanly scoped to actor
    const aliceSecond = await svc.projectService.createProject(alice, {
      name: 'Telemetry Engine',
      description: 'Archived collector',
      status: 'archived',
    });
    const searched = await svc.projectService.searchProjects(alice, 'telemetry', {
      status: 'archived',
    });
    assert.deepEqual(
      searched.map((p) => p.id),
      [aliceSecond.id],
    );

    // Add a task -> deleting project is blocked with 409 PROJECT_HAS_TASKS leaving project intact
    const blockingTask = await svc.taskService.createTask(alice, {
      projectId: aliceProj.id,
      title: 'Prevent premature project deletion',
      description: '',
      status: 'todo',
      priority: 'medium',
      assigneeId: null,
      dueDate: null,
    });

    await assert.rejects(
      () => svc.projectService.deleteProject(alice, aliceProj.id),
      (err: unknown) =>
        err instanceof AppError &&
        err.statusCode === 409 &&
        err.code === 'PROJECT_HAS_TASKS',
    );
    assert.equal(
      (await svc.projectService.getProjectById(alice, aliceProj.id)).id,
      aliceProj.id,
    );

    // Removing the task allows deletion by owner
    await svc.taskService.deleteTask(alice, blockingTask.id);
    const deletedRes = await svc.projectService.deleteProject(alice, aliceProj.id);
    assert.deepEqual(deletedRes, { deleted: true, projectId: aliceProj.id });
    await assert.rejects(
      () => svc.projectService.getProjectById(alice, aliceProj.id),
      (err: unknown) =>
        err instanceof AppError &&
        err.statusCode === 404 &&
        err.code === 'PROJECT_NOT_FOUND',
    );
  });

  void it('enforces Project Membership governance, disabled/missing target validation, and atomic task unassignment on removal', async () => {
    const svc = buildServices(ctx);
    const pw = await hashPassword('MemberSvc!2026');

    const owner = await svc.userRepository.createUser({
      name: 'Owner',
      email: 'owner.mem@devtrace.local',
      passwordHash: pw,
    });
    const editor = await svc.userRepository.createUser({
      name: 'Editor',
      email: 'editor.mem@devtrace.local',
      passwordHash: pw,
    });
    const viewer = await svc.userRepository.createUser({
      name: 'Viewer',
      email: 'viewer.mem@devtrace.local',
      passwordHash: pw,
    });
    const disabledUser = await svc.userRepository.createUser({
      name: 'Disabled User',
      email: 'disabled.mem@devtrace.local',
      passwordHash: pw,
      isActive: false,
    });

    const project = await svc.projectService.createProject(owner, {
      name: 'Membership Project',
      description: '',
      status: 'active',
    });

    // Reject missing/disabled collaborator targets
    await assert.rejects(
      () =>
        svc.projectMembershipService.addMember(owner, project.id, {
          userId: 99999,
          role: 'editor',
        }),
      (err: unknown) =>
        err instanceof AppError &&
        err.statusCode === 404 &&
        err.code === 'USER_NOT_FOUND',
    );
    await assert.rejects(
      () =>
        svc.projectMembershipService.addMember(owner, project.id, {
          userId: disabledUser.id,
          role: 'viewer',
        }),
      (err: unknown) =>
        err instanceof AppError &&
        err.statusCode === 400 &&
        err.code === 'VALIDATION_ERROR',
    );

    // Owner adds editor & viewer
    const addedEditor = await svc.projectMembershipService.addMember(owner, project.id, {
      userId: editor.id,
      role: 'editor',
    });
    const addedViewer = await svc.projectMembershipService.addMember(owner, project.id, {
      userId: viewer.id,
      role: 'viewer',
    });
    assert.equal(addedEditor.role, 'editor');
    assert.equal(addedViewer.role, 'viewer');

    // Duplicate member rejected
    await assert.rejects(
      () =>
        svc.projectMembershipService.addMember(owner, project.id, {
          userId: editor.id,
          role: 'viewer',
        }),
      (err: unknown) =>
        err instanceof AppError &&
        err.statusCode === 409 &&
        err.code === 'MEMBER_ALREADY_EXISTS',
    );

    // Editor and Viewer cannot add, promote, or remove members
    for (const nonOwner of [editor, viewer]) {
      await assert.rejects(
        () =>
          svc.projectMembershipService.addMember(nonOwner, project.id, {
            userId: owner.id,
            role: 'viewer',
          }),
        (err: unknown) => err instanceof AppError && err.statusCode === 403,
      );
      await assert.rejects(
        () =>
          svc.projectMembershipService.updateMemberRole(nonOwner, project.id, viewer.id, {
            role: 'editor',
          }),
        (err: unknown) => err instanceof AppError && err.statusCode === 403,
      );
      await assert.rejects(
        () => svc.projectMembershipService.removeMember(nonOwner, project.id, viewer.id),
        (err: unknown) => err instanceof AppError && err.statusCode === 403,
      );
    }

    // Owner cannot downgrade or remove themselves via membership endpoints
    await assert.rejects(
      () =>
        svc.projectMembershipService.updateMemberRole(owner, project.id, owner.id, {
          role: 'editor',
        }),
      (err: unknown) =>
        err instanceof AppError &&
        err.statusCode === 409 &&
        err.code === 'OWNER_ROLE_IMMUTABLE',
    );
    await assert.rejects(
      () => svc.projectMembershipService.removeMember(owner, project.id, owner.id),
      (err: unknown) =>
        err instanceof AppError &&
        err.statusCode === 409 &&
        err.code === 'OWNER_ROLE_IMMUTABLE',
    );

    // Permissions summary
    const viewerSummary = await svc.projectMembershipService.getMyMembership(
      viewer,
      project.id,
    );
    assert.equal(viewerSummary.role, 'viewer');
    assert.equal(viewerSummary.permissions.canEditTasks, false);

    // Assign a task to editor, then remove editor -> task remains in project with assigneeId=null
    const assignedTask = await svc.taskService.createTask(owner, {
      projectId: project.id,
      title: 'Verify member departure unassignment',
      description: '',
      status: 'in-progress',
      priority: 'high',
      assigneeId: editor.id,
      dueDate: '2026-06-15',
    });

    // Update role & notify first
    const demoted = await svc.projectMembershipService.updateMemberRole(
      owner,
      project.id,
      editor.id,
      { role: 'viewer' },
    );
    assert.equal(demoted.role, 'viewer');

    const editorNotifs = await svc.notificationService.listNotifications(editor);
    assert.equal(
      editorNotifs.items.some((n) => n.type === 'project_member_added'),
      true,
    );
    assert.equal(
      editorNotifs.items.some((n) => n.type === 'project_role_updated'),
      true,
    );

    const removed = await svc.projectMembershipService.removeMember(
      owner,
      project.id,
      editor.id,
    );
    assert.deepEqual(removed, {
      projectId: project.id,
      userId: editor.id,
      removed: true,
    });

    const taskAfterRemoval = await svc.taskService.getTaskById(owner, assignedTask.id);
    assert.equal(taskAfterRemoval.assigneeId, null);
    assert.equal(taskAfterRemoval.assigneeName, null);
  });

  void it('executes atomic Ownership Transfers, rejects ineligible/conflicting transfers, and serializes concurrent ownership transfers cleanly', async () => {
    const svc = buildServices(ctx);
    const pw = await hashPassword('TransferSvc!2026');

    const ownerA = await svc.userRepository.createUser({
      name: 'Owner Alpha',
      email: 'alpha@devtrace.local',
      passwordHash: pw,
    });
    const memberB = await svc.userRepository.createUser({
      name: 'Member Bravo',
      email: 'bravo@devtrace.local',
      passwordHash: pw,
    });
    const memberC = await svc.userRepository.createUser({
      name: 'Member Charlie',
      email: 'charlie@devtrace.local',
      passwordHash: pw,
    });
    const outsider = await svc.userRepository.createUser({
      name: 'Outsider Global Admin',
      email: 'admin.out@devtrace.local',
      passwordHash: pw,
      role: 'admin',
    });
    const disabledMember = await svc.userRepository.createUser({
      name: 'Disabled Collab',
      email: 'disabled.collab@devtrace.local',
      passwordHash: pw,
    });

    const project = await svc.projectService.createProject(ownerA, {
      name: 'Shared Ownership Workspace',
      description: '',
      status: 'active',
    });
    await svc.projectMembershipService.addMember(ownerA, project.id, {
      userId: memberB.id,
      role: 'editor',
    });
    await svc.projectMembershipService.addMember(ownerA, project.id, {
      userId: memberC.id,
      role: 'viewer',
    });
    await svc.projectMembershipService.addMember(ownerA, project.id, {
      userId: disabledMember.id,
      role: 'editor',
    });
    await svc.userRepository.updateAdminUserFields(disabledMember.id, {
      isActive: false,
    });

    // Reject self, non-member, disabled member, and unauthorized non-owner initiators
    await assert.rejects(
      () =>
        svc.projectOwnershipService.transferOwnership(ownerA, project.id, {
          newOwnerId: ownerA.id,
        }),
      (err: unknown) =>
        err instanceof AppError &&
        err.statusCode === 400 &&
        err.code === 'VALIDATION_ERROR',
    );
    await assert.rejects(
      () =>
        svc.projectOwnershipService.transferOwnership(ownerA, project.id, {
          newOwnerId: outsider.id,
        }),
      (err: unknown) =>
        err instanceof AppError &&
        err.statusCode === 400 &&
        err.code === 'VALIDATION_ERROR',
    );
    await assert.rejects(
      () =>
        svc.projectOwnershipService.transferOwnership(ownerA, project.id, {
          newOwnerId: disabledMember.id,
        }),
      (err: unknown) =>
        err instanceof AppError &&
        err.statusCode === 400 &&
        err.code === 'VALIDATION_ERROR',
    );
    await assert.rejects(
      () =>
        svc.projectOwnershipService.transferOwnership(outsider, project.id, {
          newOwnerId: memberB.id,
        }),
      (err: unknown) => err instanceof AppError && err.statusCode === 403,
    );
    await assert.rejects(
      () =>
        svc.projectOwnershipService.transferOwnership(memberB, project.id, {
          newOwnerId: memberB.id,
        }),
      (err: unknown) => err instanceof AppError && err.statusCode === 403,
    );

    // Failed transfer due to destination already owning same case-insensitive project name leaves original ownership intact
    await svc.projectService.createProject(memberB, {
      name: 'shared ownership workspace',
      description: 'Conflict',
      status: 'active',
    });
    await assert.rejects(() =>
      svc.projectOwnershipService.transferOwnership(ownerA, project.id, {
        newOwnerId: memberB.id,
      }),
    );
    assert.equal(
      (await svc.projectService.getProjectById(ownerA, project.id)).ownerId,
      ownerA.id,
    );

    // Concurrent ownership transfers (ownerA -> memberC vs ownerA -> memberB with conflict-free project name)
    const cleanProject = await svc.projectService.createProject(ownerA, {
      name: 'Clean Race Project',
      description: '',
      status: 'active',
    });
    await svc.projectMembershipService.addMember(ownerA, cleanProject.id, {
      userId: memberB.id,
      role: 'editor',
    });
    await svc.projectMembershipService.addMember(ownerA, cleanProject.id, {
      userId: memberC.id,
      role: 'editor',
    });

    const [t1, t2] = await Promise.allSettled([
      svc.projectOwnershipService.transferOwnership(ownerA, cleanProject.id, {
        newOwnerId: memberB.id,
      }),
      svc.projectOwnershipService.transferOwnership(ownerA, cleanProject.id, {
        newOwnerId: memberC.id,
      }),
    ]);

    const succeeded = [t1, t2].filter((r) => r.status === 'fulfilled');
    const failed = [t1, t2].filter((r) => r.status === 'rejected');
    assert.equal(succeeded.length, 1);
    assert.equal(failed.length, 1);
    assert.ok(
      failed[0]?.reason instanceof AppError && failed[0].reason.statusCode === 403,
    );

    const newOwnerId =
      succeeded[0]?.status === 'fulfilled' ? succeeded[0].value.ownerId : 0;
    assert.ok(newOwnerId === memberB.id || newOwnerId === memberC.id);

    // Outgoing owner lost owner privileges immediately (demoted to editor)
    await assert.rejects(
      () =>
        svc.projectService.updateProject(ownerA, cleanProject.id, {
          description: 'Old owner denied',
        }),
      (err: unknown) => err instanceof AppError && err.statusCode === 403,
    );
    const membershipAfter = await svc.projectMembershipService.getMyMembership(
      ownerA,
      cleanProject.id,
    );
    assert.equal(membershipAfter.role, 'editor');
    assert.equal(membershipAfter.permissions.canManageProject, false);
  });

  void it('enforces Task RBAC, viewer read-only limits, relational assignees, cross-project move permissions, FTS GIN search, and recipient-only notifications', async () => {
    const svc = buildServices(ctx);
    const pw = await hashPassword('TaskSvc!2026');

    const owner = await svc.userRepository.createUser({
      name: 'Owner User',
      email: 'task.owner@devtrace.local',
      passwordHash: pw,
    });
    const editor = await svc.userRepository.createUser({
      name: 'Editor User',
      email: 'task.editor@devtrace.local',
      passwordHash: pw,
    });
    const viewer = await svc.userRepository.createUser({
      name: 'Viewer User',
      email: 'task.viewer@devtrace.local',
      passwordHash: pw,
    });
    const outsiderAdmin = await svc.userRepository.createUser({
      name: 'Global Admin Outsider',
      email: 'task.admin@devtrace.local',
      passwordHash: pw,
      role: 'admin',
    });

    const sourceProject = await svc.projectService.createProject(owner, {
      name: 'Source Project',
      description: '',
      status: 'active',
    });
    const destProject = await svc.projectService.createProject(owner, {
      name: 'Destination Project',
      description: '',
      status: 'active',
    });

    await svc.projectMembershipService.addMember(owner, sourceProject.id, {
      userId: editor.id,
      role: 'editor',
    });
    await svc.projectMembershipService.addMember(owner, sourceProject.id, {
      userId: viewer.id,
      role: 'viewer',
    });
    // NOTE: editor is NOT added to destProject initially, nor is viewer!

    // Viewer cannot create tasks
    await assert.rejects(
      () =>
        svc.taskService.createTask(viewer, {
          projectId: sourceProject.id,
          title: 'Viewer Forbidden Create',
          description: '',
          status: 'todo',
          priority: 'medium',
          assigneeId: null,
          dueDate: null,
        }),
      (err: unknown) => err instanceof AppError && err.statusCode === 403,
    );

    // Non-member outsiderAdmin cannot create or list scoped tasks
    await assert.rejects(
      () => svc.taskService.listTasks(outsiderAdmin, { projectId: sourceProject.id }),
      (err: unknown) => err instanceof AppError && err.statusCode === 403,
    );
    await assert.rejects(
      () =>
        svc.taskService.getTaskSummary(outsiderAdmin, { projectId: sourceProject.id }),
      (err: unknown) => err instanceof AppError && err.statusCode === 403,
    );

    // Non-member assignee rejected
    await assert.rejects(
      () =>
        svc.taskService.createTask(owner, {
          projectId: sourceProject.id,
          title: 'Bad Assignee',
          description: '',
          status: 'todo',
          priority: 'low',
          assigneeId: outsiderAdmin.id,
          dueDate: null,
        }),
      (err: unknown) =>
        err instanceof AppError &&
        err.statusCode === 400 &&
        err.code === 'VALIDATION_ERROR',
    );

    // Editor creates assigned task -> viewer reads cleanly -> notifications persisted strictly for assignee
    const created = await svc.taskService.createTask(editor, {
      projectId: sourceProject.id,
      title: 'Implement PostgreSQL authentication search index',
      description: 'Use built-in to_tsvector GIN indexing cleanly.',
      status: 'todo',
      priority: 'high',
      assigneeId: viewer.id,
      dueDate: '2026-08-20',
    });
    assert.equal(created.assigneeId, viewer.id);
    assert.equal(created.assigneeName, 'Viewer User');
    assert.equal(created.dueDate, '2026-08-20');

    // Viewer can read & search, cannot update/status-change/assign/delete
    assert.equal((await svc.taskService.getTaskById(viewer, created.id)).id, created.id);
    await assert.rejects(
      () => svc.taskService.changeTaskStatus(viewer, created.id, 'done'),
      (err: unknown) => err instanceof AppError && err.statusCode === 403,
    );
    await assert.rejects(
      () => svc.taskService.assignTask(viewer, created.id, null),
      (err: unknown) => err instanceof AppError && err.statusCode === 403,
    );
    await assert.rejects(
      () => svc.taskService.deleteTask(viewer, created.id),
      (err: unknown) => err instanceof AppError && err.statusCode === 403,
    );

    // PostgreSQL FTS search works on stemmed token and returns empty on punctuation-only
    const ftsFound = await svc.taskService.searchTasks(viewer, 'authenticating', {
      projectId: sourceProject.id,
    });
    assert.equal(ftsFound.items.length, 1);
    const punctEmpty = await svc.taskService.searchTasks(viewer, '!!! ???', {
      projectId: sourceProject.id,
    });
    assert.equal(punctEmpty.items.length, 0);

    // Cross-project move denied when caller lacks edit permissions in destination project
    await assert.rejects(
      () => svc.taskService.updateTask(editor, created.id, { projectId: destProject.id }),
      (err: unknown) => err instanceof AppError && err.statusCode === 403,
    );

    // Even when caller IS editor in both, moving while assigneeId is NOT member of destProject fails cleanly
    await svc.projectMembershipService.addMember(owner, destProject.id, {
      userId: editor.id,
      role: 'editor',
    });
    await assert.rejects(
      () => svc.taskService.updateTask(editor, created.id, { projectId: destProject.id }),
      (err: unknown) =>
        err instanceof AppError &&
        err.statusCode === 400 &&
        err.code === 'VALIDATION_ERROR',
    );

    // Moving while reassigning to editor (member of destProject) succeeds atomically!
    const moved = await svc.taskService.replaceTask(editor, created.id, {
      projectId: destProject.id,
      title: 'Moved to Destination Board',
      description: created.description,
      status: 'done',
      priority: 'medium',
      assigneeId: editor.id,
      dueDate: '2026-08-25',
    });
    assert.equal(moved.projectId, destProject.id);
    assert.equal(moved.assigneeId, editor.id);
    assert.equal(moved.status, 'done');

    // Recipient-scoped notifications: outsiderAdmin / owner CANNOT read or mark viewer's inbox
    const viewerInbox = await svc.notificationService.listNotifications(viewer);
    assert.ok(viewerInbox.items.length >= 2);
    const viewerNotifId = viewerInbox.items[0]?.id as number;

    for (const otherUser of [owner, outsiderAdmin, editor]) {
      await assert.rejects(
        () => svc.notificationService.getNotificationById(otherUser, viewerNotifId),
        (err: unknown) =>
          err instanceof AppError && err.statusCode === 403 && err.code === 'FORBIDDEN',
      );
      await assert.rejects(
        () => svc.notificationService.markAsRead(otherUser, viewerNotifId),
        (err: unknown) =>
          err instanceof AppError && err.statusCode === 403 && err.code === 'FORBIDDEN',
      );
    }

    const readOne = await svc.notificationService.markAsRead(viewer, viewerNotifId);
    assert.ok(readOne.readAt !== null);

    // Mark all for owner does not modify viewer unread count
    await svc.notificationService.markAllAsRead(owner);
    const viewerUnread = await svc.notificationService.getUnreadCount(viewer);
    assert.ok(viewerUnread.unreadCount >= 1);

    const markAllViewer = await svc.notificationService.markAllAsRead(viewer);
    assert.equal(markAllViewer.updatedCount, viewerUnread.unreadCount);
    assert.equal((await svc.notificationService.getUnreadCount(viewer)).unreadCount, 0);
  });

  void it('enforces P3.5 admin governance separation, user directory search sanitization, and rejects disabled/deleted actors', async () => {
    const svc = buildServices(ctx);
    const pw = await hashPassword('GovSvc!2026');

    const superAdmin = await svc.userRepository.createBootstrapSuperAdmin({
      name: 'Super Root',
      email: 'super.root@devtrace.local',
      passwordHash: pw,
    });
    const adminUser = await svc.userRepository.createUser({
      name: 'Admin User',
      email: 'admin.gov@devtrace.local',
      passwordHash: pw,
      role: 'admin',
    });
    const memberUser = await svc.userRepository.createUser({
      name: 'Member User',
      email: 'member.gov@devtrace.local',
      passwordHash: pw,
      role: 'member',
    });

    const reqCtx = {
      requestId: 'int-gov-1',
      ipAddress: '127.0.0.1',
      userAgent: 'Int/1.0',
    };

    // Ordinary admin cannot promote member or demote peer
    await assert.rejects(
      () =>
        svc.adminGovernanceService.updateUserRole(
          adminUser,
          memberUser.id,
          { role: 'admin' },
          reqCtx,
        ),
      (err: unknown) => err instanceof AppError && err.statusCode === 403,
    );

    // Ordinary admin can deactivate member, atomically revoking sessions, but CANNOT touch admin/super_admin/self
    await svc.refreshTokenRepository.createRootToken({
      userId: memberUser.id,
      tokenHash: 'a'.repeat(64),
      expiresAt: new Date(Date.now() + 86_400_000),
    });

    await assert.rejects(
      () =>
        svc.adminGovernanceService.updateUserActiveStatus(
          adminUser,
          superAdmin.id,
          false,
          reqCtx,
        ),
      (err: unknown) => err instanceof AppError && err.statusCode === 403,
    );

    const disabledMember = await svc.adminGovernanceService.updateUserActiveStatus(
      adminUser,
      memberUser.id,
      false,
      reqCtx,
    );
    assert.equal(disabledMember.isActive, false);
    const revokedToken = await svc.refreshTokenRepository.findByTokenHash('a'.repeat(64));
    assert.ok(revokedToken && revokedToken.revokedAt !== null);

    // Disabled user cannot access services even if caller passes stale isActive=true DTO
    const staleDto = { ...memberUser, isActive: true } as UserPublic;
    await assert.rejects(
      () => svc.projectService.listProjects(staleDto),
      (err: unknown) => err instanceof AppError && err.code === 'ACCOUNT_DISABLED',
    );
    await assert.rejects(
      () => svc.userService.searchCollaborators(staleDto, { q: 'admin' }),
      (err: unknown) => err instanceof AppError && err.code === 'ACCOUNT_DISABLED',
    );

    // Active collaborator directory search excludes caller and disabled users, omits internal fields
    const matches = await svc.userService.searchCollaborators(adminUser, {
      q: 'devtrace.local',
    });
    assert.equal(
      matches.some((u) => u.id === adminUser.id),
      false,
    );
    assert.equal(
      matches.some((u) => u.id === memberUser.id),
      false,
    );
    assert.equal(
      matches.some((u) => u.id === superAdmin.id),
      true,
    );
    for (const entry of matches) {
      assertNoInternalFields(entry);
    }

    const auditEvents = svc.getAuditLines().filter((e) => e.audit === true);
    assert.ok(
      auditEvents.some(
        (e) => e.event === 'admin.user_status.update' && e.outcome === 'allowed',
      ),
    );
    assert.ok(
      auditEvents.some(
        (e) => e.event === 'admin.user_status.update' && e.outcome === 'denied',
      ),
    );
  });
});
