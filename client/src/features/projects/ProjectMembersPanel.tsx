import {
  ASSIGNABLE_PROJECT_ROLE_OPTIONS,
  DEFAULT_ASSIGNABLE_PROJECT_ROLE,
  validateAddProjectMember,
  validateUpdateProjectMemberRole,
  type AssignableProjectRole,
  type ProjectMember,
  type ProjectPermissions,
  type UserSummary,
} from '@ransora/shared';
import { useState, type FormEvent } from 'react';

import { AlertBanner } from '../../components/ui/AlertBanner';
import { ProjectRoleBadge } from '../../components/ui/Badge';
import { Button } from '../../components/ui/Button';
import { Card } from '../../components/ui/Card';
import { ConfirmDialog } from '../../components/ui/ConfirmDialog';
import { EmptyState } from '../../components/ui/EmptyState';
import { SelectField, TextField } from '../../components/ui/FormField';
import { normalizeError } from '../../lib/errors';
import { projectsApi } from '../../services/projectsApi';
import { usersApi } from '../../services/usersApi';
import { formatTimestamp } from '../../utils/formatters';

export interface ProjectMembersPanelProps {
  readonly projectId: number;
  readonly members: readonly ProjectMember[];
  readonly permissions: ProjectPermissions;
  readonly currentUserId: number;
  readonly onMembersChanged: () => Promise<void>;
}

