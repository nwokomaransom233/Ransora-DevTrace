import type {
  InputHTMLAttributes,
  ReactNode,
  SelectHTMLAttributes,
  TextareaHTMLAttributes,
} from 'react';

export interface FormFieldShellProps {
  readonly id: string;
  readonly label: string;
  readonly required?: boolean;
  readonly error?: string;
  readonly children: ReactNode;
}

/**
 * Accessible form field wrapper pairing a label, required indicator, and
 * polite validation error message.
 */
export function FormFieldShell({
  id,
  label,
  required = false,
  error,
  children,
}: FormFieldShellProps) {
  return (
    <div className="form-field">
      <label className="form-label" htmlFor={id}>
        {label}
        {required ? (
          <>
            {' '}
            <span className="required-mark" aria-hidden="true">
              *
            </span>
          </>
        ) : null}
      </label>
      {children}
      {error ? (
        <p id={`${id}-error`} className="field-error" aria-live="polite">
          {error}
        </p>
      ) : null}
    </div>
  );
}

export interface TextInputFieldProps extends InputHTMLAttributes<HTMLInputElement> {
  readonly id: string;
  readonly label: string;
  readonly error?: string;
}

export function TextInputField({
  id,
  label,
  required,
  error,
  className = '',
  ...rest
}: TextInputFieldProps) {
  return (
    <FormFieldShell id={id} label={label} required={required} error={error}>
      <input
        id={id}
        required={required}
        aria-invalid={error ? 'true' : undefined}
        aria-describedby={error ? `${id}-error` : undefined}
        className={`form-control ${error ? 'has-error' : ''} ${className}`.trim()}
        {...rest}
      />
    </FormFieldShell>
  );
}

export interface SelectOption {
  readonly value: string;
  readonly label: string;
}

export interface SelectFieldProps extends SelectHTMLAttributes<HTMLSelectElement> {
  readonly id: string;
  readonly label: string;
  readonly options: readonly SelectOption[];
  readonly emptyOptionLabel?: string;
  readonly error?: string;
}

export function SelectField({
  id,
  label,
  options,
  emptyOptionLabel,
  required,
  error,
  className = '',
  ...rest
}: SelectFieldProps) {
  return (
    <FormFieldShell id={id} label={label} required={required} error={error}>
      <select
        id={id}
        required={required}
        aria-invalid={error ? 'true' : undefined}
        aria-describedby={error ? `${id}-error` : undefined}
        className={`form-control ${error ? 'has-error' : ''} ${className}`.trim()}
        {...rest}
      >
        {emptyOptionLabel !== undefined ? (
          <option value="">{emptyOptionLabel}</option>
        ) : null}
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
    </FormFieldShell>
  );
}

export interface TextAreaFieldProps
  extends TextareaHTMLAttributes<HTMLTextAreaElement> {
  readonly id: string;
  readonly label: string;
  readonly error?: string;
}

export function TextAreaField({
  id,
  label,
  required,
  error,
  className = '',
  ...rest
}: TextAreaFieldProps) {
  return (
    <FormFieldShell id={id} label={label} required={required} error={error}>
      <textarea
        id={id}
        required={required}
        aria-invalid={error ? 'true' : undefined}
        aria-describedby={error ? `${id}-error` : undefined}
        className={`form-control ${error ? 'has-error' : ''} ${className}`.trim()}
        {...rest}
      />
    </FormFieldShell>
  );
}
