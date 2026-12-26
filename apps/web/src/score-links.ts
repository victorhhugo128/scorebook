import type { EventLink, Link } from '@epart/core';

export interface Point {
  x: number;
  y: number;
}

/**
 * Two notes joined on a staff. When they are in different measures each one draws its own half, so
 * the side that is missing is the barline: it keeps the height of the other note, which is what
 * makes the halves meet.
 */
export interface LinkEnds {
  from: Point;
  to: Point;
  /** Which of the ends is a barline. */
  cut?: 'from' | 'to';
}

/** How high an arc goes above the notes, and how thick it is in the middle. */
const ARC_HEIGHT = 7;
const ARC_BODY = 2;
/** From the middle of a note to the end of an arc. */
const ARC_LIFT = 6;
/** The least a line goes up or down from end to end, so that it does not look like a tie. */
const SLIDE_RISE = 7;

/** A curve from a point to another, bent towards a third one. */
export interface Bend {
  from: Point;
  bend: Point;
  to: Point;
}

/** The arc over two notes; half of it when one of them is beyond the barline. */
export function arcOver({ from, to, cut }: LinkEnds): Bend {
  const start = { x: from.x, y: from.y - ARC_LIFT };
  const end = { x: to.x, y: to.y - ARC_LIFT };
  const middle = (start.y + end.y) / 2;
  // Where a curve bent to twice this height has its top
  const top = middle - ARC_HEIGHT;
  if (!cut) {
    return { from: start, bend: { x: (start.x + end.x) / 2, y: middle - 2 * ARC_HEIGHT }, to: end };
  }
  // Level at the barline, where the other half goes on
  const bend = { x: (start.x + end.x) / 2, y: top };
  return cut === 'from'
    ? { from: { x: start.x, y: top }, bend, to: end }
    : { from: start, bend, to: { x: end.x, y: top } };
}

/** The line between two notes, or its half, always going the way of the pitch. */
export function slideLine({ from, to, cut }: LinkEnds, direction: 1 | -1): { from: Point; to: Point } {
  const middle = (from.y + to.y) / 2;
  const rise = Math.max(SLIDE_RISE, (from.y - to.y) * direction) * direction;
  const start = { x: from.x, y: middle + rise / 2 };
  const end = { x: to.x, y: middle - rise / 2 };
  return {
    from: cut === 'from' ? { x: from.x, y: middle } : start,
    to: cut === 'to' ? { x: to.x, y: middle } : end,
  };
}

/** The letter of an arc; a slide is told by its line. */
export function linkLetter({ link, direction }: Pick<EventLink, 'link' | 'direction'>): string | null {
  if (link === 'slide') return null;
  return direction > 0 ? 'H' : 'P';
}

/** What is needed of VexFlow to draw with. */
export interface LinkPen {
  openGroup(cls?: string): unknown;
  closeGroup(): void;
  save(): unknown;
  restore(): unknown;
  beginPath(): unknown;
  moveTo(x: number, y: number): unknown;
  lineTo(x: number, y: number): unknown;
  quadraticCurveTo(cpx: number, cpy: number, x: number, y: number): unknown;
  closePath(): unknown;
  fill(): unknown;
  stroke(): unknown;
  setFillStyle(style: string): unknown;
  setStrokeStyle(style: string): unknown;
  setLineWidth(width: number): unknown;
}

const LINK_CLASSES: Record<Link, string> = { legato: 'legato-link', slide: 'slide-link' };

/** Draws the arc or the line of each of the tones that are linked. */
export function drawLink(
  pen: LinkPen,
  { link, direction }: Pick<EventLink, 'link' | 'direction'>,
  tones: readonly LinkEnds[],
  color: string,
): void {
  pen.save();
  pen.openGroup(LINK_CLASSES[link]);
  pen.setFillStyle(color);
  pen.setStrokeStyle(color);
  pen.setLineWidth(1.5);
  for (const ends of tones) {
    pen.beginPath();
    if (link === 'slide') {
      const line = slideLine(ends, direction);
      pen.moveTo(line.from.x, line.from.y);
      pen.lineTo(line.to.x, line.to.y);
      pen.stroke();
    } else {
      const { from, bend, to } = arcOver(ends);
      // Thin at the notes and thick at the top, which for half an arc is at the barline
      const [startBody, endBody] = [ends.cut === 'from' ? ARC_BODY : 0, ends.cut === 'to' ? ARC_BODY : 0];
      const body = ends.cut ? ARC_BODY : 2 * ARC_BODY;
      pen.moveTo(from.x, from.y);
      pen.quadraticCurveTo(bend.x, bend.y, to.x, to.y);
      pen.lineTo(to.x, to.y + endBody);
      pen.quadraticCurveTo(bend.x, bend.y + body, from.x, from.y + startBody);
      pen.closePath();
      pen.fill();
    }
  }
  pen.closeGroup();
  pen.restore();
}
