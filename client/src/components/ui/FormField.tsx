import {
  useId,
  type InputHTMLAttributes,
  type ReactNode,
  type SelectHTMLAttributes,
  type TextareaHTMLAttributes,
} from 'react';

interface FieldWrapperProps {
  readonly id?: string;
  readonly label: string;
  readonly error?: string;
  readonly hint?: string;
  readonly children: (props: {
    readonly inputId: string;
    readonly describedBy: string | undefined;
  }) => ReactNode;
}

function FieldWrapper({ id, label, error, hint, children }: FieldWrapperProps) {
  const generatedId = useId();
  const inputId = id ?? generatedId;
  const hintId = hint ? `${inputId}-hint` : undefined;
  const errorId = error ? `${inputId}-error` : undefined;
  const describedBy = [hintId, errorId].filter(Boolean).join(' ') || undefined;

  return (
    <div className="form-field">
      <label className="form-label" htmlFor={inputId}>
        {label}
      </label>
      {children({ inputId, describedBy })}
      {hint && !error ? (
        <p id={hintId} className="form-hint">
          {hint}
        </p>
      ) : null}
      {error ? (
        <p id={errorId} className="form-error" role="alert">
          {error}
        </p>
      ) : null}
    </div>
  );
}

export interface TextFieldProps extends Omit<
  InputHTMLAttributes<HTMLInputElement>,
  'id'
> {
  readonly id?: string;
  readonly label: string;
  readonly error?: string;
  readonly hint?: string;
}

export function TextField({
  id,
  label,
  error,
  hint,
  className = '',
  ...rest
}: TextFieldProps) {
  return (
    <FieldWrapper id={id} label={label} error={error} hint={hint}>
      {({ inputId, describedBy }) => (
        <input
          id={inputId}
          className={`form-control ${className}`.trim()}
          aria-invalid={error ? 'true' : undefined}
          aria-describedby={describedBy}
          {...rest}
        />
      )}
    </FieldWrapper>
  );
}

export interface SelectFieldProps extends Omit<
  SelectHTMLAttributes<HTMLSelectElement>,
  'id'
> {
  readonly id?: string;
  readonly label: string;
  readonly error?: string;
  readonly hint?: string;
  readonly children: ReactNode;
}

export function SelectField({
  id,
  label,
  error,
  hint,
  className = '',
  children,
  ...rest
}: SelectFieldProps) {
  return (
    <FieldWrapper id={id} label={label} error={error} hint={hint}>
      {({ inputId, describedBy }) => (
        <select
          id={inputId}
          className={`form-control ${className}`.trim()}
          aria-invalid={error ? 'true' : undefined}
          aria-describedby={describedBy}
          {...rest}
        >
          {children}
        </select>
      )}
    </FieldWrapper>
  );
}

export interface TextareaFieldProps extends Omit<
  TextareaHTMLAttributes<HTMLTextAreaElement>,
  'id'
> {
  readonly id?: string;
  readonly label: string;
  readonly error?: string;
  readonly hint?: string;
}

export function TextareaField({
  id,
  label,
  error,
  hint,
  className = '',
  ...rest
}: TextareaFieldProps) {
  return (
    <FieldWrapper id={id} label={label} error={error} hint={hint}>
      {({ inputId, describedBy }) => (
        <textarea
          id={inputId}
          className={`form-control ${className}`.trim()}
          aria-invalid={error ? 'true' : undefined}
          aria-describedby={describedBy}
          {...rest}
        />
      )}
    </FieldWrapper>
  );
}
