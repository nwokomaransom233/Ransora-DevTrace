import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  validateAdminUpdateUserInput,
  validateAdminUsersQuery,
  validateChangePasswordInput,
  validateLoginInput,
  validateRegisterInput,
  validateStrongPassword,
  validateUpdateProfileInput,
  validateUpdateProfileNameInput,
  validateUpdateUserRoleInput,
  validateUpdateUserStatusInput,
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
    assert.equal(validateAdminUpdateUserInput({ role: 'super_admin' }).valid, false);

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

  void it('validates admin user listing filters and pagination bounds cleanly', () => {
    const parsed = validateAdminUsersQuery({
      role: 'admin',
      isActive: 'false',
      limit: '15',
      page: '2',
    });
    assert.equal(parsed.valid, true);
    if (parsed.valid) {
      assert.deepEqual(parsed.value, {
        role: 'admin',
        isActive: false,
        limit: 15,
        page: 2,
      });
    }

    assert.equal(validateAdminUsersQuery({}).valid, true);
    assert.equal(validateAdminUsersQuery({ role: 'owner' }).valid, false);
    assert.equal(validateAdminUsersQuery({ isActive: 'maybe' }).valid, false);
    assert.equal(validateAdminUsersQuery({ page: '1', offset: '0' }).valid, false);
    assert.equal(validateAdminUsersQuery({ limit: '101' }).valid, false);

    const superAdminQuery = validateAdminUsersQuery({ role: 'super_admin' });
    assert.equal(superAdminQuery.valid, true);
  });

  void it('rejects role overrides on public registration and validates password change / role update inputs', () => {
    for (const attemptedRole of ['member', 'admin', 'super_admin']) {
      const regWithRole = validateRegisterInput({
        name: 'Privilege Escalator',
        email: 'escalator@example.com',
        password: 'ValidPassword123',
        role: attemptedRole,
      });
      assert.equal(regWithRole.valid, false);
    }

    assert.equal(
      validateChangePasswordInput({
        currentPassword: 'OldPassword123',
        newPassword: 'OldPassword123',
      }).valid,
      false,
    );
    assert.equal(
      validateChangePasswordInput({
        currentPassword: 'OldPassword123',
        newPassword: 'short',
      }).valid,
      false,
    );
    assert.equal(
      validateChangePasswordInput({
        currentPassword: 'OldPassword123',
        newPassword: 'NewStrongPassword123',
      }).valid,
      true,
    );

    assert.equal(validateUpdateUserRoleInput({ role: 'super_admin' }).valid, false);
    assert.equal(validateUpdateUserRoleInput({ role: 'owner' }).valid, false);
    assert.equal(validateUpdateUserRoleInput({}).valid, false);
    assert.equal(validateUpdateUserRoleInput({ role: 'admin' }).valid, true);
    assert.equal(validateUpdateUserRoleInput({ role: 'member' }).valid, true);

    assert.equal(validateStrongPassword('short').valid, false);
    assert.equal(validateStrongPassword('        ').valid, false);
    assert.equal(validateStrongPassword('ValidRecoveryPass!2026').valid, true);

    assert.equal(validateUpdateProfileNameInput({ name: 'X' }).valid, false);
    assert.deepEqual(validateUpdateProfileNameInput({ name: '  Ada Lovelace ' }), {
      valid: true,
      value: { name: 'Ada Lovelace' },
      errors: [],
    });

    assert.equal(validateUpdateUserStatusInput({ isActive: 'false' }).valid, false);
    assert.deepEqual(validateUpdateUserStatusInput({ isActive: false }), {
      valid: true,
      value: { isActive: false },
      errors: [],
    });
  });
});
