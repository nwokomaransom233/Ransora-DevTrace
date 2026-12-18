import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  formatProjectStatus,
  formatTaskPriority,
  formatTaskStatus,
  isTaskStatus,
  TASK_PRIORITY_LABELS,
  TASK_STATUS_LABELS,
  TASK_STATUS_OPTIONS,
  TASK_STATUSES,
  type TaskSummary,
  validateCreateTask,
  validatePatchTask,
  validateTaskQuery,
} from '@ransora/shared';

describe('Level 1 -> Level 2 task status & terminology compatibility', () => {
  it('maps database/API "done" status directly to Level 1 UI "Completed" label', () => {
    assert.deepEqual(TASK_STATUSES, ['todo', 'in-progress', 'in-review', 'done']);
    assert.equal(TASK_STATUS_LABELS.todo, 'To Do');
    assert.equal(TASK_STATUS_LABELS['in-progress'], 'In Progress');
    assert.equal(TASK_STATUS_LABELS['in-review'], 'In Review');
    assert.equal(TASK_STATUS_LABELS.done, 'Completed');

    assert.equal(formatTaskStatus('done'), 'Completed');
    assert.equal(formatTaskStatus('in-progress'), 'In Progress');
    assert.equal(formatTaskPriority('high'), TASK_PRIORITY_LABELS.high);
    assert.equal(formatProjectStatus('active'), 'Active');
  });

  it('exposes UI dropdown/filter options pairing canonical API values with UI labels', () => {
    assert.deepEqual(TASK_STATUS_OPTIONS, [
      { value: 'todo', label: 'To Do' },
      { value: 'in-progress', label: 'In Progress' },
      { value: 'in-review', label: 'In Review' },
      { value: 'done', label: 'Completed' },
    ]);
  });

  it('enforces "done" in validators and rejects raw UI label "Completed" / "completed"', () => {
    assert.equal(isTaskStatus('done'), true);
    assert.equal(isTaskStatus('completed'), false);
    assert.equal(isTaskStatus('Completed'), false);

    assert.equal(
      validateCreateTask({ projectId: 1, title: 'Ship Level 2', status: 'done' }).valid,
      true,
    );
    assert.equal(
      validateCreateTask({ projectId: 1, title: 'Ship Level 2', status: 'completed' }).valid,
      false,
    );
    assert.equal(
      validateCreateTask({ projectId: 1, title: 'Ship Level 2', status: 'Completed' }).valid,
      false,
    );

    assert.equal(validatePatchTask({ status: 'done' }).valid, true);
    assert.equal(validatePatchTask({ status: 'Completed' }).valid, false);

    assert.equal(validateTaskQuery({ status: 'done' }).valid, true);
    assert.equal(validateTaskQuery({ status: 'completed' }).valid, false);
  });

  it('keeps TaskSummary structure aligned with all four canonical TaskStatus values', () => {
    const summary: TaskSummary = {
      total: 6,
      todo: 2,
      inProgress: 2,
      inReview: 1,
      done: 1,
    };

    assert.equal(
      summary.todo + summary.inProgress + summary.inReview + summary.done,
      summary.total,
    );
  });
});
