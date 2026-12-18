import { forwardRef, type ButtonHTMLAttributes, type ReactNode } from 'react';
import { SpinnerIcon } from './icons';

export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger';
export type ButtonSize = 'md' | 'sm';

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  loading?: boolean;
  leftIcon?: ReactNode;
  rightIcon?: ReactNode;
  fullWidth?: boolean;
}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  {
    variant = 'secondary',
    size = 'md',
    loading = false,
    leftIcon,
    rightIcon,
    fullWidth = false,
    disabled,
    type = 'button',
    className,
    children,
    ...rest
  },
  ref,
) {
  const variantClass =
    variant === 'primary'
      ? 'ui-btn-primary'
      : variant === 'ghost'
        ? 'ui-btn-ghost'
        : variant === 'danger'
          ? 'ui-btn-danger'
          : 'ui-btn-secondary';

  const classes = [
    'ui-btn',
    variantClass,
    size === 'sm' ? 'ui-btn-sm' : '',
    fullWidth ? 'ui-btn-full' : '',
    loading ? 'ui-btn-loading' : '',
    className ?? '',
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <button
      ref={ref}
      type={type}
      className={classes}
      disabled={Boolean(disabled || loading)}
      aria-busy={loading || undefined}
      {...rest}
    >
      {loading ? <SpinnerIcon size={size === 'sm' ? 14 : 16} /> : leftIcon}
      {children}
      {!loading && rightIcon}
    </button>
  );
});
