import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  validateCreateProject,
  validatePatchProject,
  validateProjectQuery,
  validateProjectSearchQuery,
  validateReplaceProject,
  validateTransferOwnership,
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
    assert.deepEqual(
      validateProjectQuery({ status: 'active', search: '  core platform  ' }),
      {
        valid: true,
        value: { status: 'active', search: 'core platform' },
        errors: [],
      },
    );
    assert.equal(validateProjectQuery({ search: 123 }).valid, false);
    assert.equal(validateProjectQuery({ search: 'x'.repeat(81) }).valid, false);

    assert.equal(validateProjectSearchQuery({}).valid, false);
    assert.equal(validateProjectSearchQuery({ q: '   ' }).valid, false);
    assert.equal(validateProjectSearchQuery({ q: 'x'.repeat(81) }).valid, false);
    assert.deepEqual(validateProjectSearchQuery({ q: '  alpha  ', status: 'active' }), {
      valid: true,
      value: { query: 'alpha', status: 'active' },
      errors: [],
    });
    assert.deepEqual(validateProjectSearchQuery({ search: 'beta' }), {
      valid: true,
      value: { query: 'beta' },
      errors: [],
    });
  });

  void it('validates project ownership transfer payloads strictly', () => {
    const valid = validateTransferOwnership({ newOwnerId: 12 });
    assert.equal(valid.valid, true);
    if (valid.valid) {
      assert.deepEqual(valid.value, { newOwnerId: 12 });
    }

    assert.equal(validateTransferOwnership(null).valid, false);
    assert.equal(validateTransferOwnership({ newOwnerId: 0 }).valid, false);
    assert.equal(validateTransferOwnership({ newOwnerId: -3 }).valid, false);
    assert.equal(validateTransferOwnership({ newOwnerId: '12' }).valid, false);
  });
});
