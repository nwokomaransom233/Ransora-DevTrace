import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  PROJECT_DESCRIPTION_MAX_LENGTH,
  PROJECT_NAME_MAX_LENGTH,
  PROJECT_NAME_MIN_LENGTH,
  validateCreateProject,
  validatePatchProject,
  validateProjectQuery,
  validateReplaceProject,
} from '@ransora/shared';

describe('projectValidators — create, replace, patch & query validation', () => {
  it('validates minimal project creation and applies defaults', () => {
    const result = validateCreateProject({ name: '  Ransora DevTrace  ' });

    assert.equal(result.valid, true);
    if (result.valid) {
      assert.deepEqual(result.value, {
        name: 'Ransora DevTrace',
        description: '',
        status: 'active',
      });
    }
  });

  it('enforces exact name and description length boundaries after trimming', () => {
    const minName = 'a'.repeat(PROJECT_NAME_MIN_LENGTH);
    const maxName = 'b'.repeat(PROJECT_NAME_MAX_LENGTH);
    const maxDesc = 'c'.repeat(PROJECT_DESCRIPTION_MAX_LENGTH);

    const minValid = validateCreateProject({ name: `  ${minName}  ` });
    assert.equal(minValid.valid, true);

    const maxValid = validateReplaceProject({
      name: ` ${maxName} `,
      description: ` ${maxDesc} `,
      status: 'completed',
    });
    assert.equal(maxValid.valid, true);
    if (maxValid.valid) {
      assert.equal(maxValid.value.name.length, PROJECT_NAME_MAX_LENGTH);
      assert.equal(maxValid.value.description.length, PROJECT_DESCRIPTION_MAX_LENGTH);
      assert.equal(maxValid.value.status, 'completed');
    }

    const tooShort = validateCreateProject({ name: '  x  ' });
    assert.equal(tooShort.valid, false);

    const tooLongName = validateCreateProject({
      name: 'a'.repeat(PROJECT_NAME_MAX_LENGTH + 1),
    });
    assert.equal(tooLongName.valid, false);

    const tooLongDesc = validateCreateProject({
      name: 'API Verification',
      description: 'd'.repeat(PROJECT_DESCRIPTION_MAX_LENGTH + 1),
    });
    assert.equal(tooLongDesc.valid, false);
  });

  it('enforces project status enum and rejects non-object payloads', () => {
    const badEnum = validateCreateProject({
      name: 'Frontend Lab',
      status: 'in-progress',
    });
    assert.equal(badEnum.valid, false);
    if (!badEnum.valid) {
      assert.equal(badEnum.errors.some((msg) => msg.includes('status must be one of')), true);
    }

    assert.equal(validateCreateProject(null).valid, false);
    assert.equal(validateCreateProject(['not-an-object']).valid, false);
    assert.equal(validateCreateProject('string').valid, false);
  });

  it('validates partial project patches and rejects empty or unknown-key payloads', () => {
    const validPatch = validatePatchProject({
      status: 'archived',
      description: null,
      ignoredExtraKey: true,
    });
    assert.equal(validPatch.valid, true);
    if (validPatch.valid) {
      assert.deepEqual(validPatch.value, {
        status: 'archived',
        description: '',
      });
    }

    assert.equal(validatePatchProject({}).valid, false);
    assert.equal(validatePatchProject({ unknownOnly: 'value' }).valid, false);
    assert.equal(validatePatchProject({ name: undefined }).valid, false);
    assert.equal(validatePatchProject({ name: null }).valid, false);
  });

  it('validates project query filter parameters', () => {
    const emptyQuery = validateProjectQuery({});
    assert.equal(emptyQuery.valid, true);
    if (emptyQuery.valid) {
      assert.deepEqual(emptyQuery.value, {});
    }

    const activeQuery = validateProjectQuery({ status: 'active' });
    assert.equal(activeQuery.valid, true);
    if (activeQuery.valid) {
      assert.deepEqual(activeQuery.value, { status: 'active' });
    }

    const invalidQuery = validateProjectQuery({ status: 'invalid' });
    assert.equal(invalidQuery.valid, false);
  });
});
