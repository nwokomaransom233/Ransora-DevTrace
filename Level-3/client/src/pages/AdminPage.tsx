import {
  APPOINTABLE_GLOBAL_ROLES,
  DEFAULT_PAGE_LIMIT,
  GLOBAL_ROLE_LABELS,
  GLOBAL_ROLE_OPTIONS,
  type AppointableGlobalRole,
  type GlobalRole,
  type PaginationMeta,
  type UserPublic,
  type UserSummary,
} from '@ransora/shared';
import { useCallback, useEffect, useState, type FormEvent } from 'react';

import { AlertBanner } from '../components/ui/AlertBanner';
import { Badge, GlobalRoleBadge } from '../components/ui/Badge';
import { Button } from '../components/ui/Button';
import { Card } from '../components/ui/Card';
import { ConfirmDialog } from '../components/ui/ConfirmDialog';
import { EmptyState } from '../components/ui/EmptyState';
import { SelectField, TextField } from '../components/ui/FormField';
import { LoadingState } from '../components/ui/LoadingState';
import { PaginationControls } from '../components/ui/PaginationControls';
import { useAuth } from '../context/AuthContext';
import { isAbortError, normalizeError } from '../lib/errors';
import { adminApi } from '../services/adminApi';
import { usersApi } from '../services/usersApi';
import { formatTimestamp } from '../utils/formatters';

const INITIAL_META: PaginationMeta = {
  count: 0,
  total: 0,
  limit: DEFAULT_PAGE_LIMIT,
  offset: 0,
  page: 1,
  totalPages: 0,
  hasMore: false,
};

