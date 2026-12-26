import { eventTones } from './instruments.js';
import type { ResolvedNoteEvent, ResolvedTone, StringName, Technique } from './types.js';

/** How a note is reached from the one before it without being plucked. */
export type Link = 'legato' | 'slide';

/** Whether a line goes up, goes down or does not go from one note to the next on a string. */
export type Direction = 1 | -1 | 0;

const LINK_TECHNIQUES: Record<Link, Record<1 | -1, Technique>> = {
  legato: { 1: 'h', [-1]: 'p' },
  slide: { 1: '/', [-1]: '\\' },
};

/** How a link is written on the note it arrives at. */
export const linkTechnique = (link: Link, direction: 1 | -1): Technique =>
  LINK_TECHNIQUES[link][direction];

/** The link written on a note, if there is any. */
export function linkOf(techniques: readonly Technique[]): Link | null {
  if (techniques.some((t) => t === 'h' || t === 'p')) return 'legato';
  return techniques.some((t) => t === '/' || t === '\\') ? 'slide' : null;
}

/** What `linkMoves` and `linkDirection` need to know of a note. */
export interface PlacedTone {
  midi?: number;
  position?: { string: StringName; fret: number };
}

/** The tones that change pitch along their own string, as only those can be linked. */
export function linkMoves<T extends PlacedTone>(
  from: readonly T[],
  to: readonly T[],
): Array<{ from: T; to: T }> {
  return to.flatMap((tone) => {
    const start = from.find((t) => t.position && t.position.string === tone.position?.string);
    const moves = start?.midi !== undefined && tone.midi !== undefined && start.midi !== tone.midi;
    return moves ? [{ from: start, to: tone }] : [];
  });
}

/** Where the first tone that can be linked goes; zero when none can. */
export function linkDirection(from: readonly PlacedTone[], to: readonly PlacedTone[]): Direction {
  const [move] = linkMoves(from, to);
  if (!move) return 0;
  return move.to.midi! > move.from.midi! ? 1 : -1;
}

/** How an event is reached from the one right before it. */
export interface EventLink {
  link: Link;
  direction: 1 | -1;
  /** The tones that go from one pitch to the other, each on its string. */
  moves: Array<{ from: ResolvedTone; to: ResolvedTone }>;
}

/**
 * The link written on an event, as long as the hand can make it: null when the note is struck, or
 * when what comes before is a rest, the same pitch or on another string.
 */
export function linkInto(from: ResolvedNoteEvent | undefined, to: ResolvedNoteEvent | undefined): EventLink | null {
  const link = to && linkOf(to.techniques);
  if (!from || !link) return null;
  const moves = linkMoves(eventTones(from), eventTones(to));
  if (moves.length === 0) return null;
  return { link, direction: moves[0].to.midi! > moves[0].from.midi! ? 1 : -1, moves };
}

/**
 * The techniques of a note with another way of being struck, or with none. A staccato is about
 * its length, so it stays.
 */
export function withAttack(techniques: readonly Technique[], attack: Technique | null): Technique[] {
  return [...(attack ? [attack] : []), ...techniques.filter((t) => t === '.')];
}
