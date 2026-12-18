import { type KeyboardEvent, type ReactNode, useEffect, useId, useRef, useState } from 'react';
import { CheckIcon, ChevronDownIcon } from './icons';

export type MenuEntry =
  | {
      type: 'section';
      id: string;
      label: string;
    }
  | {
      type: 'divider';
      id: string;
    }
  | {
      type?: 'item';
      id: string;
      label: string;
      icon?: ReactNode;
      checked?: boolean;
      danger?: boolean;
      disabled?: boolean;
      onSelect: () => void;
    };

export interface MenuProps {
  triggerLabel: string;
  triggerIcon?: ReactNode;
  triggerId?: string;
  triggerAriaLabel?: string;
  align?: 'left' | 'right';
  items: MenuEntry[];
  size?: 'sm' | 'md';
}

export function Menu({
  triggerLabel,
  triggerIcon,
  triggerId,
  triggerAriaLabel,
  align = 'right',
  items,
  size = 'sm',
}: MenuProps) {
  const [open, setOpen] = useState(false);
  const menuId = useId();
  const rootRef = useRef<HTMLDivElement | null>(null);
  const menuPanelRef = useRef<HTMLDivElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const openDirectionRef = useRef<'first' | 'last'>('first');
  const restoreTriggerFocusRef = useRef(false);

  function getEnabledMenuButtons(): HTMLButtonElement[] {
    if (!menuPanelRef.current) return [];
    return Array.from(
      menuPanelRef.current.querySelectorAll<HTMLButtonElement>(
        'button[role="menuitem"]:not([disabled]), button[role="menuitemcheckbox"]:not([disabled])',
      ),
    );
  }

  useEffect(() => {
    if (!open) {
      if (restoreTriggerFocusRef.current) {
        restoreTriggerFocusRef.current = false;
        triggerRef.current?.focus();
      }
      return;
    }

    const enabledButtons = getEnabledMenuButtons();
    if (enabledButtons.length > 0) {
      const target =
        openDirectionRef.current === 'last'
          ? enabledButtons[enabledButtons.length - 1]
          : enabledButtons[0];
      target.focus();
    }

    const onPointerDown = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        restoreTriggerFocusRef.current = false;
        setOpen(false);
      }
    };

    const onDocKeyDown = (e: globalThis.KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        restoreTriggerFocusRef.current = true;
        setOpen(false);
      }
    };

    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onDocKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onDocKeyDown);
    };
  }, [open]);

  function handleTriggerClick() {
    if (open) {
      restoreTriggerFocusRef.current = false;
      setOpen(false);
    } else {
      openDirectionRef.current = 'first';
      setOpen(true);
    }
  }

  function handleTriggerKeyDown(e: KeyboardEvent<HTMLButtonElement>) {
    if (e.key === 'ArrowDown' || e.key === 'Enter' || e.key === ' ') {
      if (!open) {
        e.preventDefault();
        openDirectionRef.current = 'first';
        setOpen(true);
      }
    } else if (e.key === 'ArrowUp' && !open) {
      e.preventDefault();
      openDirectionRef.current = 'last';
      setOpen(true);
    }
  }

  function handleMenuKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    const enabledButtons = getEnabledMenuButtons();
    if (enabledButtons.length === 0) return;

    const currentIdx = enabledButtons.indexOf(document.activeElement as HTMLButtonElement);

    if (e.key === 'ArrowDown') {
      e.preventDefault();
      const next = enabledButtons[(currentIdx + 1) % enabledButtons.length];
      next.focus();
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      const prevIdx = currentIdx <= 0 ? enabledButtons.length - 1 : currentIdx - 1;
      enabledButtons[prevIdx].focus();
    } else if (e.key === 'Home') {
      e.preventDefault();
      enabledButtons[0].focus();
    } else if (e.key === 'End') {
      e.preventDefault();
      enabledButtons[enabledButtons.length - 1].focus();
    } else if (e.key === 'Tab') {
      restoreTriggerFocusRef.current = false;
      setOpen(false);
    }
  }

  const sizeClass = size === 'sm' ? 'ui-btn-sm' : '';
  const triggerClasses = ['ui-btn', 'ui-btn-secondary', sizeClass]
    .filter(Boolean)
    .join(' ');

  return (
    <div ref={rootRef} className="ui-menu-root">
      <button
        ref={triggerRef}
        id={triggerId}
        type="button"
        className={triggerClasses}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        aria-label={triggerAriaLabel}
        onClick={handleTriggerClick}
        onKeyDown={handleTriggerKeyDown}
      >
        {triggerIcon}
        <span>{triggerLabel}</span>
        <ChevronDownIcon size={14} />
      </button>

      {open && (
        <div
          ref={menuPanelRef}
          id={menuId}
          role="menu"
          className={`ui-menu-panel ${align === 'left' ? 'ui-menu-left' : 'ui-menu-right'}`}
          onKeyDown={handleMenuKeyDown}
        >
          {items.map((item) => {
            if (item.type === 'section') {
              return (
                <div key={item.id} className="ui-menu-section-label" role="presentation">
                  {item.label}
                </div>
              );
            }
            if (item.type === 'divider') {
              return <div key={item.id} className="ui-menu-divider" role="separator" />;
            }

            const hasCheck = item.checked !== undefined;
            const roleAttr = hasCheck ? 'menuitemcheckbox' : 'menuitem';

            return (
              <button
                key={item.id}
                type="button"
                role={roleAttr}
                aria-checked={hasCheck ? item.checked : undefined}
                disabled={item.disabled}
                className={`ui-menu-item${item.danger ? ' ui-menu-item-danger' : ''}`}
                onClick={() => {
                  if (item.disabled) return;
                  item.onSelect();
                  restoreTriggerFocusRef.current = true;
                  setOpen(false);
                }}
              >
                <span className="ui-menu-item-main">
                  {item.icon}
                  <span>{item.label}</span>
                </span>
                {item.checked && (
                  <span className="ui-menu-check" aria-hidden="true">
                    <CheckIcon size={14} />
                  </span>
                )}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
