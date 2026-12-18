import type { ReactNode } from 'react';

export type StatDeltaDirection = 'up' | 'down' | 'flat';

export interface StatCardProps {
  label: ReactNode;
  value: ReactNode;
  delta?: ReactNode;
  deltaDirection?: StatDeltaDirection;
  subtext?: ReactNode;
  footer?: ReactNode;
  loading?: boolean;
  onClick?: () => void;
  disabled?: boolean;
  title?: string;
  id?: string;
}

export function StatCard({
  label,
  value,
  delta,
  deltaDirection = 'flat',
  subtext,
  footer,
  loading = false,
  onClick,
  disabled = false,
  title,
  id,
}: StatCardProps) {
  const deltaClass =
    deltaDirection === 'up'
      ? 'kpi-delta up'
      : deltaDirection === 'down'
        ? 'kpi-delta down'
        : 'kpi-delta flat';

  const body = (
    <>
      <span className="recon-label">{label}</span>
      {loading ? (
        <span className="ui-skeleton ui-skeleton-line" style={{ width: '68%', height: 24 }} aria-hidden="true" />
      ) : (
        <span className="kpi-value">{value}</span>
      )}
      {delta && !loading && <span className={deltaClass}>{delta}</span>}
      {subtext && !loading && <span className="kpi-sub">{subtext}</span>}
      {footer}
    </>
  );

  if (onClick) {
    return (
      <button
        id={id}
        type="button"
        className="surface kpi-card kpi-card-btn"
        disabled={disabled || loading}
        onClick={onClick}
        title={title}
      >
        {body}
      </button>
    );
  }

  return (
    <div id={id} className="surface kpi-card" title={title}>
      {body}
    </div>
  );
}
