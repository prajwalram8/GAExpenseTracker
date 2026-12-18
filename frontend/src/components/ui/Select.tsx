import type { ReactNode, SelectHTMLAttributes } from 'react';

export interface SelectProps extends SelectHTMLAttributes<HTMLSelectElement> {
  id: string;
  label?: string;
  hint?: string;
  error?: string | null;
  compact?: boolean;
  hideLabel?: boolean;
  containerClassName?: string;
  children: ReactNode;
}

export function Select({
  id,
  label,
  hint,
  error,
  compact = false,
  hideLabel = false,
  containerClassName,
  className,
  disabled,
  children,
  ...rest
}: SelectProps) {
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
      {label && (
        <label htmlFor={id} className={hideLabel ? 'sr-only' : 'ui-field-label'}>
          {label}
        </label>
      )}
      <div className={boxClasses}>
        <select
          id={id}
          disabled={disabled}
          aria-invalid={error ? true : undefined}
          aria-describedby={describedBy}
          className={className ? `ui-field-control ${className}` : 'ui-field-control'}
          {...rest}
        >
          {children}
        </select>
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
