import {
  isProjectStatus,
  PROJECT_STATUS_OPTIONS,
  type ProjectStatus,
} from '@ransora/shared';

import {
  SelectField,
  TextAreaField,
  TextInputField,
} from '../common/FormFields';

export interface ProjectFormDraft {
  readonly name: string;
  readonly description: string;
  readonly status: ProjectStatus;
}

export interface ProjectFormFieldsProps {
  readonly draft: ProjectFormDraft;
  readonly disabled?: boolean;
  readonly onChange: (next: ProjectFormDraft) => void;
}

/**
 * Reusable controlled form fields for creating or editing a relational Project.
 */
export function ProjectFormFields({
  draft,
  disabled = false,
  onChange,
}: ProjectFormFieldsProps) {
  return (
    <>
      <div className="form-row">
        <TextInputField
          id="project-form-name"
          label="Project Name"
          required
          maxLength={80}
          placeholder="e.g. Telemetry Pipeline"
          value={draft.name}
          disabled={disabled}
          onChange={(event) => onChange({ ...draft, name: event.target.value })}
        />

        <SelectField
          id="project-form-status"
          label="Project Status"
          options={PROJECT_STATUS_OPTIONS}
          value={draft.status}
          disabled={disabled}
          onChange={(event) => {
            const val = event.target.value;
            if (isProjectStatus(val)) {
              onChange({ ...draft, status: val });
            }
          }}
        />
      </div>

      <TextAreaField
        id="project-form-description"
        label="Description"
        maxLength={500}
        placeholder="Describe project scope or deliverables..."
        value={draft.description}
        disabled={disabled}
        onChange={(event) =>
          onChange({ ...draft, description: event.target.value })
        }
      />
    </>
  );
}
