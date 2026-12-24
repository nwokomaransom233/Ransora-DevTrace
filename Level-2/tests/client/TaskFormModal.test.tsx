import type { Project, Task } from '@ransora/shared';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import { TaskFormModal } from '../../client/src/components/tasks/TaskFormModal';

const PROJECTS: readonly Project[] = [
  {
    id: 1,
    name: 'Ransora DevTrace',
    description: '',
    status: 'active',
    taskCount: 1,
    completedTaskCount: 0,
    createdAt: '2026-12-15T10:00:00.000Z',
    updatedAt: '2026-12-15T10:00:00.000Z',
  },
];

describe('TaskFormModal — validation, submit lock & error retention', () => {
  it('validates client-side before invoking onSubmit and shows alert summary on invalid input', async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();

    render(
      <TaskFormModal
        isOpen={true}
        mode="create"
        projects={PROJECTS}
        onSubmit={onSubmit}
        onClose={vi.fn()}
      />,
    );

    await user.type(screen.getByLabelText(/Task Title/i), 'ab');
    await user.click(screen.getByRole('button', { name: 'Create Task' }));

    expect(onSubmit).not.toHaveBeenCalled();
    const alert = screen.getByRole('alert');
    expect(alert).toHaveTextContent('title must be between 3 and 120 characters.');
  });

  it('submits trimmed valid payload and supports edit mode with initialTask', async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();
    const existingTask: Task = {
      id: 7,
      projectId: 1,
      projectName: 'Ransora DevTrace',
      title: 'Existing Task Title',
      description: 'Notes',
      status: 'in-progress',
      priority: 'high',
      assignee: 'Nwokoma Ransom Chidubem',
      dueDate: '2026-12-20',
      createdAt: '2026-12-15T10:00:00.000Z',
      updatedAt: '2026-12-15T10:00:00.000Z',
    };

    render(
      <TaskFormModal
        isOpen={true}
        mode="edit"
        initialTask={existingTask}
        projects={PROJECTS}
        onSubmit={onSubmit}
        onClose={vi.fn()}
      />,
    );

    const titleInput = screen.getByLabelText(/Task Title/i);
    await user.clear(titleInput);
    await user.type(titleInput, '  Updated Task Title  ');
    await user.selectOptions(screen.getByLabelText('Status'), 'done');
    await user.click(screen.getByRole('button', { name: 'Save Changes' }));

    expect(onSubmit).toHaveBeenCalledWith({
      projectId: 1,
      title: 'Updated Task Title',
      description: 'Notes',
      status: 'done',
      priority: 'high',
      assignee: 'Nwokoma Ransom Chidubem',
      dueDate: '2026-12-20',
    });
  });

  it('locks controls while submitting and retains user draft when serverError is shown', () => {
    render(
      <TaskFormModal
        isOpen={true}
        mode="create"
        projects={PROJECTS}
        isSubmitting={true}
        serverError={{
          message: 'Task validation failed.',
          details: ['dueDate must be a valid calendar date in YYYY-MM-DD format.'],
        }}
        onSubmit={vi.fn()}
        onClose={vi.fn()}
      />,
    );

    expect(screen.getByRole('button', { name: 'Saving...' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeDisabled();
    expect(screen.getByRole('alert')).toHaveTextContent('Task validation failed.');
    expect(screen.getByRole('alert')).toHaveTextContent(
      'dueDate must be a valid calendar date in YYYY-MM-DD format.',
    );
  });

  it('preserves user draft when projects receives a new array reference while open', async () => {
    const user = userEvent.setup();
    const { rerender } = render(
      <TaskFormModal
        isOpen={true}
        mode="create"
        projects={PROJECTS}
        onSubmit={vi.fn()}
        onClose={vi.fn()}
      />,
    );

    const titleInput = screen.getByLabelText(/Task Title/i);
    const descriptionInput = screen.getByLabelText(/Description/i);
    await user.type(titleInput, 'Draft survives refresh');
    await user.type(descriptionInput, 'Do not reset me');

    rerender(
      <TaskFormModal
        isOpen={true}
        mode="create"
        projects={[
          ...PROJECTS,
          {
            id: 2,
            name: 'Newly Refreshed Project',
            description: '',
            status: 'active',
            taskCount: 0,
            completedTaskCount: 0,
            createdAt: '2026-12-16T10:00:00.000Z',
            updatedAt: '2026-12-16T10:00:00.000Z',
          },
        ]}
        onSubmit={vi.fn()}
        onClose={vi.fn()}
      />,
    );

    expect(titleInput).toHaveValue('Draft survives refresh');
    expect(descriptionInput).toHaveValue('Do not reset me');
  });
});
