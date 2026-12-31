import { Note } from 'tonal';
import { bassOf } from './guide-bass.js';
import type { ChordSegment, VoicingNote } from './types.js';

/** What tells two chords apart when they are heard one in the place of the other. */
export interface ChordChange {
  /** The bass of each one, or null when it is the same. */
  bass: readonly [from: string, to: string] | null;
  /** The notes of the comping, whatever their octave, from the lowest up. */
  comping: {
    /** Each note that goes to another, by the shortest way. */
    moved: Array<readonly [from: string, to: string]>;
    /** What has no pair, when one of the chords has more notes. */
    left: string[];
    entered: string[];
    kept: string[];
    /** Not even the octaves change. */
    isSame: boolean;
  };
}

type PlayedChord = Pick<ChordSegment, 'symbol' | 'root' | 'voicing'>;

const lowestFirst = (voicing: readonly VoicingNote[]) => [...voicing].sort((a, b) => a.midi - b.midi);

/** Semitones between two notes, going up or down, whatever their octave. */
function distance(a: VoicingNote, b: VoicingNote): number {
  const up = (((b.midi - a.midi) % 12) + 12) % 12;
  return Math.min(up, 12 - up);
}

/** Pairs as many notes as there can be, moving them as little as possible in all. */
function pairUp(
  from: readonly VoicingNote[],
  to: readonly VoicingNote[],
): { pairs: Array<[VoicingNote, VoicingNote]>; cost: number } {
  const [first, ...rest] = from;
  if (!first || to.length === 0) return { pairs: [], cost: 0 };
  const options = to.map((target, idx) => {
    const others = pairUp(rest, [...to.slice(0, idx), ...to.slice(idx + 1)]);
    return {
      pairs: [[first, target] as [VoicingNote, VoicingNote], ...others.pairs],
      cost: others.cost + distance(first, target),
    };
  });
  // With more notes than places, any of them may be the one that leaves
  if (from.length > to.length) options.push(pairUp(rest, to));
  return options.reduce((best, option) => (option.cost < best.cost ? option : best));
}

export function chordChange(from: PlayedChord, to: PlayedChord): ChordChange {
  const [before, after] = [lowestFirst(from.voicing), lowestFirst(to.voicing)];
  const isIn = (notes: readonly VoicingNote[]) => (note: VoicingNote) =>
    notes.some((other) => distance(note, other) === 0);
  const gone = before.filter((note) => !isIn(after)(note));
  const fresh = after.filter((note) => !isIn(before)(note));
  const { pairs } = pairUp(gone, fresh);

  const [bassBefore, bassAfter] = [bassOf(from), bassOf(to)];
  return {
    bass: Note.chroma(bassBefore) === Note.chroma(bassAfter) ? null : [bassBefore, bassAfter],
    comping: {
      moved: pairs.map(([a, b]) => [a.pitch, b.pitch] as const),
      left: gone.filter((note) => !pairs.some(([a]) => a === note)).map(({ pitch }) => pitch),
      entered: fresh.filter((note) => !pairs.some(([, b]) => b === note)).map(({ pitch }) => pitch),
      kept: before.filter(isIn(after)).map(({ pitch }) => pitch),
      isSame:
        before.length === after.length && before.every(({ midi }, i) => midi === after[i].midi),
    },
  };
}
