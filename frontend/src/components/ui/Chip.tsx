import type { ReactNode } from 'react';
import { categoryColorStyle } from '../../utils/theme';
import { CloseIcon } from './icons';

export interface ChipProps {
  children: ReactNode;
  active?: boolean;
  disabled?: boolean;
  colorHex?: string | null;
  onClick?: () => void;
  onRemove?: () => void;
  removeLabel?: string;
  className?: string;
  title?: string;
}

export function Chip({
  children,
  active = false,
  disabled = false,
  colorHex,
  onClick,
  onRemove,
  removeLabel = 'Remove filter',
  className,
  title,
}: ChipProps) {
  const classes = [
    'ui-chip',
    active ? 'ui-chip-active' : '',
    onClick ? 'ui-chip-btn' : '',
    className ?? '',
  ]
    .filter(Boolean)
    .join(' ');

  const content = (
    <>
      {colorHex && <span className="cat-dot" style={categoryColorStyle(colorHex)} />}
      <span>{children}</span>
    </>
  );

  if (onClick && !onRemove) {
    return (
      <button
        type="button"
        className={classes}
        disabled={disabled}
        aria-pressed={active}
        onClick={onClick}
        title={title}
      >
        {content}
      </button>
    );
  }

  return (
    <span className={classes} title={title}>
      {onClick ? (
        <button
          type="button"
          className="btn-ghost"
          style={{ border: 'none', padding: 0, cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: 8 }}
          disabled={disabled}
          aria-pressed={active}
          onClick={onClick}
        >
          {content}
        </button>
      ) : (
        content
      )}
      {onRemove && (
        <button
          type="button"
          className="ui-chip-remove"
          disabled={disabled}
          aria-label={removeLabel}
          onClick={onRemove}
        >
          <CloseIcon size={12} />
        </button>
      )}
    </span>
  );
}
