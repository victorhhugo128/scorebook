import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { menuPlace } from '../menu-place';
import { Icon, type IconName } from './Icon';

export interface MenuAction {
  label: string;
  /** The keys that do the same. */
  hint?: string;
  icon?: IconName;
  title?: string;
  /** For what is on or off. */
  checked?: boolean;
  disabled?: boolean;
  danger?: boolean;
  /** Leaves the menu open, for another list to take the place of this one. */
  keepsOpen?: boolean;
  onSelect: () => void;
}

export interface ContextMenuProps {
  x: number;
  y: number;
  /** What the menu is about. */
  label: string;
  /** Groups of actions, with a line between them. */
  groups: ReadonlyArray<readonly MenuAction[]>;
  /** Opened with the keyboard, it starts on the first action. */
  byKeyboard?: boolean;
  onClose: () => void;
}

/** Menu at the pointer. Closes on Escape, Tab, a click outside or when the page moves under it. */
export const ContextMenu: React.FC<ContextMenuProps> = ({
  x,
  y,
  label,
  groups,
  byKeyboard = false,
  onClose,
}) => {
  const ref = useRef<HTMLDivElement | null>(null);
  /** What had the focus, to have it back; read before the menu takes it. */
  const cameFrom = useRef(document.activeElement as HTMLElement | null);
  const [place, setPlace] = useState<{ left: number; top: number } | null>(null);

  // Again for another list, which may be longer
  useLayoutEffect(() => {
    const { width, height } = ref.current!.getBoundingClientRect();
    setPlace(menuPlace({ x, y }, { width, height }, { width: innerWidth, height: innerHeight }));
  }, [x, y, label]);

  const actions = () =>
    Array.from(ref.current?.querySelectorAll<HTMLButtonElement>('button:not(:disabled)') ?? []);

  const startsOnFirst = useRef(byKeyboard);
  useEffect(() => {
    const first = startsOnFirst.current ? actions()[0] : undefined;
    (first ?? ref.current)?.focus({ preventScroll: true });
  }, [label]);

  useEffect(() => {
    const before = cameFrom.current;
    return () => {
      if (before?.isConnected && before !== document.body) before.focus({ preventScroll: true });
    };
  }, []);

  useEffect(() => {
    const isInside = (e: Event) => ref.current?.contains(e.target as Node);
    const onPointerDown = (e: PointerEvent) => {
      if (isInside(e)) return;
      onClose();
      if (e.button !== 0) return;
      // The click that closes the menu does nothing else, as with the menus of the system
      e.stopPropagation();
      const swallow = (click: MouseEvent) => {
        click.stopPropagation();
        click.preventDefault();
      };
      window.addEventListener('click', swallow, { capture: true, once: true });
      const release = () =>
        window.setTimeout(() => window.removeEventListener('click', swallow, { capture: true }));
      window.addEventListener('pointerup', release, { once: true });
      window.addEventListener('pointercancel', release, { once: true });
    };
    const onMoved = (e: Event) => {
      if (!isInside(e)) onClose();
    };
    window.addEventListener('pointerdown', onPointerDown, true);
    window.addEventListener('wheel', onMoved, { capture: true, passive: true });
    window.addEventListener('resize', onClose);
    window.addEventListener('blur', onClose);
    return () => {
      window.removeEventListener('pointerdown', onPointerDown, true);
      window.removeEventListener('wheel', onMoved, true);
      window.removeEventListener('resize', onClose);
      window.removeEventListener('blur', onClose);
    };
  }, [onClose]);

  const onKeyDown = (e: React.KeyboardEvent) => {
    // The keys of the player and of the review wait until it closes
    e.stopPropagation();
    if (e.key === 'Escape' || e.key === 'Tab') {
      e.preventDefault();
      onClose();
      return;
    }
    const list = actions();
    const at = list.indexOf(document.activeElement as HTMLButtonElement);
    const next = {
      ArrowDown: at + 1 < list.length ? at + 1 : 0,
      ArrowUp: at > 0 ? at - 1 : list.length - 1,
      Home: 0,
      End: list.length - 1,
    }[e.key];
    if (next === undefined) return;
    e.preventDefault();
    list[next]?.focus();
  };

  return (
    <div
      ref={ref}
      className="context-menu"
      role="menu"
      aria-label={label}
      tabIndex={-1}
      // Not with `visibility`, which would keep the focus out until it is measured
      style={place ?? { left: x, top: y, opacity: 0 }}
      onKeyDown={onKeyDown}
      onContextMenu={(e) => e.preventDefault()}
    >
      <div className="menu-heading">{label}</div>
      {groups
        .filter((group) => group.length > 0)
        .map((group, i) => (
          <React.Fragment key={i}>
            {i > 0 && <div className="menu-separator" role="separator" />}
            {group.map((action) => (
              <button
                key={action.label}
                type="button"
                role={action.checked === undefined ? 'menuitem' : 'menuitemcheckbox'}
                aria-checked={action.checked}
                className={`menu-item${action.danger ? ' is-danger' : ''}`}
                disabled={action.disabled}
                title={action.title}
                tabIndex={-1}
                onPointerMove={(e) => e.currentTarget.focus({ preventScroll: true })}
                onClick={() => {
                  if (!action.keepsOpen) onClose();
                  action.onSelect();
                }}
              >
                <span className="menu-item-icon">
                  {action.checked ? (
                    <Icon name="check" />
                  ) : (
                    action.icon && <Icon name={action.icon} />
                  )}
                </span>
                {action.label}
                {action.hint && (
                  <span className="menu-count" aria-hidden="true">
                    {action.hint}
                  </span>
                )}
              </button>
            ))}
          </React.Fragment>
        ))}
    </div>
  );
};
