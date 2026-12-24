import {
  isTaskStatus,
  type Task,
  TASK_STATUS_OPTIONS,
  type TaskStatus,
} from '@ransora/shared';

import { formatDate, formatTimestamp } from '../../utils/formatters';
import { PriorityBadge, StatusBadge } from '../common/Badges';
import { Button } from '../common/Button';
import { SelectField } from '../common/FormFields';

export interface TaskDetailPanelProps {
  readonly task: Task;
  readonly isUpdating?: boolean;
  readonly onClose: () => void;
  readonly onEdit: (task: Task) => void;
  readonly onDelete: (task: Task) => void;
  readonly onQuickStatusChange: (task: Task, nextStatus: TaskStatus) => void;
}

/**
 * Sticky split-pane task inspector showing complete relational metadata,
 * UTC-formatted timestamps, and quick actions.
 */
export function TaskDetailPanel({
  task,
  isUpdating = false,
  onClose,
  onEdit,
  onDelete,
  onQuickStatusChange,
}: TaskDetailPanelProps) {
  return (
    <aside
      className="task-detail-panel"
      aria-label="Selected task details"
    >
      <div className="detail-header">
        <div>
          <p className="detail-item-label">Task #{task.id}</p>
          <h2 className="section-title">{task.title}</h2>
        </div>
        <Button
          variant="ghost"
          size="sm"
          aria-label="Close task details"
          onClick={onClose}
        >
          ✕
        </Button>
      </div>

      <div className="task-badges">
        <StatusBadge status={task.status} />
        <PriorityBadge priority={task.priority} />
      </div>

      <p className="task-description">
        {task.description || 'No description provided for this task.'}
      </p>

      <SelectField
        id={`detail-status-${task.id}`}
        label="Quick Status Update"
        options={TASK_STATUS_OPTIONS}
        value={task.status}
        disabled={isUpdating}
        onChange={(event) => {
          const next = event.target.value;
          if (isTaskStatus(next) && next !== task.status) {
            onQuickStatusChange(task, next);
          }
        }}
      />

      <dl className="detail-grid">
        <div>
          <dt className="detail-item-label">Project</dt>
          <dd className="detail-item-value">{task.projectName}</dd>
        </div>
        <div>
          <dt className="detail-item-label">Assignee</dt>
          <dd className="detail-item-value">
            {task.assignee || 'Unassigned'}
          </dd>
        </div>
        <div>
          <dt className="detail-item-label">Due Date</dt>
          <dd className="detail-item-value">{formatDate(task.dueDate)}</dd>
        </div>
        <div>
          <dt className="detail-item-label">Created</dt>
          <dd className="detail-item-value">
            {formatTimestamp(task.createdAt)}
          </dd>
        </div>
        <div>
          <dt className="detail-item-label">Last Updated</dt>
          <dd className="detail-item-value">
            {formatTimestamp(task.updatedAt)}
          </dd>
        </div>
      </dl>

      <div className="dialog-actions">
        <Button variant="secondary" disabled={isUpdating} onClick={() => onEdit(task)}>
          Edit Task
        </Button>
        <Button variant="danger" disabled={isUpdating} onClick={() => onDelete(task)}>
          Delete
        </Button>
      </div>
    </aside>
  );
}
