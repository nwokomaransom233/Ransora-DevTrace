import type { Task, TaskStatus } from '@ransora/shared';

import { EmptyState } from '../feedback/EmptyState';
import { TaskCard } from './TaskCard';

export interface TaskListProps {
  readonly tasks: readonly Task[];
  readonly selectedTaskId: number | null;
  readonly updatingTaskIds?: ReadonlySet<number>;
  readonly hasActiveFilters: boolean;
  readonly onSelectTask: (task: Task) => void;
  readonly onEditTask: (task: Task) => void;
  readonly onDeleteTask: (task: Task) => void;
  readonly onQuickStatusChange: (task: Task, nextStatus: TaskStatus) => void;
  readonly onResetFilters: () => void;
  readonly onCreateTask: () => void;
}

/**
 * Renders either the responsive task card grid or a contextual empty state.
 */
export function TaskList({
  tasks,
  selectedTaskId,
  updatingTaskIds,
  hasActiveFilters,
  onSelectTask,
  onEditTask,
  onDeleteTask,
  onQuickStatusChange,
  onResetFilters,
  onCreateTask,
}: TaskListProps) {
  return (
    <section aria-label="Task list">
      <div className="section-header">
        <h2 className="section-title">Tasks</h2>
        <p className="section-meta" aria-live="polite">
          Showing {tasks.length} {tasks.length === 1 ? 'task' : 'tasks'}
        </p>
      </div>

      {tasks.length === 0 ? (
        <EmptyState
          title={
            hasActiveFilters
              ? 'No tasks match your current filters'
              : 'No tasks recorded yet'
          }
          description={
            hasActiveFilters
              ? 'Adjust your search terms or reset filters to view all tasks.'
              : 'Create a project and add your first engineering task to get started.'
          }
          actionLabel={hasActiveFilters ? 'Reset Filters' : '+ New Task'}
          onAction={hasActiveFilters ? onResetFilters : onCreateTask}
        />
      ) : (
        <div className="task-list" aria-live="polite">
          {tasks.map((task) => (
            <TaskCard
              key={task.id}
              task={task}
              isSelected={task.id === selectedTaskId}
              isStatusUpdating={updatingTaskIds?.has(task.id) ?? false}
              onSelect={onSelectTask}
              onEdit={onEditTask}
              onDelete={onDeleteTask}
              onQuickStatusChange={onQuickStatusChange}
            />
          ))}
        </div>
      )}
    </section>
  );
}
