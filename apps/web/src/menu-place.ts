export interface Size {
  width: number;
  height: number;
}

const MARGIN = 8;

/**
 * Where a menu asked for at a point goes: from it to the right and down, to the other side when
 * there is no room, and always inside the window.
 */
export function menuPlace(
  at: { x: number; y: number },
  menu: Size,
  view: Size,
): { left: number; top: number } {
  const fit = (start: number, size: number, room: number) => {
    const fits = start + size + MARGIN <= room;
    return Math.max(MARGIN, Math.min(fits ? start : start - size, room - size - MARGIN));
  };
  return { left: fit(at.x, menu.width, view.width), top: fit(at.y, menu.height, view.height) };
}