export function ProjectMembersPanel({
  projectId,
  members,
  permissions,
  currentUserId,
  onMembersChanged,
}: ProjectMembersPanelProps) {
  const [searchQuery, setSearchQuery] = useState('');
  const [candidates, setCandidates] = useState<UserSummary[]>([]);
  const [selectedUserId, setSelectedUserId] = useState<string>('');
  const [inviteRole, setInviteRole] = useState<AssignableProjectRole>(
    DEFAULT_ASSIGNABLE_PROJECT_ROLE,
  );
  const [isSearching, setIsSearching] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const [updatingUserId, setUpdatingUserId] = useState<number | null>(null);
  const [memberToRemove, setMemberToRemove] = useState<ProjectMember | null>(null);
  const [removeError, setRemoveError] = useState<string | null>(null);
  const [isRemoving, setIsRemoving] = useState(false);

  const memberIds = new Set(members.map((member) => member.userId));
  const availableCandidates = candidates.filter(
    (candidate) => !memberIds.has(candidate.id),
  );

  const handleUserSearch = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setErrorMessage(null);
    setSuccessMessage(null);
    setIsSearching(true);
    try {
      const response = await usersApi.searchUsers({
        q: searchQuery.trim() || undefined,
        limit: 10,
      });
      const filtered = response.items.filter((item) => !memberIds.has(item.id));
      setCandidates(response.items);
      setSelectedUserId(filtered[0] ? String(filtered[0].id) : '');
    } catch (error) {
      setErrorMessage(normalizeError(error, 'Unable to search users.').message);
    } finally {
      setIsSearching(false);
    }
  };

  const handleAddMember = async () => {
    setErrorMessage(null);
    setSuccessMessage(null);
    const parsedUserId = Number(selectedUserId);
    const validation = validateAddProjectMember({
      userId: parsedUserId,
      role: inviteRole,
    });

    if (!validation.valid) {
      setErrorMessage(validation.errors[0] ?? 'Please choose a collaborator to add.');
      return;
    }

    setIsSubmitting(true);
    try {
      await projectsApi.addMember(projectId, validation.value);
      setSuccessMessage('Collaborator added to project.');
      setSelectedUserId('');
      await onMembersChanged();
    } catch (error) {
      setErrorMessage(normalizeError(error, 'Unable to add collaborator.').message);
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleRoleChange = async (userId: number, rawRole: string) => {
    setErrorMessage(null);
    setSuccessMessage(null);
    const validation = validateUpdateProjectMemberRole({ role: rawRole });
    if (!validation.valid) {
      setErrorMessage(validation.errors[0] ?? 'Invalid role selection.');
      return;
    }

    setUpdatingUserId(userId);
    try {
      await projectsApi.updateMemberRole(projectId, userId, validation.value);
      setSuccessMessage('Member role updated.');
      await onMembersChanged();
    } catch (error) {
      setErrorMessage(normalizeError(error, 'Unable to update member role.').message);
    } finally {
      setUpdatingUserId(null);
    }
  };

  const handleConfirmRemove = async () => {
    if (!memberToRemove) {
      return;
    }
    setIsRemoving(true);
    setRemoveError(null);
    try {
      await projectsApi.removeMember(projectId, memberToRemove.userId);
      setMemberToRemove(null);
      setSuccessMessage(`Removed ${memberToRemove.userName} from the project.`);
      await onMembersChanged();
    } catch (error) {
      setRemoveError(normalizeError(error, 'Unable to remove collaborator.').message);
    } finally {
      setIsRemoving(false);
    }
  };

  return (
    <Card
      title={`Collaborators (${members.length})`}
      subtitle={
        permissions.canManageMembers
          ? 'Invite active workspace users, assign editor or viewer roles, or remove collaborators.'
          : 'Project membership is managed by the project owner.'
      }
    >
      {errorMessage ? (
        <AlertBanner
          tone="danger"
          message={errorMessage}
          onDismiss={() => setErrorMessage(null)}
        />
      ) : null}
      {successMessage ? (
        <AlertBanner
          tone="success"
          message={successMessage}
          onDismiss={() => setSuccessMessage(null)}
        />
      ) : null}

      {permissions.canManageMembers ? (
        <div className="form-stack">
          <form
            className="filter-toolbar"
            onSubmit={(event) => {
              void handleUserSearch(event);
            }}
          >
            <TextField
              label="Find user by name or email"
              value={searchQuery}
              onChange={(event) => setSearchQuery(event.target.value)}
              placeholder="Search active users..."
            />
            <Button type="submit" variant="secondary" disabled={isSearching}>
              {isSearching ? 'Searching...' : 'Search Users'}
            </Button>
          </form>

          {candidates.length > 0 ? (
            <div className="filter-toolbar">
              <SelectField
                label="Select user"
                value={selectedUserId}
                onChange={(event) => setSelectedUserId(event.target.value)}
              >
                <option value="">Select collaborator...</option>
                {availableCandidates.map((candidate) => (
                  <option key={candidate.id} value={candidate.id}>
                    {candidate.name} ({candidate.email})
                  </option>
                ))}
              </SelectField>

              <SelectField
                label="Role"
                value={inviteRole}
                onChange={(event) =>
                  setInviteRole(event.target.value as AssignableProjectRole)
                }
              >
                {ASSIGNABLE_PROJECT_ROLE_OPTIONS.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </SelectField>

              <Button
                disabled={isSubmitting || !selectedUserId}
                onClick={() => {
                  void handleAddMember();
                }}
              >
                {isSubmitting ? 'Adding...' : 'Add Collaborator'}
              </Button>
            </div>
          ) : null}
        </div>
      ) : null}

      {members.length === 0 ? (
        <EmptyState
          title="No members listed"
          description="Project members will appear here once loaded."
        />
      ) : (
        <div className="data-table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th>Member</th>
                <th>Role</th>
                <th>Joined</th>
                {permissions.canManageMembers ? <th>Actions</th> : null}
              </tr>
            </thead>
            <tbody>
              {members.map((member) => {
                const isOwner = member.role === 'owner';
                const isSelf = member.userId === currentUserId;
                return (
                  <tr key={member.userId}>
                    <td>
                      <div>
                        <strong>
                          {member.userName}
                          {isSelf ? ' (You)' : ''}
                        </strong>
                        <div className="form-hint">{member.userEmail}</div>
                      </div>
                    </td>
                    <td>
                      {permissions.canManageMembers && !isOwner ? (
                        <select
                          aria-label={`Role for ${member.userName}`}
                          className="form-control"
                          value={member.role}
                          disabled={updatingUserId === member.userId}
                          onChange={(event) => {
                            void handleRoleChange(member.userId, event.target.value);
                          }}
                        >
                          {ASSIGNABLE_PROJECT_ROLE_OPTIONS.map((option) => (
                            <option key={option.value} value={option.value}>
                              {option.label}
                            </option>
                          ))}
                        </select>
                      ) : (
                        <ProjectRoleBadge role={member.role} />
                      )}
                    </td>
                    <td>{formatTimestamp(member.addedAt)}</td>
                    {permissions.canManageMembers ? (
                      <td>
                        {!isOwner ? (
                          <Button
                            variant="danger"
                            size="sm"
                            disabled={updatingUserId === member.userId}
                            onClick={() => {
                              setRemoveError(null);
                              setMemberToRemove(member);
                            }}
                          >
                            Remove
                          </Button>
                        ) : (
                          <span className="form-hint">Owner immutable</span>
                        )}
                      </td>
                    ) : null}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      <ConfirmDialog
        isOpen={memberToRemove !== null}
        title="Remove Collaborator"
        description={
          memberToRemove
            ? `Remove ${memberToRemove.userName} from this project? Any project tasks currently assigned to them will become unassigned.`
            : ''
        }
        confirmLabel="Remove Member"
        isSubmitting={isRemoving}
        errorMessage={removeError}
        onCancel={() => {
          setMemberToRemove(null);
          setRemoveError(null);
        }}
        onConfirm={() => {
          void handleConfirmRemove();
        }}
      />
    </Card>
  );
}
