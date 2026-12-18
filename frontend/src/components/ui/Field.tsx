import type { InputHTMLAttributes, ReactNode } from 'react';

export interface FieldProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'id'> {
  id: string;
  label: string;
  hint?: string;
  error?: string | null;
  compact?: boolean;
  hideLabel?: boolean;
  leftAddon?: ReactNode;
  rightAddon?: ReactNode;
  containerClassName?: string;
}

export function Field({
  id,
  label,
  hint,
  error,
  compact = false,
  hideLabel = false,
  leftAddon,
  rightAddon,
  containerClassName,
  className,
  disabled,
  children,
  ...rest
}: FieldProps) {
  const hintId = hint ? `${id}-hint` : undefined;
  const errorId = error ? `${id}-error` : undefined;
  const describedBy = [errorId, hintId].filter(Boolean).join(' ') || undefined;

  const boxClasses = [
    'ui-field-box',
    compact ? 'ui-field-box-compact' : '',
    error ? 'ui-field-box-error' : '',
    disabled ? 'ui-field-box-disabled' : '',
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <div className={containerClassName ? `ui-field ${containerClassName}` : 'ui-field'}>
      <label htmlFor={id} className={hideLabel ? 'sr-only' : 'ui-field-label'}>
        {label}
      </label>
      <div className={boxClasses}>
        {leftAddon && <span className="ui-field-addon">{leftAddon}</span>}
        {children ?? (
          <input
            id={id}
            disabled={disabled}
            aria-invalid={error ? true : undefined}
            aria-describedby={describedBy}
            className={className ? `ui-field-control ${className}` : 'ui-field-control'}
            {...rest}
          />
        )}
        {rightAddon && <span className="ui-field-addon">{rightAddon}</span>}
      </div>
      {error && (
        <span id={errorId} className="ui-field-error" role="alert">
          {error}
        </span>
      )}
      {hint && !error && (
        <span id={hintId} className="ui-field-hint">
          {hint}
        </span>
      )}
    </div>
  );
}
