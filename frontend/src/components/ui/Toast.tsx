import type { ReactNode } from 'react';
import { AlertIcon, CheckIcon, CloseIcon, ErrorIcon, InfoIcon } from './icons';

export type ToastVariant = 'info' | 'success' | 'warning' | 'error';

export interface ToastItem {
  id: string;
  variant?: ToastVariant;
  title?: string;
  message: ReactNode;
  actionLabel?: string;
  onAction?: () => void;
}

export interface ToastProps {
  toast: ToastItem;
  onDismiss: (id: string) => void;
}

function toastIcon(variant: ToastVariant): ReactNode {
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

export function Toast({ toast, onDismiss }: ToastProps) {
  const variant = toast.variant ?? 'info';
  const toneClass =
    variant === 'success'
      ? 'ui-tone-success'
      : variant === 'warning'
        ? 'ui-tone-warning'
        : variant === 'error'
          ? 'ui-tone-error'
          : 'ui-tone-info';

  return (
    <div
      className={`ui-toast ${toneClass}`}
      role={variant === 'error' ? 'alert' : 'status'}
      aria-live={variant === 'error' ? 'assertive' : 'polite'}
    >
      <div className="ui-toast-content">
        <span style={{ marginTop: 2, display: 'inline-flex' }}>{toastIcon(variant)}</span>
        <div style={{ minWidth: 0 }}>
          {toast.title && <div className="ui-toast-title">{toast.title}</div>}
          <div>{toast.message}</div>
        </div>
      </div>
      <div className="ui-toast-actions">
        {toast.actionLabel && toast.onAction && (
          <button
            type="button"
            className="btn btn-sm"
            onClick={toast.onAction}
          >
            {toast.actionLabel}
          </button>
        )}
        <button
          type="button"
          className="ui-icon-btn"
          aria-label="Close notification"
          onClick={() => onDismiss(toast.id)}
        >
          <CloseIcon size={14} />
        </button>
      </div>
    </div>
  );
}

export interface ToastRegionProps {
  toasts: ToastItem[];
  onDismiss: (id: string) => void;
}

export function ToastRegion({ toasts, onDismiss }: ToastRegionProps) {
  if (toasts.length === 0) return null;
  return (
    <div className="ui-toast-region" aria-label="Notifications">
      {toasts.map((item) => (
        <Toast key={item.id} toast={item} onDismiss={onDismiss} />
      ))}
    </div>
  );
}
