import {
  USER_NAME_MAX_LENGTH,
  USER_NAME_MIN_LENGTH,
  USER_PASSWORD_MIN_LENGTH,
  validateChangePasswordInput,
  validateUpdateProfileNameInput,
} from '@ransora/shared';
import { useState, type FormEvent } from 'react';

import { AlertBanner } from '../components/ui/AlertBanner';
import { Badge, GlobalRoleBadge } from '../components/ui/Badge';
import { Button } from '../components/ui/Button';
import { Card } from '../components/ui/Card';
import { TextField } from '../components/ui/FormField';
import { useAuth } from '../context/AuthContext';
import { normalizeError } from '../lib/errors';
import { authApi } from '../services/authApi';
import { usersApi } from '../services/usersApi';
import { formatTimestamp } from '../utils/formatters';

export function ProfilePage() {
  const { user, updateUserState, logout, logoutAll, terminateSession } = useAuth();

  const [displayName, setDisplayName] = useState(user?.name ?? '');
  const [nameError, setNameError] = useState<string | null>(null);
  const [nameSuccess, setNameSuccess] = useState<string | null>(null);
  const [isSavingName, setIsSavingName] = useState(false);

  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmNewPassword, setConfirmNewPassword] = useState('');
  const [passwordErrors, setPasswordErrors] = useState<readonly string[]>([]);
  const [passwordSubmitError, setPasswordSubmitError] = useState<string | null>(null);
  const [isChangingPassword, setIsChangingPassword] = useState(false);

  const [sessionActionError, setSessionActionError] = useState<string | null>(null);
  const [isSigningOutAll, setIsSigningOutAll] = useState(false);

  if (!user) {
    return null;
  }

  const handleSaveName = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setNameError(null);
    setNameSuccess(null);

    const validation = validateUpdateProfileNameInput({ name: displayName });
    if (!validation.valid) {
      setNameError(validation.errors[0] ?? 'Please provide a valid display name.');
      return;
    }

    setIsSavingName(true);
    try {
      const updated = await usersApi.updateMyProfile(validation.value);
      updateUserState(updated);
      setDisplayName(updated.name);
      setNameSuccess('Display name updated successfully.');
    } catch (error) {
      setNameError(normalizeError(error, 'Failed to update display name.').message);
    } finally {
      setIsSavingName(false);
    }
  };

  const handleChangePassword = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setPasswordErrors([]);
    setPasswordSubmitError(null);

    if (newPassword !== confirmNewPassword) {
      setPasswordErrors(['New password and confirmation must match.']);
      return;
    }

    const validation = validateChangePasswordInput({
      currentPassword,
      newPassword,
    });
    if (!validation.valid) {
      setPasswordErrors(validation.errors);
      return;
    }

    setIsChangingPassword(true);
    try {
      const result = await authApi.changePassword(validation.value);
      // Backend revokes all refresh sessions and clears the HttpOnly cookie on password change.
      terminateSession(
        `Password updated and ${result.revokedSessionCount} refresh session${
          result.revokedSessionCount === 1 ? '' : 's'
        } revoked. Please sign in with your new password.`,
      );
    } catch (error) {
      const normalized = normalizeError(error, 'Unable to change password.');
      setPasswordSubmitError(normalized.message);
      setPasswordErrors(normalized.details);
    } finally {
      setIsChangingPassword(false);
    }
  };

  const handleLogoutAll = async () => {
    setSessionActionError(null);
    setIsSigningOutAll(true);
    try {
      await logoutAll();
    } catch (error) {
      setSessionActionError(
        normalizeError(error, 'Unable to revoke all sessions.').message,
      );
    } finally {
      setIsSigningOutAll(false);
    }
  };

  return (
    <div className="form-stack">
      <div className="page-header">
        <div>
          <h1 className="page-header-title">Profile & Security</h1>
          <p className="page-header-description">
            Manage your account identity, password rotation, and active refresh sessions.
          </p>
        </div>
      </div>

      <Card title="Account Overview">
        <div className="meta-inline">
          <strong>{user.name}</strong>
          <span>({user.email})</span>
          <GlobalRoleBadge role={user.role} />
          <Badge tone={user.isActive ? 'success' : 'danger'}>
            {user.isActive ? 'Active' : 'Disabled'}
          </Badge>
        </div>
        <div className="meta-inline">
          <span>Account ID: #{user.id}</span>
          <span>Created: {formatTimestamp(user.createdAt)}</span>
          <span>Last Updated: {formatTimestamp(user.updatedAt)}</span>
        </div>
      </Card>

      <div className="two-col-grid">
        <Card title="Display Name">
          {nameError ? <AlertBanner tone="danger" message={nameError} /> : null}
          {nameSuccess ? <AlertBanner tone="success" message={nameSuccess} /> : null}

          <form
            className="form-stack"
            noValidate
            onSubmit={(event) => {
              void handleSaveName(event);
            }}
          >
            <TextField
              label="Full name"
              required
              value={displayName}
              onChange={(event) => setDisplayName(event.target.value)}
              hint={`${USER_NAME_MIN_LENGTH}–${USER_NAME_MAX_LENGTH} characters`}
            />

            <div>
              <Button type="submit" disabled={isSavingName}>
                {isSavingName ? 'Saving...' : 'Update Name'}
              </Button>
            </div>
          </form>
        </Card>

        <Card
          title="Change Password"
          subtitle="Updating your password revokes all active refresh sessions and requires signing in again."
        >
          {passwordSubmitError || passwordErrors.length > 0 ? (
            <AlertBanner
              tone="danger"
              message={passwordSubmitError ?? 'Please review password validation rules.'}
              details={passwordErrors}
            />
          ) : null}

          <form
            className="form-stack"
            noValidate
            onSubmit={(event) => {
              void handleChangePassword(event);
            }}
          >
            <TextField
              label="Current password"
              type="password"
              autoComplete="current-password"
              required
              value={currentPassword}
              onChange={(event) => setCurrentPassword(event.target.value)}
            />

            <TextField
              label="New password"
              type="password"
              autoComplete="new-password"
              required
              value={newPassword}
              onChange={(event) => setNewPassword(event.target.value)}
              hint={`Minimum ${USER_PASSWORD_MIN_LENGTH} characters, distinct from current`}
            />

            <TextField
              label="Confirm new password"
              type="password"
              autoComplete="new-password"
              required
              value={confirmNewPassword}
              onChange={(event) => setConfirmNewPassword(event.target.value)}
            />

            <div>
              <Button type="submit" disabled={isChangingPassword}>
                {isChangingPassword ? 'Updating Password...' : 'Change Password'}
              </Button>
            </div>
          </form>
        </Card>
      </div>

      <Card
        title="Session Management"
        subtitle="Sign out of the current browser session or revoke every active device session."
      >
        {sessionActionError ? (
          <AlertBanner tone="danger" message={sessionActionError} />
        ) : null}
        <div className="page-header-actions">
          <Button
            variant="secondary"
            onClick={() => {
              void logout();
            }}
          >
            Sign Out Current Device
          </Button>
          <Button
            variant="danger"
            disabled={isSigningOutAll}
            onClick={() => {
              void handleLogoutAll();
            }}
          >
            {isSigningOutAll ? 'Revoking Sessions...' : 'Sign Out All Devices'}
          </Button>
        </div>
      </Card>
    </div>
  );
}
