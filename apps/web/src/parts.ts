import type { MeasureCopy, Part } from '@epart/core';

/** First and last measures of a stretch, 0-based. */
export type MeasureRange = Pick<Part, 'start' | 'end'>;

export const rangeLabel = ({ start, end }: MeasureRange) =>
  start === end ? `${start + 1}` : `${start + 1} a ${end + 1}`;

export const partAt = (parts: readonly Part[], measure: number) =>
  parts.find(({ start, end }) => measure >= start && measure <= end);

const sameRange = (a: MeasureRange, b: MeasureRange) => a.start === b.start && a.end === b.end;

/** The whole piece in stretches: its parts, and what is between them, without a name. */
export function mapSegments(
  parts: readonly Part[],
  measureCount: number,
): Array<MeasureRange & { part: Part | null }> {
  const segments: Array<MeasureRange & { part: Part | null }> = [];
  let next = 0;
  for (const part of parts) {
    if (part.start > next) segments.push({ part: null, start: next, end: part.start - 1 });
    segments.push({ part, start: part.start, end: part.end });
    next = part.end + 1;
  }
  if (next < measureCount) segments.push({ part: null, start: next, end: measureCount - 1 });
  return segments;
}

/** Colors of the theme that are easy to tell apart, in the order the names show up. */
const COLORS = [
  'tonic',
  'secondary-dominant',
  'dominant',
  'subdominant',
  'tritone-sub',
  'blues',
  'modal-interchange',
];

export function partColors(parts: readonly Part[]): Map<string, string> {
  const names = [...new Set(parts.map((part) => part.name))];
  return new Map(names.map((name, i) => [name, `var(--epart-function-${COLORS[i % COLORS.length]})`]));
}

const USUAL_NAMES = ['Intro', 'Verso', 'Refrão', 'Ponte', 'Solo', 'Final'];

/** Names to pick from: the ones of the piece first, then the next letter and the usual ones. */
export function suggestedNames(parts: readonly Part[]): string[] {
  const used = [...new Set(parts.map((part) => part.name))];
  const letter = [...'ABCDEFGHIJKLMNOPQRSTUVWXYZ'].find((l) => !used.includes(l));
  return [...new Set([...used, ...(letter ? [letter] : []), ...USUAL_NAMES])];
}

/**
 * What the tools are about: the stretch that can become a part, and the part that can be changed.
 * Notes picked in several measures say more than the loop, which may just be what is playing.
 */
export function partTarget(
  parts: readonly Part[],
  loop: MeasureRange | null,
  picked: MeasureRange | null,
): { range: MeasureRange | null; part: Part | null } {
  const range = picked && picked.end > picked.start ? picked : loop;
  const exact = range && parts.find((part) => sameRange(part, range));
  if (exact) return { range: null, part: exact };
  const around =
    picked && parts.find((part) => part.start <= picked.start && part.end >= picked.end);
  return { range, part: around ?? null };
}

export const otherParts = (parts: readonly Part[], part: Part) =>
  parts.filter((other) => other.name === part.name && other.start !== part.start);

/** Where a part would be pasted from a measure on, and why it cannot, if so. */
export function pasteTarget(
  part: Part,
  start: number,
  measureCount: number,
): { range: MeasureRange; problem: string | null } {
  const range = { start, end: start + part.end - part.start };
  const problem =
    range.end >= measureCount
      ? `Não cabe: a parte tem ${part.end - part.start + 1} compassos, e a música acaba antes`
      : range.start <= part.end && range.end >= part.start
        ? 'Cairia sobre a própria parte copiada'
        : null;
  return { range, problem };
}

/** Measure by measure from the beginning, as far as the shorter of the two goes. */
export function matchMeasures(from: MeasureRange, to: MeasureRange): MeasureCopy[] {
  const length = Math.min(from.end - from.start, to.end - to.start) + 1;
  return Array.from({ length }, (_, i) => ({ from: from.start + i, to: to.start + i }));
}
