import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  type AuthSessionPayload,
  formatGlobalRole,
  formatProjectRole,
  formatProjectStatus,
  formatTaskPriority,
  formatTaskStatus,
  GLOBAL_ROLES,
  isTaskStatus,
  PROJECT_ROLES,
  SENSITIVE_INTERNAL_USER_FIELDS,
  TASK_STATUS_LABELS,
  TASK_STATUS_OPTIONS,
  TASK_STATUSES,
  type UserPublic,
  type UserSummary,
  validateCreateTask,
  validatePatchTask,
  validateTaskQuery,
} from '@ransora/shared';

void describe('Level 3 shared contracts — status compatibility & DTO separation', () => {
  void it('preserves canonical "done" <-> UI "Completed" mapping across status contracts', () => {
    assert.deepEqual(TASK_STATUSES, ['todo', 'in-progress', 'in-review', 'done']);
    assert.equal(TASK_STATUS_LABELS.done, 'Completed');
    assert.equal(formatTaskStatus('done'), 'Completed');
    assert.equal(formatTaskPriority('high'), 'High');
    assert.equal(formatProjectStatus('active'), 'Active');

    assert.deepEqual(TASK_STATUS_OPTIONS, [
      { value: 'todo', label: 'To Do' },
      { value: 'in-progress', label: 'In Progress' },
      { value: 'in-review', label: 'In Review' },
      { value: 'done', label: 'Completed' },
    ]);

    assert.equal(isTaskStatus('done'), true);
    assert.equal(isTaskStatus('Completed'), false);
    assert.equal(
      validateCreateTask({ projectId: 1, title: 'Ship Level 3', status: 'done' }).valid,
      true,
    );
    assert.equal(
      validateCreateTask({ projectId: 1, title: 'Ship Level 3', status: 'Completed' })
        .valid,
      false,
    );
    assert.equal(validatePatchTask({ status: 'Completed' }).valid, false);
    assert.equal(validateTaskQuery({ status: 'completed' }).valid, false);
  });

  void it('defines approved global and project role hierarchies cleanly', () => {
    assert.deepEqual(GLOBAL_ROLES, ['admin', 'member']);
    assert.deepEqual(PROJECT_ROLES, ['owner', 'editor', 'viewer']);
    assert.equal(formatGlobalRole('admin'), 'Admin');
    assert.equal(formatProjectRole('editor'), 'Editor');
  });

  void it('separates public User/Auth DTOs from sensitive internal password/token fields', () => {
    const publicUser: UserPublic = {
      id: 1,
      name: 'Nwokoma Ransom Chidubem',
      email: 'ransom@example.com',
      role: 'admin',
      isActive: true,
      createdAt: '2026-12-21T00:00:00.000Z',
      updatedAt: '2026-12-21T00:00:00.000Z',
    };

    const userSummary: UserSummary = {
      id: 1,
      name: publicUser.name,
      email: publicUser.email,
    };

    const sessionPayload: AuthSessionPayload = {
      accessToken: 'jwt-header.jwt-payload.jwt-signature',
      tokenType: 'Bearer',
      expiresInSeconds: 900,
      user: publicUser,
    };

    for (const sensitiveField of SENSITIVE_INTERNAL_USER_FIELDS) {
      assert.equal(sensitiveField in publicUser, false);
      assert.equal(sensitiveField in userSummary, false);
      assert.equal(sensitiveField in sessionPayload, false);
    }
  });
});
