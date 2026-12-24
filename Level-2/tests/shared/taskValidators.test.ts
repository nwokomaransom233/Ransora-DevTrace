import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  TASK_ASSIGNEE_MAX_LENGTH,
  TASK_DESCRIPTION_MAX_LENGTH,
  TASK_SEARCH_MAX_LENGTH,
  TASK_TITLE_MAX_LENGTH,
  TASK_TITLE_MIN_LENGTH,
  validateCreateTask,
  validatePatchTask,
  validateReplaceTask,
  validateTaskQuery,
  validateTaskSummaryQuery,
} from '@ransora/shared';

describe('taskValidators — create, replace, patch & query validation', () => {
  it('validates minimal task payload, trims strings, and applies defaults', () => {
    const result = validateCreateTask({
      projectId: 1,
      title: '   Implement PostgreSQL task repository   ',
    });

    assert.equal(result.valid, true);
    if (result.valid) {
      assert.deepEqual(result.value, {
        projectId: 1,
        title: 'Implement PostgreSQL task repository',
        description: '',
        status: 'todo',
        priority: 'medium',
        assignee: '',
        dueDate: null,
      });
    }
  });

  it('normalizes empty or whitespace dueDate, null description, and null assignee', () => {
    const result = validateReplaceTask({
      projectId: 2,
      title: 'Verify relational constraints',
      description: null,
      assignee: null,
      dueDate: '   ',
      status: 'in-review',
      priority: 'high',
    });

    assert.equal(result.valid, true);
    if (result.valid) {
      assert.equal(result.value.description, '');
      assert.equal(result.value.assignee, '');
      assert.equal(result.value.dueDate, null);
      assert.equal(result.value.status, 'in-review');
      assert.equal(result.value.priority, 'high');
    }
  });

  it('enforces exact field-length boundaries for title, description, and assignee', () => {
    const minTitle = 't'.repeat(TASK_TITLE_MIN_LENGTH);
    const maxTitle = 't'.repeat(TASK_TITLE_MAX_LENGTH);
    const maxDesc = 'd'.repeat(TASK_DESCRIPTION_MAX_LENGTH);
    const maxAssignee = 'a'.repeat(TASK_ASSIGNEE_MAX_LENGTH);

    assert.equal(
      validateCreateTask({ projectId: 1, title: `  ${minTitle}  ` }).valid,
      true,
    );

    const maxValid = validateCreateTask({
      projectId: 1,
      title: ` ${maxTitle} `,
      description: ` ${maxDesc} `,
      assignee: ` ${maxAssignee} `,
      dueDate: '2026-12-20',
    });
    assert.equal(maxValid.valid, true);

    assert.equal(validateCreateTask({ projectId: 1, title: '  ab  ' }).valid, false);
    assert.equal(
      validateCreateTask({
        projectId: 1,
        title: 't'.repeat(TASK_TITLE_MAX_LENGTH + 1),
      }).valid,
      false,
    );
    assert.equal(
      validateCreateTask({
        projectId: 1,
        title: 'Valid title',
        description: 'd'.repeat(TASK_DESCRIPTION_MAX_LENGTH + 1),
      }).valid,
      false,
    );
    assert.equal(
      validateCreateTask({
        projectId: 1,
        title: 'Valid title',
        assignee: 'a'.repeat(TASK_ASSIGNEE_MAX_LENGTH + 1),
      }).valid,
      false,
    );
  });

  it('collects all validation errors in a single pass including impossible dates', () => {
    const result = validateCreateTask({
      projectId: 0,
      title: 'ab',
      description: 42,
      status: 'blocked',
      priority: 'urgent',
      assignee: 'a'.repeat(TASK_ASSIGNEE_MAX_LENGTH + 1),
      dueDate: '2026-02-31',
    });

    assert.equal(result.valid, false);
    if (!result.valid) {
      assert.equal(result.errors.length, 7);
      assert.equal(result.errors.some((e) => e.includes('projectId')), true);
      assert.equal(result.errors.some((e) => e.includes('title')), true);
      assert.equal(result.errors.some((e) => e.includes('description')), true);
      assert.equal(result.errors.some((e) => e.includes('status')), true);
      assert.equal(result.errors.some((e) => e.includes('priority')), true);
      assert.equal(result.errors.some((e) => e.includes('assignee')), true);
      assert.equal(result.errors.some((e) => e.includes('dueDate')), true);
    }
  });

  it('validates partial PATCH updates including inline status change and clearing dueDate', () => {
    const statusPatch = validatePatchTask({ status: 'done' });
    assert.equal(statusPatch.valid, true);
    if (statusPatch.valid) {
      assert.deepEqual(statusPatch.value, { status: 'done' });
    }

    const clearDueDatePatch = validatePatchTask({ dueDate: null });
    assert.equal(clearDueDatePatch.valid, true);
    if (clearDueDatePatch.valid) {
      assert.deepEqual(clearDueDatePatch.value, { dueDate: null });
    }

    assert.equal(validatePatchTask({}).valid, false);
    assert.equal(validatePatchTask({ extra: 'ignored' }).valid, false);
    assert.equal(validatePatchTask({ status: undefined }).valid, false);
    assert.equal(validatePatchTask({ title: null }).valid, false);
    assert.equal(validatePatchTask(null).valid, false);
  });

  it('validates task list and summary query filters cleanly', () => {
    const queryResult = validateTaskQuery({
      status: 'in-progress',
      priority: 'high',
      projectId: '3',
      search: '  PostgreSQL  ',
    });

    assert.equal(queryResult.valid, true);
    if (queryResult.valid) {
      assert.deepEqual(queryResult.value, {
        status: 'in-progress',
        priority: 'high',
        projectId: 3,
        search: 'PostgreSQL',
      });
    }

    const blankQuery = validateTaskQuery({
      status: '',
      priority: '',
      projectId: '',
      search: '   ',
    });
    assert.equal(blankQuery.valid, true);
    if (blankQuery.valid) {
      assert.deepEqual(blankQuery.value, {});
    }

    assert.equal(
      validateTaskQuery({ search: 's'.repeat(TASK_SEARCH_MAX_LENGTH + 1) }).valid,
      false,
    );
    assert.equal(validateTaskQuery({ projectId: 'task-1' }).valid, false);
    assert.equal(validateTaskSummaryQuery({ projectId: '2' }).valid, true);
    assert.equal(validateTaskSummaryQuery({ projectId: '0' }).valid, false);
  });
});
