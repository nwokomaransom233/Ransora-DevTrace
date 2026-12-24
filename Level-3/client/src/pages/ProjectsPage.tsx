import {
  PROJECT_STATUS_OPTIONS,
  type Project,
  type ProjectStatus,
} from '@ransora/shared';
import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';

import { AlertBanner } from '../components/ui/AlertBanner';
import { ProjectRoleBadge, ProjectStatusBadge } from '../components/ui/Badge';
import { Button } from '../components/ui/Button';
import { Card } from '../components/ui/Card';
import { EmptyState } from '../components/ui/EmptyState';
import { SelectField, TextField } from '../components/ui/FormField';
import { LoadingState } from '../components/ui/LoadingState';
import { ProjectFormModal } from '../features/projects/ProjectFormModal';
import { useDebouncedValue } from '../hooks/useDebouncedValue';
import { isAbortError, normalizeError } from '../lib/errors';
import { projectsApi } from '../services/projectsApi';
import { formatTimestamp } from '../utils/formatters';

export function ProjectsPage() {
  const [projects, setProjects] = useState<Project[]>([]);
  const [statusFilter, setStatusFilter] = useState<ProjectStatus | ''>('');
  const [searchInput, setSearchInput] = useState('');
  const debouncedSearch = useDebouncedValue(searchInput.trim(), 220);

  const [isLoading, setIsLoading] = useState(true);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [isCreateOpen, setIsCreateOpen] = useState(false);

  const loadProjects = useCallback(
    async (signal?: AbortSignal) => {
      setIsLoading(true);
      setErrorMessage(null);
      try {
        const result =
          debouncedSearch.length > 0
            ? await projectsApi.searchProjects(
                {
                  query: debouncedSearch,
                  ...(statusFilter !== '' ? { status: statusFilter } : {}),
                },
                signal,
              )
            : await projectsApi.listProjects(
                statusFilter !== '' ? { status: statusFilter } : undefined,
                signal,
              );

        setProjects(result.items);
      } catch (error) {
        if (isAbortError(error)) {
          return;
        }
        setErrorMessage(normalizeError(error, 'Failed to load projects.').message);
      } finally {
        setIsLoading(false);
      }
    },
    [debouncedSearch, statusFilter],
  );

  useEffect(() => {
    const controller = new AbortController();
    void loadProjects(controller.signal);
    return () => {
      controller.abort();
    };
  }, [loadProjects]);

  return (
    <div className="form-stack">
      <div className="page-header">
        <div>
          <h1 className="page-header-title">Projects</h1>
          <p className="page-header-description">
            Organize engineering initiatives, manage collaborators, and inspect ownership.
          </p>
        </div>
        <div className="page-header-actions">
          <Button onClick={() => setIsCreateOpen(true)}>New Project</Button>
        </div>
      </div>

      <Card>
        <div className="filter-toolbar">
          <TextField
            label="Search projects"
            type="search"
            value={searchInput}
            onChange={(event) => setSearchInput(event.target.value)}
            placeholder="Filter by project name or description..."
          />

          <SelectField
            label="Status"
            value={statusFilter}
            onChange={(event) =>
              setStatusFilter(event.target.value as ProjectStatus | '')
            }
          >
            <option value="">All statuses</option>
            {PROJECT_STATUS_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </SelectField>

          <Button
            variant="secondary"
            onClick={() => {
              setSearchInput('');
              setStatusFilter('');
            }}
            disabled={!searchInput && !statusFilter}
          >
            Clear Filters
          </Button>
        </div>
      </Card>

      {errorMessage ? (
        <AlertBanner
          tone="danger"
          message={errorMessage}
          onRetry={() => {
            void loadProjects();
          }}
        />
      ) : null}

      {isLoading ? (
        <Card>
          <LoadingState label="Loading projects..." />
        </Card>
      ) : null}

      {!isLoading && !errorMessage && projects.length === 0 ? (
        <EmptyState
          title="No matching projects"
          description={
            searchInput || statusFilter
              ? 'Try clearing or adjusting your search query and status filter.'
              : 'Create your first project to start organizing tasks and collaborators.'
          }
          action={<Button onClick={() => setIsCreateOpen(true)}>Create Project</Button>}
        />
      ) : null}

      {!isLoading && projects.length > 0 ? (
        <div className="cards-grid">
          {projects.map((project) => (
            <Card
              key={project.id}
              title={project.name}
              subtitle={`Owner: ${project.ownerName}`}
              actions={<ProjectRoleBadge role={project.currentUserRole} />}
            >
              <p className="form-hint">
                {project.description || 'No project description recorded.'}
              </p>

              <div className="meta-inline">
                <ProjectStatusBadge status={project.status} />
                <span>
                  {project.completedTaskCount}/{project.taskCount} Completed
                </span>
                <span>
                  {project.memberCount} collaborator
                  {project.memberCount === 1 ? '' : 's'}
                </span>
              </div>

              <span className="form-hint">
                Updated {formatTimestamp(project.updatedAt)}
              </span>

              <div className="page-header-actions">
                <Link to={`/projects/${project.id}`} className="btn btn-primary btn-sm">
                  Open Details
                </Link>
                <Link
                  to={`/tasks?projectId=${project.id}`}
                  className="btn btn-secondary btn-sm"
                >
                  View Tasks
                </Link>
              </div>
            </Card>
          ))}
        </div>
      ) : null}

      <ProjectFormModal
        isOpen={isCreateOpen}
        mode="create"
        onClose={() => setIsCreateOpen(false)}
        onSaved={() => {
          void loadProjects();
        }}
      />
    </div>
  );
}
