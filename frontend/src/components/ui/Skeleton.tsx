import type { CSSProperties } from 'react';

export interface SkeletonProps {
  variant?: 'line' | 'block' | 'card';
  width?: string | number;
  height?: string | number;
  count?: number;
  className?: string;
}

export function Skeleton({
  variant = 'line',
  width,
  height,
  count = 1,
  className,
}: SkeletonProps) {
  const variantClass =
    variant === 'card'
      ? 'ui-skeleton-card'
      : variant === 'block'
        ? 'ui-skeleton-block'
        : 'ui-skeleton-line';

  const classes = ['ui-skeleton', variantClass, className ?? '']
    .filter(Boolean)
    .join(' ');

  const style: CSSProperties | undefined =
    width !== undefined || height !== undefined ? { width, height } : undefined;

  if (count <= 1) {
    return <div className={classes} style={style} aria-hidden="true" />;
  }

  return (
    <div className="ui-skeleton-stack" aria-hidden="true">
      {Array.from({ length: count }, (_, idx) => (
        <div key={idx} className={classes} style={style} />
      ))}
    </div>
  );
}
