import {
  TASK_STATUS_OPTIONS,
  type ProjectMember,
  type Task,
  type TaskStatus,
} from '@ransora/shared';
import { Link } from 'react-router-dom';

import { AlertBanner } from '../../components/ui/AlertBanner';
import { TaskPriorityBadge, TaskStatusBadge } from '../../components/ui/Badge';
import { Button } from '../../components/ui/Button';
import { Card } from '../../components/ui/Card';
import { EmptyState } from '../../components/ui/EmptyState';
import { SelectField } from '../../components/ui/FormField';
import { formatDate, formatTimestamp } from '../../utils/formatters';

export interface TaskDetailPanelProps {
  readonly task: Task | null;
  readonly canEdit: boolean;
  readonly members: readonly ProjectMember[];
  readonly isLoadingMembers: boolean;
  readonly isMutating: boolean;
  readonly onStatusChange: (taskId: number, status: TaskStatus) => void;
  readonly onAssigneeChange: (taskId: number, assigneeId: number | null) => void;
  readonly onEdit: (task: Task) => void;
  readonly onDelete: (task: Task) => void;
  readonly onClearSelection: () => void;
}

export function TaskDetailPanel({
  task,
  canEdit,
  members,
  isLoadingMembers,
  isMutating,
  onStatusChange,
  onAssigneeChange,
  onEdit,
  onDelete,
  onClearSelection,
}: TaskDetailPanelProps) {
  if (!task) {
    return (
      <Card title="Task Inspector">
        <EmptyState
          title="Select a task"
          description="Choose any task from the list to inspect details, reassign collaborators, or update status."
        />
      </Card>
    );
  }

  return (
    <Card
      title={task.title}
      subtitle={`Project: ${task.projectName}`}
      actions={
        <Button variant="ghost" size="sm" onClick={onClearSelection}>
          Close
        </Button>
      }
    >
      <div className="meta-inline">
        <TaskStatusBadge status={task.status} />
        <TaskPriorityBadge priority={task.priority} />
        <Link to={`/projects/${task.projectId}`} className="form-hint">
          Open Project
        </Link>
      </div>

      {!canEdit ? (
        <AlertBanner
          tone="info"
          message="Viewer access: this project is read-only for your account."
        />
      ) : null}

      <p className="alert-message">
        {task.description || 'No description provided for this task.'}
      </p>

      <div className="form-stack">
        <SelectField
          label="Status"
          value={task.status}
          disabled={!canEdit || isMutating}
          onChange={(event) => onStatusChange(task.id, event.target.value as TaskStatus)}
        >
          {TASK_STATUS_OPTIONS.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </SelectField>

        <SelectField
          label="Assignee"
          value={task.assigneeId !== null ? String(task.assigneeId) : ''}
          disabled={!canEdit || isMutating || isLoadingMembers}
          onChange={(event) => {
            const raw = event.target.value;
            onAssigneeChange(task.id, raw === '' ? null : Number(raw));
          }}
          hint="Relational member assignment enforced server-side"
        >
          <option value="">
            {isLoadingMembers ? 'Loading members...' : 'Unassigned'}
          </option>
          {members.map((member) => (
            <option key={member.userId} value={member.userId}>
              {member.userName} ({member.role})
            </option>
          ))}
        </SelectField>
      </div>

      <dl className="form-stack" style={{ gap: '0.35rem', margin: 0 }}>
        <div className="meta-inline">
          <dt>
            <strong>Due date:</strong>
          </dt>
          <dd style={{ margin: 0 }}>{formatDate(task.dueDate)}</dd>
        </div>
        <div className="meta-inline">
          <dt>
            <strong>Created by:</strong>
          </dt>
          <dd style={{ margin: 0 }}>{task.createdByName}</dd>
        </div>
        <div className="meta-inline">
          <dt>
            <strong>Updated:</strong>
          </dt>
          <dd style={{ margin: 0 }}>{formatTimestamp(task.updatedAt)}</dd>
        </div>
      </dl>

      {canEdit ? (
        <div className="page-header-actions">
          <Button
            variant="secondary"
            size="sm"
            disabled={isMutating}
            onClick={() => onEdit(task)}
          >
            Edit Task
          </Button>
          <Button
            variant="danger"
            size="sm"
            disabled={isMutating}
            onClick={() => onDelete(task)}
          >
            Delete Task
          </Button>
        </div>
      ) : null}
    </Card>
  );
}
