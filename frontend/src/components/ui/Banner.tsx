import type { ReactNode } from 'react';
import { AlertIcon, CheckIcon, CloseIcon, ErrorIcon, InfoIcon } from './icons';

export type BannerVariant = 'info' | 'success' | 'warning' | 'error';

export interface BannerProps {
  variant?: BannerVariant;
  title?: ReactNode;
  action?: ReactNode;
  onDismiss?: () => void;
  children: ReactNode;
  className?: string;
}

function bannerIcon(variant: BannerVariant): ReactNode {
  switch (variant) {
    case 'success':
      return <CheckIcon size={16} />;
    case 'warning':
      return <AlertIcon size={16} />;
    case 'error':
      return <ErrorIcon size={16} />;
    default:
      return <InfoIcon size={16} />;
  }
}

export function Banner({
  variant = 'info',
  title,
  action,
  onDismiss,
  children,
  className,
}: BannerProps) {
  const toneClass =
    variant === 'success'
      ? 'ui-tone-success'
      : variant === 'warning'
        ? 'ui-tone-warning'
        : variant === 'error'
          ? 'ui-tone-error'
          : 'ui-tone-info';

  const classes = ['ui-banner', toneClass, className ?? ''].filter(Boolean).join(' ');
  const role = variant === 'error' ? 'alert' : 'status';

  return (
    <div className={classes} role={role}>
      <div className="ui-banner-content">
        <span style={{ marginTop: 2, display: 'inline-flex' }}>{bannerIcon(variant)}</span>
        <div style={{ minWidth: 0 }}>
          {title && <div className="ui-banner-title">{title}</div>}
          <div>{children}</div>
        </div>
      </div>
      {(action || onDismiss) && (
        <div className="ui-banner-actions">
          {action}
          {onDismiss && (
            <button
              type="button"
              className="ui-icon-btn"
              aria-label="Dismiss notice"
              onClick={onDismiss}
            >
              <CloseIcon size={14} />
            </button>
          )}
        </div>
      )}
    </div>
  );
}
