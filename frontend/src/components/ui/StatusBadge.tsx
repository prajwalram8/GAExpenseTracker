import type { ReactNode } from 'react';
import { AlertIcon, CheckIcon, ClockIcon, ErrorIcon } from './icons';

export type StatusVariant = 'verified' | 'warning' | 'error' | 'neutral';

export interface StatusBadgeProps {
  variant: StatusVariant;
  children: ReactNode;
  icon?: ReactNode;
  className?: string;
  title?: string;
}

function defaultIcon(variant: StatusVariant): ReactNode {
  switch (variant) {
    case 'verified':
      return <CheckIcon size={13} />;
    case 'warning':
      return <AlertIcon size={13} />;
    case 'error':
      return <ErrorIcon size={13} />;
    default:
      return <ClockIcon size={13} />;
  }
}

export function StatusBadge({
  variant,
  children,
  icon,
  className,
  title,
}: StatusBadgeProps) {
  const variantClass =
    variant === 'verified'
      ? 'ui-status-verified'
      : variant === 'warning'
        ? 'ui-status-warning'
        : variant === 'error'
          ? 'ui-status-error'
          : 'ui-status-neutral';

  const classes = ['ui-status-badge', variantClass, className ?? '']
    .filter(Boolean)
    .join(' ');

  return (
    <span className={classes} title={title}>
      {icon !== undefined ? icon : defaultIcon(variant)}
      <span>{children}</span>
    </span>
  );
}
