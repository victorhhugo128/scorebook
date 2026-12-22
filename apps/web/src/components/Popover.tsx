import React, { useEffect, useRef, useState } from 'react';

export interface PopoverProps {
  /** Content of the button that opens the panel. */
  trigger: React.ReactNode;
  /** Name of the panel for screen readers. */
  label: string;
  title?: string;
  buttonClassName?: string;
  side?: 'top' | 'bottom';
  align?: 'start' | 'end';
  children: React.ReactNode | ((close: () => void) => React.ReactNode);
}

/** Button with a floating panel. Closes on Escape or on a click outside. */
export const Popover: React.FC<PopoverProps> = ({
  trigger,
  label,
  title,
  buttonClassName = 'btn',
  side = 'bottom',
  align = 'end',
  children,
}) => {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const buttonRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: PointerEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false);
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
  }, [open]);

  return (
    <div className="popover" ref={rootRef}>
      <button
        ref={buttonRef}
        type="button"
        className={`${buttonClassName}${open ? ' is-open' : ''}`}
        aria-expanded={open}
        aria-haspopup="dialog"
        title={title}
        onClick={() => setOpen((v) => !v)}
      >
        {trigger}
      </button>
      {open && (
        <div className={`popover-panel is-${side} is-${align}`} role="dialog" aria-label={label}>
          {typeof children === 'function' ? children(() => setOpen(false)) : children}
        </div>
      )}
    </div>
  );
};
