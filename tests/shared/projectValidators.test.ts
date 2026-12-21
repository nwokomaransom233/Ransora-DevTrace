import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  validateCreateProject,
  validatePatchProject,
  validateProjectQuery,
  validateReplaceProject,
} from '@ransora/shared';

void describe('Project input & query validators', () => {
  void it('sanitizes project creation and applies defaults', () => {
    const result = validateCreateProject({
      name: '  Ransora Core  ',
      description: '  Multi-user tracking workspace  ',
    });

    assert.equal(result.valid, true);
    if (result.valid) {
      assert.deepEqual(result.value, {
        name: 'Ransora Core',
        description: 'Multi-user tracking workspace',
        status: 'active',
      });
    }
  });

  void it('validates replace and patch payloads', () => {
    const replaced = validateReplaceProject({
      name: 'Renamed Project',
      status: 'completed',
    });
    assert.equal(replaced.valid, true);
    if (replaced.valid) {
      assert.equal(replaced.value.description, '');
    }

    assert.equal(validatePatchProject({}).valid, false);
    assert.equal(validatePatchProject({ unknown: 'x' }).valid, false);
    assert.equal(validatePatchProject({ status: 'archived' }).valid, true);
    assert.equal(validateProjectQuery({ status: 'invalid' }).valid, false);
    assert.equal(validateProjectQuery({ status: 'active' }).valid, true);
  });
});
