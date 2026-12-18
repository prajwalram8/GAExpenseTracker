import type { ReactNode } from 'react';

export interface CardProps {
  title?: ReactNode;
  headingLevel?: 'h2' | 'h3';
  subtitle?: ReactNode;
  actions?: ReactNode;
  padding?: 'default' | 'none';
  className?: string;
  children: ReactNode;
}

export function Card({
  title,
  headingLevel = 'h2',
  subtitle,
  actions,
  padding = 'default',
  className,
  children,
}: CardProps) {
  const classes = [
    'ui-card',
    padding === 'default' ? 'ui-card-pad' : '',
    className ?? '',
  ]
    .filter(Boolean)
    .join(' ');

  const HeadingTag = headingLevel;

  return (
    <section className={classes}>
      {(title !== undefined || subtitle !== undefined || actions !== undefined) && (
        <div className="ui-card-header">
          <div>
            {title !== undefined && <HeadingTag className="ui-card-title">{title}</HeadingTag>}
            {subtitle !== undefined && <p className="ui-card-subtitle">{subtitle}</p>}
          </div>
          {actions !== undefined && <div className="ui-card-actions">{actions}</div>}
        </div>
      )}
      {children}
    </section>
  );
}
