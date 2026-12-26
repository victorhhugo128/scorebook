import { updateMeasures } from './measure-edit.js';
import type { EpartDocument, ResolvedMeasure } from './types.js';

/** A stretch of the piece with a name; the ones with the same name are the same part. */
export interface Part {
  name: string;
  /** First and last measures, 0-based. */
  start: number;
  end: number;
}

type PartRange = Pick<Part, 'start' | 'end'>;

/** The part of each measure, or null. Two parts in a row with the same name are still two. */
type Owners = ReadonlyArray<Part | null>;

type Marked = Pick<ResolvedMeasure, 'section'>;

/** The named parts of a piece, in order. Each goes up to the next mark, which may have no name. */
export function readParts({ measures }: { measures: readonly Marked[] }): Part[] {
  const parts: Part[] = [];
  let open = false;
  measures.forEach(({ section }, index) => {
    if (section !== undefined) {
      open = section.trim() !== '';
      if (open) parts.push({ name: section.trim(), start: index, end: index });
    } else if (open) {
      parts[parts.length - 1].end = index;
    }
  });
  return parts;
}

function ownersOf(doc: EpartDocument): Owners {
  const parts = readParts(doc);
  return doc.measures.map(({ index }) => parts.find((p) => index >= p.start && index <= p.end) ?? null);
}

/** What each measure needs to have written for the parts to be these. */
function marksOf(owners: Owners): Array<string | undefined> {
  return owners.map((part, i) => {
    if (part === (owners[i - 1] ?? null)) return undefined;
    return part?.name ?? '';
  });
}

/** Writes the mark of a measure, before its other fields, or takes it out. */
export function withSection(
  { section: _old, ...measure }: Record<string, unknown>,
  section: string | undefined,
): Record<string, unknown> {
  return section === undefined ? measure : { section, ...measure };
}

/**
 * The marks of the measures that stay when others are taken out, by their index before that. Only
 * the ones that have to change are there: a part that loses its first measure starts at the next.
 */
export function marksWithout(
  doc: EpartDocument,
  removed: readonly number[],
): Map<number, string | undefined> {
  const owners = ownersOf(doc);
  const kept = doc.measures.map((m) => m.index).filter((index) => !removed.includes(index));
  const marks = marksOf(kept.map((index) => owners[index]));
  // Marks that say nothing new are left alone where nothing was taken out next to them
  return new Map(
    kept.flatMap((index, i) => {
      const isNextToGap = removed.includes(index - 1);
      const changes = isNextToGap && marks[i] !== doc.measures[index].section;
      return changes ? [[index, marks[i]] as const] : [];
    }),
  );
}

/**
 * Names a stretch of measures, or takes its name away when it is null. It takes the place of
 * whatever parts were there: one that began before it ends where it starts, and one that goes on
 * after it starts later. What is left after a part that was cut in the middle has no name.
 */
export function setPart(
  yamlText: string,
  doc: EpartDocument,
  { start, end }: PartRange,
  name: string | null,
): string {
  const label = name?.trim();
  const part: Part | null = label ? { name: label, start, end } : null;
  const before = ownersOf(doc);
  const cut = before[start - 1] ?? null;
  const after = before.map((owner, index) => {
    if (index >= start && index <= end) return part;
    return index > end && owner !== null && owner === cut ? null : owner;
  });
  const marks = marksOf(after);
  const changes = new Map(
    doc.measures.flatMap(({ index, section }) =>
      marks[index] === section
        ? []
        : [[index, (m: Record<string, unknown>) => withSection(m, marks[index])] as const],
    ),
  );
  return changes.size > 0 ? updateMeasures(yamlText, changes) : yamlText;
}
