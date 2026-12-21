import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  validateAdminUpdateUserInput,
  validateLoginInput,
  validateRegisterInput,
  validateUpdateProfileInput,
  validateUserSearchQuery,
} from '@ransora/shared';

void describe('Authentication & user input validators', () => {
  void it('validates and normalizes registration payloads without altering valid password whitespace', () => {
    const result = validateRegisterInput({
      name: '  Nwokoma Ransom  ',
      email: '  Ransom.Dev@Example.COM  ',
      password: ' Strong Pass 123 ',
    });

    assert.equal(result.valid, true);
    if (result.valid) {
      assert.equal(result.value.name, 'Nwokoma Ransom');
      assert.equal(result.value.email, 'ransom.dev@example.com');
      assert.equal(result.value.password, ' Strong Pass 123 ');
    }
  });

  void it('collects multi-field registration errors in one pass', () => {
    const result = validateRegisterInput({
      name: 'A',
      email: 'not-an-email',
      password: 'short',
    });

    assert.equal(result.valid, false);
    if (!result.valid) {
      assert.equal(result.errors.length, 3);
    }
  });

  void it('validates login payloads and rejects blank passwords', () => {
    const validLogin = validateLoginInput({
      email: 'USER@Example.com',
      password: 'anyNonEmptyPassword',
    });
    assert.equal(validLogin.valid, true);
    if (validLogin.valid) {
      assert.equal(validLogin.value.email, 'user@example.com');
    }

    const blankPassword = validateLoginInput({
      email: 'user@example.com',
      password: '   ',
    });
    assert.equal(blankPassword.valid, false);
  });

  void it('requires both currentPassword and newPassword when changing password in profile update', () => {
    assert.equal(validateUpdateProfileInput({}).valid, false);
    assert.equal(
      validateUpdateProfileInput({ newPassword: 'NewStrongPassword1' }).valid,
      false,
    );
    assert.equal(
      validateUpdateProfileInput({ currentPassword: 'OldPassword1' }).valid,
      false,
    );

    const validNameOnly = validateUpdateProfileInput({ name: '  Updated Name  ' });
    assert.equal(validNameOnly.valid, true);
    if (validNameOnly.valid) {
      assert.equal(validNameOnly.value.name, 'Updated Name');
    }

    const validPasswordChange = validateUpdateProfileInput({
      currentPassword: 'OldPassword1',
      newPassword: 'NewStrongPassword1',
    });
    assert.equal(validPasswordChange.valid, true);
  });

  void it('validates admin user updates and user directory search queries', () => {
    assert.equal(validateAdminUpdateUserInput({}).valid, false);
    assert.equal(validateAdminUpdateUserInput({ isActive: 'true' }).valid, false);
    assert.equal(validateAdminUpdateUserInput({ role: 'owner' }).valid, false);

    const validAdminPatch = validateAdminUpdateUserInput({
      role: 'admin',
      isActive: false,
    });
    assert.equal(validAdminPatch.valid, true);

    const searchValid = validateUserSearchQuery({ q: '  ransom ', limit: '10' });
    assert.equal(searchValid.valid, true);
    if (searchValid.valid) {
      assert.deepEqual(searchValid.value, { q: 'ransom', limit: 10 });
    }

    assert.equal(validateUserSearchQuery({ limit: '50' }).valid, false);
  });
});
