import type { ReactNode } from 'react';

interface KpiStatCardProps {
  label: ReactNode;
  value: ReactNode;
  footer?: ReactNode;
  onClick?: () => void;
  disabled?: boolean;
  title?: string;
}

export function KpiStatCard({
  label,
  value,
  footer,
  onClick,
  disabled = false,
  title,
}: KpiStatCardProps) {
  if (onClick) {
    return (
      <button
        type="button"
        className="surface kpi-card kpi-card-btn"
        disabled={disabled}
        onClick={onClick}
        title={title}
      >
        <span className="recon-label">{label}</span>
        <span className="kpi-value">{value}</span>
        {footer}
      </button>
    );
  }

  return (
    <div className="surface kpi-card" title={title}>
      <span className="recon-label">{label}</span>
      <span className="kpi-value">{value}</span>
      {footer}
    </div>
  );
}
