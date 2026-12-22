import { Note, Scale } from 'tonal';
import {
  classifyChordQuality,
  findLocalTonics,
  followingChords,
  normalizeChordSymbol,
  parseKeyCenter,
  resolveChord,
  type ParsedKeyCenter,
} from './harmony.js';

const MAJOR_MODES = ['ionian', 'dorian', 'phrygian', 'lydian', 'mixolydian', 'aeolian', 'locrian'];

export interface ScaleContext {
  /** The minor key is being used as a dorian mode (see `isDorianProgression`). */
  dorian?: boolean;
  /** Chord that comes next: a dominant takes its scale from where it resolves. */
  next?: string;
}

const semitonesAbove = (note: string, chroma: number) =>
  ((Note.chroma(note) ?? 0) - chroma + 12) % 12;

/**
 * Tells whether a minor-key progression is dorian (e.g. "Am7 D7"): it uses the major 6th of
 * the key and never the minor one.
 */
export function isDorianProgression(symbols: readonly string[], key?: string): boolean {
  const center = parseKeyCenter(key);
  if (!center?.isMinor) return false;
  const used = new Set(
    symbols.flatMap((symbol) =>
      resolveChord(symbol).notes.map((note) => semitonesAbove(note, center.chroma)),
    ),
  );
  return used.has(9) && !used.has(8);
}

/** Tensions written in the symbol decide the scale of a dominant before its function does. */
function scaleFromTensions(intervals: ReadonlySet<number>): string | undefined {
  const [flat9, sharp9, sharp11, fifth, flat13, natural13] = [1, 3, 6, 7, 8, 9].map((i) =>
    intervals.has(i),
  );
  if (sharp9) return natural13 ? 'half-whole diminished' : 'altered';
  if (!fifth && (sharp11 || flat13)) return flat9 ? 'altered' : 'whole tone';
  if (flat9 && sharp11) return 'half-whole diminished';
  if (flat9 && natural13) return 'mixolydian b9';
  if (sharp11) return 'lydian dominant';
  if (flat13 && intervals.has(2)) return 'mixolydian b6';
  if (flat9 || flat13) return 'phrygian dominant';
  return undefined;
}

/** Whether a dominant prepares a minor chord, really or by expectation when it is deceptive. */
function preparesMinor(
  semitones: number | undefined,
  center: ParsedKeyCenter | null,
  nextKind: string | undefined,
): boolean {
  // In a minor key the V7 of the V7 belongs to the same minor color
  if (center?.isMinor && semitones === 2) return true;
  if (nextKind) return /^(min|m7b5|dim)/.test(nextKind);
  if (semitones === undefined) return false;
  return (center?.isMinor ? [0, 7] : [4, 9, 11]).includes(semitones);
}

function dominantScale(
  semitones: number | undefined,
  center: ParsedKeyCenter | null,
  intervals: ReadonlySet<number>,
  next: { semitonesFromHere: number; kind: string } | undefined,
): string {
  const resolves = next?.semitonesFromHere === 5;
  const isBluesTonic = !center?.isMinor && semitones === 0 && !(resolves && next.kind !== 'dom7');
  const written = scaleFromTensions(intervals);
  // The #9 of a blues tonic is the blue third, not an altered dominant
  if (isBluesTonic && (!written || intervals.has(3))) return 'mixolydian';
  if (written) return written;

  // Substitutes and borrowed dominants (subV7, bVI7, bVII7) do not pull a 4th up
  const isSubstitute = next?.semitonesFromHere === 11 && semitones !== 7;
  const isBorrowed =
    !resolves && (semitones === 1 || semitones === 8 || (semitones === 10 && !center?.isMinor));
  if (isSubstitute || isBorrowed) {
    // The #4 would clash with a suspended 4th
    return intervals.has(5) ? 'mixolydian' : 'lydian dominant';
  }

  // The natural 9th or 13th in the symbol rules out the b9 and b13 of the harmonic minor
  const isNatural = intervals.has(2) || intervals.has(9);
  // VII7 going straight home is a color of its own, not a V7/iii
  const isSpecial = !center?.isMinor && semitones === 11 && next?.semitonesFromHere === 1;
  return !isNatural && !isSpecial && preparesMinor(semitones, center, resolves ? next.kind : undefined)
    ? 'phrygian dominant'
    : 'mixolydian';
}