export function AdminPage() {
  const { user: currentUser } = useAuth();
  const isSuperAdmin = currentUser?.role === 'super_admin';

  // Super-Admin User Directory State
  const [directoryUsers, setDirectoryUsers] = useState<UserPublic[]>([]);
  const [meta, setMeta] = useState<PaginationMeta>(INITIAL_META);
  const [roleFilter, setRoleFilter] = useState<GlobalRole | ''>('');
  const [activeFilter, setActiveFilter] = useState<'' | 'true' | 'false'>('');
  const [page, setPage] = useState(1);
  const [isLoadingDirectory, setIsLoadingDirectory] = useState(false);

  // Ordinary Admin Lookup & Moderation State
  const [lookupQuery, setLookupQuery] = useState('');
  const [lookupResults, setLookupResults] = useState<UserSummary[]>([]);
  const [targetUserIdInput, setTargetUserIdInput] = useState('');
  const [isSearchingLookup, setIsSearchingLookup] = useState(false);

  // Shared Governance Action Feedback
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const [mutatingUserId, setMutatingUserId] = useState<number | null>(null);

  const [pendingStatusAction, setPendingStatusAction] = useState<{
    readonly userId: number;
    readonly displayName: string;
    readonly nextIsActive: boolean;
  } | null>(null);

  const loadDirectory = useCallback(
    async (signal?: AbortSignal) => {
      if (!isSuperAdmin) {
        return;
      }

      setIsLoadingDirectory(true);
      setErrorMessage(null);
      try {
        const result = await adminApi.listUsers(
          {
            ...(roleFilter !== '' ? { role: roleFilter } : {}),
            ...(activeFilter !== '' ? { isActive: activeFilter === 'true' } : {}),
            page,
            limit: DEFAULT_PAGE_LIMIT,
          },
          signal,
        );
        setDirectoryUsers(result.items);
        setMeta(result.meta);
      } catch (error) {
        if (isAbortError(error)) {
          return;
        }
        setErrorMessage(
          normalizeError(error, 'Unable to load administrator user directory.').message,
        );
      } finally {
        setIsLoadingDirectory(false);
      }
    },
    [activeFilter, isSuperAdmin, page, roleFilter],
  );

  useEffect(() => {
    if (!isSuperAdmin) {
      return;
    }
    const controller = new AbortController();
    void loadDirectory(controller.signal);
    return () => {
      controller.abort();
    };
  }, [isSuperAdmin, loadDirectory]);

  const handleRoleUpdate = async (userId: number, role: AppointableGlobalRole) => {
    setErrorMessage(null);
    setSuccessMessage(null);
    setMutatingUserId(userId);
    try {
      const updated = await adminApi.updateUserRole(userId, { role });
      setDirectoryUsers((prev) =>
        prev.map((item) => (item.id === updated.id ? updated : item)),
      );
      setSuccessMessage(
        `Updated ${updated.name}'s role to ${GLOBAL_ROLE_LABELS[updated.role]}.`,
      );
    } catch (error) {
      setErrorMessage(normalizeError(error, 'Unable to update user role.').message);
    } finally {
      setMutatingUserId(null);
    }
  };

  const handleConfirmStatusUpdate = async () => {
    if (!pendingStatusAction) {
      return;
    }
    setErrorMessage(null);
    setSuccessMessage(null);
    setMutatingUserId(pendingStatusAction.userId);
    try {
      const updated = await adminApi.updateUserStatus(pendingStatusAction.userId, {
        isActive: pendingStatusAction.nextIsActive,
      });
      setDirectoryUsers((prev) =>
        prev.map((item) => (item.id === updated.id ? updated : item)),
      );
      setSuccessMessage(
        `${updated.name} is now ${updated.isActive ? 'active' : 'disabled'}.`,
      );
      setPendingStatusAction(null);
    } catch (error) {
      setErrorMessage(normalizeError(error, 'Unable to update account status.').message);
      setPendingStatusAction(null);
    } finally {
      setMutatingUserId(null);
    }
  };

  const handleLookupSearch = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setErrorMessage(null);
    setIsSearchingLookup(true);
    try {
      const response = await usersApi.searchUsers({
        q: lookupQuery.trim() || undefined,
        limit: 15,
      });
      setLookupResults(response.items);
    } catch (error) {
      setErrorMessage(normalizeError(error, 'Unable to search active users.').message);
    } finally {
      setIsSearchingLookup(false);
    }
  };

  if (!currentUser) {
    return null;
  }

  return (
    <div className="form-stack">
      <div className="page-header">
        <div>
          <h1 className="page-header-title">Administrator Governance</h1>
          <p className="page-header-description">
            Backend-enforced platform administration aligned with ADR-001 least-privilege
            rules.
          </p>
        </div>
        <GlobalRoleBadge role={currentUser.role} />
      </div>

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

      {isSuperAdmin ? (
        <>
          <Card>
            <div className="filter-toolbar">
              <SelectField
                label="Role"
                value={roleFilter}
                onChange={(event) => {
                  setRoleFilter(event.target.value as GlobalRole | '');
                  setPage(1);
                }}
              >
                <option value="">All roles</option>
                {GLOBAL_ROLE_OPTIONS.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </SelectField>

              <SelectField
                label="Account Status"
                value={activeFilter}
                onChange={(event) => {
                  setActiveFilter(event.target.value as '' | 'true' | 'false');
                  setPage(1);
                }}
              >
                <option value="">All statuses</option>
                <option value="true">Active only</option>
                <option value="false">Disabled only</option>
              </SelectField>

              <Button
                variant="secondary"
                onClick={() => {
                  setRoleFilter('');
                  setActiveFilter('');
                  setPage(1);
                }}
                disabled={!roleFilter && !activeFilter}
              >
                Reset Filters
              </Button>
            </div>
          </Card>

          <Card
            title={`Platform User Directory (${meta.total})`}
            subtitle="Super Administrator controls appointing Admins and moderating account status. Global role does not bypass project membership."
          >
            {isLoadingDirectory ? (
              <LoadingState label="Loading user directory..." />
            ) : directoryUsers.length === 0 ? (
              <EmptyState
                title="No matching accounts"
                description="No accounts matched the selected role or status filter."
              />
            ) : (
              <div className="form-stack">
                <div className="data-table-wrap">
                  <table className="data-table">
                    <thead>
                      <tr>
                        <th>User</th>
                        <th>Role Governance</th>
                        <th>Status</th>
                        <th>Created</th>
                        <th>Actions</th>
                      </tr>
                    </thead>
                    <tbody>
                      {directoryUsers.map((account) => {
                        const isSelf = account.id === currentUser.id;
                        const isProtectedSuperAdmin = account.role === 'super_admin';
                        const isRowBusy = mutatingUserId === account.id;

                        return (
                          <tr key={account.id}>
                            <td>
                              <div>
                                <strong>
                                  {account.name}
                                  {isSelf ? ' (You)' : ''}
                                </strong>
                                <div className="form-hint">{account.email}</div>
                              </div>
                            </td>
                            <td>
                              {isProtectedSuperAdmin || isSelf ? (
                                <GlobalRoleBadge role={account.role} />
                              ) : (
                                <select
                                  aria-label={`Global role for ${account.name}`}
                                  className="form-control"
                                  value={account.role}
                                  disabled={isRowBusy}
                                  onChange={(event) => {
                                    void handleRoleUpdate(
                                      account.id,
                                      event.target.value as AppointableGlobalRole,
                                    );
                                  }}
                                >
                                  {APPOINTABLE_GLOBAL_ROLES.map((roleOption) => (
                                    <option key={roleOption} value={roleOption}>
                                      {GLOBAL_ROLE_LABELS[roleOption]}
                                    </option>
                                  ))}
                                </select>
                              )}
                            </td>
                            <td>
                              <Badge tone={account.isActive ? 'success' : 'danger'}>
                                {account.isActive ? 'Active' : 'Disabled'}
                              </Badge>
                            </td>
                            <td>{formatTimestamp(account.createdAt)}</td>
                            <td>
                              {isSelf || isProtectedSuperAdmin ? (
                                <span className="form-hint">Protected</span>
                              ) : (
                                <Button
                                  variant={account.isActive ? 'danger' : 'secondary'}
                                  size="sm"
                                  disabled={isRowBusy}
                                  onClick={() =>
                                    setPendingStatusAction({
                                      userId: account.id,
                                      displayName: account.name,
                                      nextIsActive: !account.isActive,
                                    })
                                  }
                                >
                                  {account.isActive ? 'Disable' : 'Activate'}
                                </Button>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>

                <PaginationControls
                  meta={meta}
                  isLoading={isLoadingDirectory}
                  onPageChange={(nextPage) => setPage(nextPage)}
                />
              </div>
            )}
          </Card>
        </>
      ) : (
        <div className="form-stack">
          <AlertBanner
            tone="info"
            title="Standard Administrator Scope"
            message="User directory listing and Administrator role appointment/revocation are restricted exclusively to the Super Administrator. You may moderate non-privileged member active status below; backend policies remain authoritative."
          />

          <Card
            title="Member Status Moderation"
            subtitle="Search active workspace members or enter a user ID to suspend or reactivate permitted member accounts."
          >
            <form
              className="filter-toolbar"
              onSubmit={(event) => {
                void handleLookupSearch(event);
              }}
            >
              <TextField
                label="Search active members"
                value={lookupQuery}
                onChange={(event) => setLookupQuery(event.target.value)}
                placeholder="Name or email..."
              />
              <Button type="submit" variant="secondary" disabled={isSearchingLookup}>
                {isSearchingLookup ? 'Searching...' : 'Find Users'}
              </Button>
            </form>

            {lookupResults.length > 0 ? (
              <div className="item-list">
                {lookupResults.map((member) => {
                  const isSelf = member.id === currentUser.id;
                  return (
                    <div key={member.id} className="list-row">
                      <div>
                        <strong>
                          #{member.id} {member.name}
                          {isSelf ? ' (You)' : ''}
                        </strong>
                        <div className="form-hint">{member.email}</div>
                      </div>
                      <Button
                        variant="danger"
                        size="sm"
                        disabled={isSelf || mutatingUserId === member.id}
                        onClick={() =>
                          setPendingStatusAction({
                            userId: member.id,
                            displayName: member.name,
                            nextIsActive: false,
                          })
                        }
                      >
                        Disable Account
                      </Button>
                    </div>
                  );
                })}
              </div>
            ) : null}

            <div className="filter-toolbar">
              <TextField
                label="Moderate by User ID (supports reactivation)"
                type="number"
                min={1}
                value={targetUserIdInput}
                onChange={(event) => setTargetUserIdInput(event.target.value)}
                placeholder="Enter numeric user ID"
              />
              <Button
                variant="secondary"
                disabled={!targetUserIdInput || mutatingUserId !== null}
                onClick={() => {
                  const id = Number(targetUserIdInput);
                  if (Number.isSafeInteger(id) && id > 0) {
                    setPendingStatusAction({
                      userId: id,
                      displayName: `User #${id}`,
                      nextIsActive: true,
                    });
                  }
                }}
              >
                Activate User ID
              </Button>
              <Button
                variant="danger"
                disabled={!targetUserIdInput || mutatingUserId !== null}
                onClick={() => {
                  const id = Number(targetUserIdInput);
                  if (Number.isSafeInteger(id) && id > 0) {
                    setPendingStatusAction({
                      userId: id,
                      displayName: `User #${id}`,
                      nextIsActive: false,
                    });
                  }
                }}
              >
                Disable User ID
              </Button>
            </div>
          </Card>
        </div>
      )}

      <ConfirmDialog
        isOpen={pendingStatusAction !== null}
        title={pendingStatusAction?.nextIsActive ? 'Activate Account' : 'Disable Account'}
        description={
          pendingStatusAction
            ? pendingStatusAction.nextIsActive
              ? `Reactivate ${pendingStatusAction.displayName}'s account so they can authenticate again?`
              : `Disable ${pendingStatusAction.displayName}? Their active refresh tokens and Socket.IO sessions will be revoked immediately.`
            : ''
        }
        confirmLabel={
          pendingStatusAction?.nextIsActive ? 'Activate Account' : 'Disable Account'
        }
        variant={pendingStatusAction?.nextIsActive ? 'primary' : 'danger'}
        isSubmitting={mutatingUserId !== null}
        onCancel={() => setPendingStatusAction(null)}
        onConfirm={() => {
          void handleConfirmStatusUpdate();
        }}
      />
    </div>
  );
}
