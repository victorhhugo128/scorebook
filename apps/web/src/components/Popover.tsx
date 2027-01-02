import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';

export interface PopoverProps {
  /** Content of the button that opens the panel. */
  trigger: React.ReactNode;
  /** Name of the panel for screen readers. */
  label: string;
  title?: string;
  buttonClassName?: string;
  side?: 'top' | 'bottom';
  align?: 'start' | 'end';
  /** With `onOpenChange`, for something else to open it as well. */
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  children: React.ReactNode | ((close: () => void) => React.ReactNode);
}

/** Kept free between a panel and the edge of the window. */
const EDGE_PX = 12;

/** Button with a floating panel. Closes on Escape or on a click outside. */
export const Popover: React.FC<PopoverProps> = ({
  trigger,
  label,
  title,
  buttonClassName = 'btn',
  side = 'bottom',
  align = 'end',
  open: givenOpen,
  onOpenChange,
  children,
}) => {
  const [ownOpen, setOwnOpen] = useState(false);
  const open = givenOpen ?? ownOpen;
  const setOpen = useCallback(
    (next: boolean) => {
      setOwnOpen(next);
      onOpenChange?.(next);
    },
    [onOpenChange],
  );
  const rootRef = useRef<HTMLDivElement | null>(null);
  const buttonRef = useRef<HTMLButtonElement | null>(null);
  const panelRef = useRef<HTMLDivElement | null>(null);

  // A button near an edge of the window would open a panel that goes past it. At every render, as the
  // content may change while it is open
  useLayoutEffect(() => {
    const panel = panelRef.current;
    if (!panel) return;
    panel.style.translate = '';
    const { left, right } = panel.getBoundingClientRect();
    const past = Math.max(0, right - (window.innerWidth - EDGE_PX));
    const shift = left - past < EDGE_PX ? EDGE_PX - left : -past;
    if (shift !== 0) panel.style.translate = `${shift}px`;
  });

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: PointerEvent) => {
      const root = rootRef.current;
      if (!root || root.contains(e.target as Node)) return;
      // A field that goes away with the panel never hears that it was left, and what was typed is lost
      const focused = document.activeElement;
      if (focused instanceof HTMLElement && root.contains(focused)) focused.blur();
      setOpen(false);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      setOpen(false);
      buttonRef.current?.focus();
    };
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open, setOpen]);

  return (
    <div className="popover" ref={rootRef}>
      <button
        ref={buttonRef}
        type="button"
        className={`${buttonClassName}${open ? ' is-open' : ''}`}
        aria-expanded={open}
        aria-haspopup="dialog"
        title={title}
        onClick={() => setOpen(!open)}
      >
        {trigger}
      </button>
      {open && (
        <div
          ref={panelRef}
          className={`popover-panel is-${side} is-${align}`}
          role="dialog"
          aria-label={label}
        >
          {typeof children === 'function' ? children(() => setOpen(false)) : children}
        </div>
      )}
    </div>
  );
};
