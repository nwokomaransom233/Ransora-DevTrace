import type { HealthStatusPayload, Project, TaskSummary } from '@ransora/shared';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import * as healthApi from '../../client/src/api/healthApi';
import * as projectsApi from '../../client/src/api/projectsApi';
import * as tasksApi from '../../client/src/api/tasksApi';
import { App } from '../../client/src/App';
import { ConfirmDialog } from '../../client/src/components/feedback/ConfirmDialog';
import { ErrorPanel } from '../../client/src/components/feedback/ErrorPanel';
import { LoadingOverlay } from '../../client/src/components/feedback/LoadingOverlay';
import { NotificationStack } from '../../client/src/components/feedback/NotificationStack';
import { ProjectManagerModal } from '../../client/src/components/projects/ProjectManagerModal';

vi.mock('../../client/src/api/healthApi');
vi.mock('../../client/src/api/projectsApi');
vi.mock('../../client/src/api/tasksApi');

beforeEach(() => {
  vi.resetAllMocks();
});

const PROJECTS: readonly Project[] = [
  {
    id: 1,
    name: 'Ransora DevTrace',
    description: 'Core project',
    status: 'active',
    taskCount: 2,
    completedTaskCount: 1,
    createdAt: '2026-12-15T10:00:00.000Z',
    updatedAt: '2026-12-15T10:00:00.000Z',
  },
  {
    id: 2,
    name: 'Empty Lab',
    description: '',
    status: 'archived',
    taskCount: 0,
    completedTaskCount: 0,
    createdAt: '2026-12-15T10:00:00.000Z',
    updatedAt: '2026-12-15T10:00:00.000Z',
  },
];

describe('Layout, ProjectManagerModal, Accessibility & Feedback Components', () => {
  it('renders AppShell accessibility landmarks, skip link, sidebar drawer toggle, and zero-task baseline without hardcoded data', async () => {
    const user = userEvent.setup();
    const emptySummary: TaskSummary = {
      total: 0,
      todo: 0,
      inProgress: 0,
      inReview: 0,
      done: 0,
    };
    const healthOk: HealthStatusPayload = {
      status: 'ok',
      service: 'Ransora DevTrace API',
      environment: 'test',
      database: 'connected',
      uptimeSeconds: 1,
      timestamp: '2026-12-19T12:00:00.000Z',
    };
    vi.mocked(healthApi.checkHealth).mockResolvedValueOnce(healthOk);
    vi.mocked(projectsApi.listProjects).mockResolvedValueOnce([]);
    vi.mocked(tasksApi.listTasks).mockResolvedValueOnce([]);
    vi.mocked(tasksApi.getTaskSummary).mockResolvedValueOnce(emptySummary);

    render(<App />);

    expect(
      screen.getByRole('link', { name: 'Skip to main content' }),
    ).toHaveAttribute('href', '#main-content');
    expect(screen.getByRole('main')).toHaveAttribute('id', 'main-content');
    expect(screen.getByText('Awaiting Sync')).toBeInTheDocument();

    await waitFor(() => {
      expect(screen.getByText('API Connected')).toBeInTheDocument();
      expect(screen.getByText('No tasks recorded yet')).toBeInTheDocument();
    });

    const menuButton = screen.getByRole('button', {
      name: 'Open navigation menu',
    });
    expect(menuButton).toHaveAttribute('aria-expanded', 'false');
    await user.click(menuButton);
    expect(menuButton).toHaveAttribute('aria-expanded', 'true');
  });

  it('renders ProjectManagerModal cards, enforces non-empty project delete guard, and validates project creation', async () => {
    const user = userEvent.setup();
    const onSaveProject = vi.fn();
    const onDeleteProject = vi.fn();

    render(
      <ProjectManagerModal
        isOpen={true}
        projects={PROJECTS}
        onSaveProject={onSaveProject}
        onDeleteProject={onDeleteProject}
        onFilterByProject={vi.fn()}
        onClose={vi.fn()}
      />,
    );

    const deleteButtons = screen.getAllByRole('button', { name: 'Delete' });
    expect(deleteButtons[0]).toBeDisabled();
    expect(deleteButtons[1]).toBeEnabled();

    await user.click(deleteButtons[1]!);
    expect(onDeleteProject).toHaveBeenCalledWith(PROJECTS[1]);

    await user.type(screen.getByLabelText(/Project Name/i), '  New Service  ');
    await user.click(screen.getByRole('button', { name: 'Create Project' }));
    expect(onSaveProject).toHaveBeenCalledWith(
      {
        name: 'New Service',
        description: '',
        status: 'active',
      },
      null,
    );
  });

  it('keeps draft on rejected async project save and clears draft only after confirmed true', async () => {
    const user = userEvent.setup();
    const onSaveProject = vi
      .fn()
      .mockResolvedValueOnce(false)
      .mockResolvedValueOnce(true);

    render(
      <ProjectManagerModal
        isOpen={true}
        projects={PROJECTS}
        onSaveProject={onSaveProject}
        onDeleteProject={vi.fn()}
        onFilterByProject={vi.fn()}
        onClose={vi.fn()}
      />,
    );

    const nameInput = screen.getByLabelText(/Project Name/i);
    await user.type(nameInput, 'Duplicate Name');
    await user.click(screen.getByRole('button', { name: 'Create Project' }));

    await waitFor(() => {
      expect(onSaveProject).toHaveBeenCalledTimes(1);
    });
    expect(nameInput).toHaveValue('Duplicate Name');

    await user.clear(nameInput);
    await user.type(nameInput, 'Unique Name');
    await user.click(screen.getByRole('button', { name: 'Create Project' }));

    await waitFor(() => {
      expect(nameInput).toHaveValue('');
    });
    expect(onSaveProject).toHaveBeenCalledTimes(2);
  });

  it('renders ErrorPanel, ConfirmDialog, NotificationStack, and LoadingOverlay only when active', async () => {
    const user = userEvent.setup();
    const onRetry = vi.fn();
    const onConfirm = vi.fn();
    const onDismiss = vi.fn();

    const { rerender } = render(
      <>
        <LoadingOverlay isLoading={false} />
        <ErrorPanel message="Backend offline" onRetry={onRetry} />
        <ConfirmDialog
          isOpen={true}
          title="Delete Task"
          message="Confirm delete?"
          onConfirm={onConfirm}
          onCancel={vi.fn()}
        />
        <NotificationStack
          notifications={[
            { id: '1', tone: 'error', message: 'Network error' },
            { id: '2', tone: 'success', message: 'Saved' },
          ]}
          onDismiss={onDismiss}
        />
      </>,
    );

    expect(document.getElementById('loading-overlay')).toBeNull();
    expect(screen.getAllByRole('alert').length).toBeGreaterThanOrEqual(2);

    await user.click(screen.getByRole('button', { name: 'Retry' }));
    expect(onRetry).toHaveBeenCalledTimes(1);

    await user.click(screen.getByRole('button', { name: 'Delete' }));
    expect(onConfirm).toHaveBeenCalledTimes(1);

    const dismissButtons = screen.getAllByRole('button', {
      name: 'Dismiss notification',
    });
    await user.click(dismissButtons[0]!);
    expect(onDismiss).toHaveBeenCalledWith('1');

    rerender(<LoadingOverlay isLoading={true} message="Loading PostgreSQL data..." />);
    expect(document.getElementById('loading-overlay')).toBeInTheDocument();
    expect(screen.getByText('Loading PostgreSQL data...')).toBeInTheDocument();
  });
});