/** Infers a default scale for a chord symbol when the user/AI does not specify one explicitly. */
export function inferScaleForChord(
  symbol: string,
  key?: string,
  { dorian = false, next }: ScaleContext = {},
): string | undefined {
  const resolved = resolveChord(symbol);
  if (!resolved.valid) return undefined;

  const { root } = resolved;
  const rootChroma = Note.chroma(root) ?? 0;
  const center = parseKeyCenter(key);
  const semitones = center ? semitonesAbove(root, center.chroma) : undefined;

  // A chord that fits cleanly into the key takes the matching mode of the key's scale
  if (center) {
    const keyMode = !center.isMinor ? 'ionian' : dorian ? 'dorian' : 'aeolian';
    const chromas = Scale.get(`${center.tonic} ${keyMode}`).notes.map((n) => Note.chroma(n));
    if (resolved.notes.every((n) => chromas.includes(Note.chroma(n)))) {
      const degree = chromas.indexOf(rootChroma);
      return `${root} ${MAJOR_MODES[(MAJOR_MODES.indexOf(keyMode) + degree) % 7]}`;
    }
  }

  const { kind } = classifyChordQuality(symbol, root);
  // A slash bass is not a tension
  const upper = resolveChord(normalizeChordSymbol(symbol).replace(/\/[A-G][#b]?$/, ''));
  const intervals = new Set(upper.notes.map((note) => semitonesAbove(note, rootChroma)));
  const nextChord = next ? resolveChord(next) : undefined;
  const following = nextChord?.valid
    ? {
        semitonesFromHere: semitonesAbove(nextChord.root, rootChroma),
        kind: classifyChordQuality(next!, nextChord.root).kind,
      }
    : undefined;
  const dominant = () => `${root} ${dominantScale(semitones, center, intervals, following)}`;

  switch (kind) {
    case 'm7b5':
      return `${root} locrian`;
    case 'dim':
      return `${root} diminished`;
    case 'min':
    case 'min7': {
      const isMinorSixth = kind === 'min' && intervals.has(9);
      if (intervals.has(11) || (isMinorSixth && (semitones === 0 || semitones === 5))) {
        return `${root} melodic minor`;
      }
      // "Cm7 F7" in C is a II–V, not the borrowed tonic
      const isTwo = following?.semitonesFromHere === 5 && following.kind === 'dom7';
      return `${root} ${semitones === 0 && !isTwo ? 'aeolian' : 'dorian'}`;
    }
    case 'dom7':
    case 'sus':
      return dominant();
    default: {
      if (intervals.has(8)) return `${root} ${intervals.has(11) ? 'lydian augmented' : 'whole tone'}`;
      // A plain triad outside the key that resolves a 4th up is a dominant without its 7th
      const isTriad = kind === 'maj' && !intervals.has(9);
      if (isTriad && center?.isMinor && semitones === 7) return dominant();
      if (isTriad && semitones !== 0 && semitones !== 5 && following?.semitonesFromHere === 5) {
        return dominant();
      }
      const isBorrowed = semitones !== undefined && [1, 3, 8, 10].includes(semitones);
      return `${root} ${isBorrowed || intervals.has(6) ? 'lydian' : 'ionian'}`;
    }
  }
}

/** Infers the scale of every chord of a progression, each one seen in its context. */
export function inferProgressionScales(
  symbols: readonly string[],
  key?: string,
): Array<string | undefined> {
  const dorian = isDorianProgression(symbols, key);
  const localTonics = findLocalTonics(symbols, key);
  // Names that are a passing tonic somewhere, to recognize the II–V that leads there
  const tonicNames = new Set(symbols.filter((_, index) => localTonics[index]));
  return symbols.map((symbol, index) => {
    const [next, afterNext] = followingChords(symbols, index);
    const scale = inferScaleForChord(symbol, key, { dorian, next });
    // A passing tonic sounds like the I of its own key, not like a borrowed chord...
    if (localTonics[index]) return scale?.replace(/ lydian$/, ' ionian');
    // ...and its II is dorian even when the chord also belongs to the main key
    const [root, nextRoot, target] = [symbol, next, afterNext].map((name) =>
      Note.chroma(resolveChord(name ?? '').root),
    );
    const isTwoFive =
      tonicNames.has(afterNext) &&
      (nextRoot! - root! + 12) % 12 === 5 &&
      (target! - nextRoot! + 12) % 12 === 5;
    return isTwoFive ? scale?.replace(/ (phrygian|aeolian)$/, ' dorian') : scale;
  });
}
