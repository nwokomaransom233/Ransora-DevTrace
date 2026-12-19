import {
  isTaskStatus,
  type Task,
  TASK_STATUS_OPTIONS,
  type TaskStatus,
} from '@ransora/shared';

import { formatDate } from '../../utils/formatters';
import { PriorityBadge, StatusBadge } from '../common/Badges';
import { Button } from '../common/Button';

export interface TaskCardProps {
  readonly task: Task;
  readonly isSelected?: boolean;
  readonly isStatusUpdating?: boolean;
  readonly onSelect: (task: Task) => void;
  readonly onEdit: (task: Task) => void;
  readonly onDelete: (task: Task) => void;
  readonly onQuickStatusChange: (task: Task, nextStatus: TaskStatus) => void;
}

/**
 * Declarative task card displaying title, semantic badges, project/assignee/due
 * metadata, inline quick-status PATCH control, and Details/Edit/Delete actions.
 */
export function TaskCard({
  task,
  isSelected = false,
  isStatusUpdating = false,
  onSelect,
  onEdit,
  onDelete,
  onQuickStatusChange,
}: TaskCardProps) {
  return (
    <article
      className={`task-card ${isSelected ? 'is-selected' : ''}`.trim()}
      aria-label={`Task: ${task.title}`}
    >
      <div className="task-card-header">
        <h3 className="task-title">{task.title}</h3>
        <div className="task-badges">
          <StatusBadge status={task.status} />
          <PriorityBadge priority={task.priority} />
        </div>
      </div>

      {task.description ? (
        <p className="task-description">{task.description}</p>
      ) : null}

      <dl className="task-meta">
        <div>
          <dt className="task-meta-label">Project</dt>
          <dd className="task-meta-value" title={task.projectName}>
            {task.projectName}
          </dd>
        </div>
        <div>
          <dt className="task-meta-label">Assignee</dt>
          <dd className="task-meta-value" title={task.assignee || 'Unassigned'}>
            {task.assignee || 'Unassigned'}
          </dd>
        </div>
        <div>
          <dt className="task-meta-label">Due</dt>
          <dd className="task-meta-value">{formatDate(task.dueDate)}</dd>
        </div>
      </dl>

      <div className="task-card-footer">
        <div className="inline-status-control">
          <label
            className="sr-only"
            htmlFor={`task-status-${task.id}`}
          >
            Quick status for {task.title}
          </label>
          <select
            id={`task-status-${task.id}`}
            className="inline-status-select"
            value={task.status}
            disabled={isStatusUpdating}
            aria-label={`Status for ${task.title}`}
            onChange={(event) => {
              const next = event.target.value;
              if (isTaskStatus(next) && next !== task.status) {
                onQuickStatusChange(task, next);
              }
            }}
          >
            {TASK_STATUS_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        </div>

        <div className="task-card-actions">
          <Button
            size="sm"
            variant="ghost"
            onClick={() => onSelect(task)}
          >
            Details
          </Button>
          <Button
            size="sm"
            variant="secondary"
            disabled={isStatusUpdating}
            onClick={() => onEdit(task)}
          >
            Edit
          </Button>
          <Button
            size="sm"
            variant="danger"
            disabled={isStatusUpdating}
            onClick={() => onDelete(task)}
          >
            Delete
          </Button>
        </div>
      </div>
    </article>
  );
}
