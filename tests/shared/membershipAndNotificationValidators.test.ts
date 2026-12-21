import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  validateAddProjectMember,
  validateNotificationQuery,
  validateUpdateProjectMemberRole,
} from '@ransora/shared';

void describe('Membership & notification validators', () => {
  void it('validates project member additions and blocks assigning "owner"', () => {
    const defaultRole = validateAddProjectMember({ userId: 4 });
    assert.equal(defaultRole.valid, true);
    if (defaultRole.valid) {
      assert.deepEqual(defaultRole.value, { userId: 4, role: 'editor' });
    }

    const viewerRole = validateAddProjectMember({ userId: 7, role: 'viewer' });
    assert.equal(viewerRole.valid, true);

    assert.equal(validateAddProjectMember({ userId: 4, role: 'owner' }).valid, false);
    assert.equal(validateAddProjectMember({ userId: 0, role: 'editor' }).valid, false);
  });

  void it('validates project member role updates', () => {
    assert.equal(validateUpdateProjectMemberRole({ role: 'viewer' }).valid, true);
    assert.equal(validateUpdateProjectMemberRole({ role: 'owner' }).valid, false);
  });

  void it('validates notification query filters and pagination bounds', () => {
    const parsed = validateNotificationQuery({
      unreadOnly: 'true',
      limit: '15',
      page: '2',
    });
    assert.equal(parsed.valid, true);
    if (parsed.valid) {
      assert.deepEqual(parsed.value, {
        unreadOnly: true,
        limit: 15,
        page: 2,
      });
    }

    assert.equal(validateNotificationQuery({ unreadOnly: 'maybe' }).valid, false);
    assert.equal(validateNotificationQuery({ page: 1, offset: 0 }).valid, false);
  });
});
