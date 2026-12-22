/** Vertical extent of something, in the coordinates of the scrolled content. */
export interface Extent {
  top: number;
  bottom: number;
}

const MARGIN = 12;

/**
 * The measure played after the current one, when it is on another line; null when the music stays
 * on this line or ends. `tops` has the vertical position of every measure.
 */
export function findUpcomingLine(
  tops: readonly number[],
  current: number,
  loop: { enabled: boolean; start: number; end: number },
): number | null {
  const next = loop.enabled && current >= loop.end ? loop.start : current + 1;
  if (next >= tops.length || Math.abs(tops[next] - tops[current]) <= 2) return null;
  return next;
}

/**
 * Where to scroll so the current line and the next one can be read; null when they already can.
 * When both do not fit, the current line wins and the next one shows as much as possible.
 */
export function followScrollTop(
  view: { top: number; height: number },
  current: Extent,
  next: Extent | null,
): number | null {
  const both = next && {
    top: Math.min(current.top, next.top),
    bottom: Math.max(current.bottom, next.bottom),
  };
  const fits = ({ top, bottom }: Extent) => bottom - top <= view.height;
  let target: Extent = current;
  if (both && fits(both)) target = both;
  else if (next && next.top > current.top) {
    target = { top: current.top, bottom: current.top + view.height };
  }

  if (target.top >= view.top && target.bottom <= view.top + view.height) return null;
  // Keeps what is above the score, such as the fretboard, on screen for as long as possible
  const scrollTop = Math.min(target.top - MARGIN, target.bottom + MARGIN - view.height);
  return Math.max(0, fits(target) ? scrollTop : target.top - MARGIN);
}
