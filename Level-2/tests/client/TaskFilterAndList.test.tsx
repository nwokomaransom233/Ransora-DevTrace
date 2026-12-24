import type { Project, Task, TaskSummary } from '@ransora/shared';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import {
  TaskFilterBar,
  type TaskFilterState,
} from '../../client/src/components/tasks/TaskFilterBar';
import { TaskList } from '../../client/src/components/tasks/TaskList';
import { TaskSummaryGrid } from '../../client/src/components/tasks/TaskSummaryGrid';

const FIXTURE_PROJECTS: readonly Project[] = [
  {
    id: 1,
    name: 'Ransora DevTrace',
    description: 'Core engineering board',
    status: 'active',
    taskCount: 2,
    completedTaskCount: 1,
    createdAt: '2026-12-15T10:00:00.000Z',
    updatedAt: '2026-12-15T10:00:00.000Z',
  },
  {
    id: 2,
    name: 'API Verification',
    description: 'REST integration',
    status: 'active',
    taskCount: 1,
    completedTaskCount: 0,
    createdAt: '2026-12-15T10:00:00.000Z',
    updatedAt: '2026-12-15T10:00:00.000Z',
  },
];

const FIXTURE_TASKS: readonly Task[] = [
  {
    id: 101,
    projectId: 1,
    projectName: 'Ransora DevTrace',
    title: 'Build PostgreSQL migrations',
    description: 'Create transactional schema',
    status: 'done',
    priority: 'high',
    assignee: 'Nwokoma Ransom Chidubem',
    dueDate: '2026-12-15',
    createdAt: '2026-12-15T10:00:00.000Z',
    updatedAt: '2026-12-15T10:00:00.000Z',
  },
  {
    id: 102,
    projectId: 2,
    projectName: 'API Verification',
    title: 'Connect React filter bar',
    description: 'Wire debounced search',
    status: 'in-progress',
    priority: 'medium',
    assignee: '',
    dueDate: null,
    createdAt: '2026-12-16T10:00:00.000Z',
    updatedAt: '2026-12-16T10:00:00.000Z',
  },
];

describe('TaskSummaryGrid, TaskFilterBar & TaskList', () => {
  it('renders summary counts with Level 1 "Completed" label for done tasks', () => {
    const summary: TaskSummary = {
      total: 6,
      todo: 1,
      inProgress: 2,
      inReview: 1,
      done: 2,
    };

    render(<TaskSummaryGrid summary={summary} />);

    expect(screen.getByText('Total Tasks')).toBeInTheDocument();
    expect(screen.getByText('6')).toBeInTheDocument();
    expect(screen.getByText('Completed')).toBeInTheDocument();
    expect(screen.getByText('1 currently in review')).toBeInTheDocument();
  });

  it('triggers controlled filter changes and reset actions', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    const onReset = vi.fn();
    const activeFilters: TaskFilterState = {
      search: 'PostgreSQL',
      status: 'done',
      priority: '',
      projectId: null,
    };

    render(
      <TaskFilterBar
        filters={activeFilters}
        projects={FIXTURE_PROJECTS}
        onChange={onChange}
        onReset={onReset}
      />,
    );

    const statusSelect = screen.getByLabelText('Status');
    expect(statusSelect).toHaveValue('done');
    expect(within(statusSelect).getByRole('option', { name: 'Completed' })).toHaveValue(
      'done',
    );

    await user.selectOptions(screen.getByLabelText('Project'), '2');
    expect(onChange).toHaveBeenCalledWith({
      ...activeFilters,
      projectId: 2,
    });

    await user.click(screen.getByRole('button', { name: 'Reset' }));
    expect(onReset).toHaveBeenCalledTimes(1);
  });

  it('renders task cards, UTC dates, "Completed" badge, and fires inline status PATCH callback', async () => {
    const user = userEvent.setup();
    const onQuickStatusChange = vi.fn();
    const onSelectTask = vi.fn();

    render(
      <TaskList
        tasks={FIXTURE_TASKS}
        selectedTaskId={101}
        hasActiveFilters={false}
        onSelectTask={onSelectTask}
        onEditTask={vi.fn()}
        onDeleteTask={vi.fn()}
        onQuickStatusChange={onQuickStatusChange}
        onResetFilters={vi.fn()}
        onCreateTask={vi.fn()}
      />,
    );

    expect(screen.getByText('Showing 2 tasks')).toBeInTheDocument();
    expect(screen.getByText('Dec 15, 2026')).toBeInTheDocument();
    expect(screen.getByText('Unassigned')).toBeInTheDocument();

    const firstCard = screen.getByRole('article', {
      name: 'Task: Build PostgreSQL migrations',
    });
    expect(firstCard).toHaveClass('is-selected');
    expect(within(firstCard).getAllByText('Completed').length).toBeGreaterThanOrEqual(1);

    await user.selectOptions(
      screen.getByLabelText('Status for Connect React filter bar'),
      'done',
    );
    expect(onQuickStatusChange).toHaveBeenCalledWith(FIXTURE_TASKS[1], 'done');

    await user.click(within(firstCard).getByRole('button', { name: 'Details' }));
    expect(onSelectTask).toHaveBeenCalledWith(FIXTURE_TASKS[0]);
  });

  it('renders contextual empty state when task list is empty', async () => {
    const user = userEvent.setup();
    const onResetFilters = vi.fn();

    render(
      <TaskList
        tasks={[]}
        selectedTaskId={null}
        hasActiveFilters={true}
        onSelectTask={vi.fn()}
        onEditTask={vi.fn()}
        onDeleteTask={vi.fn()}
        onQuickStatusChange={vi.fn()}
        onResetFilters={onResetFilters}
        onCreateTask={vi.fn()}
      />,
    );

    expect(
      screen.getByText('No tasks match your current filters'),
    ).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Reset Filters' }));
    expect(onResetFilters).toHaveBeenCalledTimes(1);
  });
});
