import { TASK_STATUS_LABELS, type TaskSummary } from '@ransora/shared';

export interface TaskSummaryGridProps {
  readonly summary: TaskSummary;
}

/**
 * Four-card overview metrics preserving Level 1's Total, To Do, In Progress,
 * and Completed (mapped from API 'done') summary cards.
 */
export function TaskSummaryGrid({ summary }: TaskSummaryGridProps) {
  return (
    <section className="summary-grid" aria-label="Task summary metrics">
      <article className="summary-card">
        <span className="summary-card-label">Total Tasks</span>
        <strong className="summary-card-value">{summary.total}</strong>
        <span className="summary-card-hint">
          {summary.inReview} currently {TASK_STATUS_LABELS['in-review'].toLowerCase()}
        </span>
      </article>

      <article className="summary-card accent-todo">
        <span className="summary-card-label">{TASK_STATUS_LABELS.todo}</span>
        <strong className="summary-card-value">{summary.todo}</strong>
        <span className="summary-card-hint">Queued deliverables</span>
      </article>

      <article className="summary-card accent-progress">
        <span className="summary-card-label">
          {TASK_STATUS_LABELS['in-progress']}
        </span>
        <strong className="summary-card-value">{summary.inProgress}</strong>
        <span className="summary-card-hint">Active development</span>
      </article>

      <article className="summary-card accent-done">
        <span className="summary-card-label">{TASK_STATUS_LABELS.done}</span>
        <strong className="summary-card-value">{summary.done}</strong>
        <span className="summary-card-hint">Verified &amp; finished</span>
      </article>
    </section>
  );
}
