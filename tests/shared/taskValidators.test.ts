import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  validateCreateTask,
  validatePatchTask,
  validateTaskQuery,
  validateTaskSummaryQuery,
} from '@ransora/shared';

void describe('Task validators (relational assigneeId & pagination)', () => {
  void it('accepts relational assigneeId and rejects non-integer assignees', () => {
    const created = validateCreateTask({
      projectId: 2,
      title: '  Implement Socket.IO auth  ',
      assigneeId: 5,
      dueDate: '2026-12-30',
    });

    assert.equal(created.valid, true);
    if (created.valid) {
      assert.equal(created.value.assigneeId, 5);
      assert.equal(created.value.title, 'Implement Socket.IO auth');
      assert.equal(created.value.dueDate, '2026-12-30');
    }

    const unassigned = validateCreateTask({
      projectId: 2,
      title: 'Unassigned backlog task',
      assigneeId: null,
    });
    assert.equal(unassigned.valid, true);
    if (unassigned.valid) {
      assert.equal(unassigned.value.assigneeId, null);
    }

    assert.equal(
      validateCreateTask({
        projectId: 2,
        title: 'Invalid assignee',
        assigneeId: 'John Doe',
      }).valid,
      false,
    );
  });

  void it('validates task PATCH clearing assigneeId/dueDate and rejects empty PATCH', () => {
    assert.equal(validatePatchTask({}).valid, false);

    const cleared = validatePatchTask({ assigneeId: null, dueDate: '' });
    assert.equal(cleared.valid, true);
    if (cleared.valid) {
      assert.equal(cleared.value.assigneeId, null);
      assert.equal(cleared.value.dueDate, null);
    }
  });

  void it('validates task query filters, assigneeId, and pagination bounds', () => {
    const valid = validateTaskQuery({
      status: 'in-review',
      priority: 'high',
      projectId: '3',
      assigneeId: '8',
      search: '  socket auth  ',
      limit: '25',
      page: '2',
    });

    assert.equal(valid.valid, true);
    if (valid.valid) {
      assert.deepEqual(valid.value, {
        status: 'in-review',
        priority: 'high',
        projectId: 3,
        assigneeId: 8,
        search: 'socket auth',
        limit: 25,
        page: 2,
      });
    }

    assert.equal(validateTaskQuery({ page: '1', offset: '0' }).valid, false);
    assert.equal(validateTaskQuery({ limit: '150' }).valid, false);
    assert.equal(validateTaskQuery({ assigneeId: 'abc' }).valid, false);
    assert.equal(validateTaskSummaryQuery({ projectId: '1' }).valid, true);
    assert.equal(validateTaskSummaryQuery({ projectId: '0' }).valid, false);
  });
});
