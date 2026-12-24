import {
  isTaskPriority,
  isTaskStatus,
  type Project,
  TASK_PRIORITY_OPTIONS,
  TASK_STATUS_OPTIONS,
  type TaskPriority,
  type TaskStatus,
} from '@ransora/shared';

import { Button } from '../common/Button';
import { SelectField, TextInputField } from '../common/FormFields';

export interface TaskFilterState {
  readonly search: string;
  readonly status: TaskStatus | '';
  readonly priority: TaskPriority | '';
  readonly projectId: number | null;
}

export interface TaskFilterBarProps {
  readonly filters: TaskFilterState;
  readonly projects: readonly Project[];
  readonly onChange: (nextFilters: TaskFilterState) => void;
  readonly onReset: () => void;
}

/**
 * Controlled search and relational filtering bar supporting keyword search,
 * canonical status filtering (showing "Completed" for "done"), priority, and
 * project selection.
 */
export function TaskFilterBar({
  filters,
  projects,
  onChange,
  onReset,
}: TaskFilterBarProps) {
  const hasActiveFilters =
    filters.search.trim().length > 0 ||
    filters.status !== '' ||
    filters.priority !== '' ||
    filters.projectId !== null;

  const projectOptions = projects.map((project) => ({
    value: String(project.id),
    label: project.name,
  }));

  return (
    <section className="filter-panel" aria-label="Filter and search tasks">
      <form
        className="filter-form"
        onSubmit={(event) => {
          event.preventDefault();
        }}
      >
        <TextInputField
          id="filter-search"
          type="search"
          label="Search tasks"
          placeholder="Title, description, assignee, or project..."
          value={filters.search}
          onChange={(event) =>
            onChange({ ...filters, search: event.target.value })
          }
        />

        <SelectField
          id="filter-status"
          label="Status"
          emptyOptionLabel="All statuses"
          options={TASK_STATUS_OPTIONS}
          value={filters.status}
          onChange={(event) => {
            const val = event.target.value;
            onChange({
              ...filters,
              status: isTaskStatus(val) ? val : '',
            });
          }}
        />

        <SelectField
          id="filter-priority"
          label="Priority"
          emptyOptionLabel="All priorities"
          options={TASK_PRIORITY_OPTIONS}
          value={filters.priority}
          onChange={(event) => {
            const val = event.target.value;
            onChange({
              ...filters,
              priority: isTaskPriority(val) ? val : '',
            });
          }}
        />

        <SelectField
          id="filter-project"
          label="Project"
          emptyOptionLabel="All projects"
          options={projectOptions}
          value={filters.projectId !== null ? String(filters.projectId) : ''}
          onChange={(event) => {
            const raw = event.target.value;
            const parsed = raw ? Number(raw) : null;
            onChange({
              ...filters,
              projectId:
                parsed !== null && Number.isInteger(parsed) && parsed > 0
                  ? parsed
                  : null,
            });
          }}
        />

        <div className="filter-actions">
          <Button
            type="button"
            variant="secondary"
            disabled={!hasActiveFilters}
            onClick={onReset}
          >
            Reset
          </Button>
        </div>
      </form>
    </section>
  );
}
