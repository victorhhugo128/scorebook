import type {
  DurationDenom,
  DurationSpec,
  Finger,
  RawChordNote,
  RawNoteToken,
  StringName,
  Technique,
  TokenParseError,
  TokenParseResult,
} from './types.js';

const VALID_DENOMS = new Set<number>([1, 2, 4, 8, 16, 32]);
const VALID_STRINGS = new Set<string>(['B', 'E', 'A', 'D', 'G', 'e']);
const VALID_TECHNIQUES = new Set<string>(['h', 'p', '/', '\\', 'S', 'P', '.']);

export function computeDurationBeats(denom: DurationDenom, dotted: boolean, triplet: boolean): number {
  let beats = 4 / denom;
  if (dotted) {
    beats *= 1.5;
  }
  if (triplet) {
    beats *= 2 / 3;
  }
  return beats;
}

export function parseDurationToken(rawDur: string): DurationSpec | null {
  const match = /^(1|2|4|8|16|32)(\.)?(t)?$/.exec(rawDur);
  if (!match) return null;
  const denom = Number.parseInt(match[1], 10);
  if (!VALID_DENOMS.has(denom)) return null;
  const dotted = Boolean(match[2]);
  const triplet = Boolean(match[3]);
  return {
    denom: denom as DurationDenom,
    dotted,
    triplet,
    beats: computeDurationBeats(denom as DurationDenom, dotted, triplet),
    raw: rawDur,
  };
}

const DEFAULT_DURATION: DurationSpec = {
  denom: 4,
  dotted: false,
  triplet: false,
  beats: 1,
  raw: '4',
};

/**
 * Grammar:
 *   [PITCH | r | x | @STRING+FRET] [/DUR[.]?[t]?] [@STRING+FRET] [:FINGER] [[TECH]]* [_]
 *
 * Examples:
 *   D2/8@A5:1
 *   F2@A8:4
 *   @B5/16:1
 *   @B7:3[h]
 *   r/4
 *   x/16@E5
 *   C2/2@E8:4_
 *   C3/4@A3:3+E3@D2:2+G3@G0   (chord: duration on the first note, techniques and tie on the last)
 */
const CHORD_NOTE_REGEX =
  /^(?:(?<pitch>[A-Ga-g][#b]{0,2}-?\d+)(?:@(?<strAfter>[A-Za-z])(?<fretAfter>\d+))?|@(?<str>[A-Za-z])(?<fret>\d+))(?::(?<finger>\d+))?$/;

/** `e` is only the high string of guitars; elsewhere it is read as `E` by the document parser. */
function toStringName(raw: string): StringName | null {
  const name = raw === 'e' ? raw : raw.toUpperCase();
  return VALID_STRINGS.has(name) ? (name as StringName) : null;
}

function normalizePitch(raw: string): string {
  return raw[0].toUpperCase() + raw.slice(1);
}

/**
 * Splits `C3/4@A3+E3@D2:2+G3@G0[.]_` into the first note, which carries the duration, techniques
 * and tie as an ordinary token, and the remaining notes. Returns null when a note is malformed.
 */
function splitChordToken(
  raw: string,
  maxFinger: number,
): { head: string; chordNotes: RawChordNote[] } | null {
  const [head, ...rest] = raw.split('+');
  if (rest.length === 0) return { head, chordNotes: [] };
  if (/^[rx]/.test(head) || /[[_]/.test(head)) return null;

  const suffix = /(?:\[[^\]]*\])*_?$/.exec(rest[rest.length - 1])?.[0] ?? '';
  rest[rest.length - 1] = rest[rest.length - 1].slice(0, -suffix.length || undefined);

  const chordNotes: RawChordNote[] = [];
  for (const part of rest) {
    const g = CHORD_NOTE_REGEX.exec(part)?.groups;
    if (!g) return null;
    const rawString = g.str ?? g.strAfter;
    const string = rawString === undefined ? undefined : toStringName(rawString);
    const finger = g.finger === undefined ? undefined : Number.parseInt(g.finger, 10);
    if (string === null || (finger !== undefined && finger > maxFinger)) return null;
    chordNotes.push({
      pitch: g.pitch && normalizePitch(g.pitch),
      position: string && { string, fret: Number.parseInt(g.fret ?? g.fretAfter, 10) },
      finger: finger as Finger | undefined,
    });
  }
  return { head: head + suffix, chordNotes };
}

const TOKEN_REGEX =
  /^(?:(?<rest>r)|(?<ghost>x)|(?<pitch>[A-Ga-g][#b]{0,2}-?\d+)|@(?<posFirstStr>[A-Za-z])(?<posFirstFret>\d+))(?:\/(?<dur>[^@:[\]_]+))?(?:@(?<posAfterStr>[A-Za-z])(?<posAfterFret>\d+))?(?::(?<finger>\d+))?(?<techs>(?:\[[^\]]*\])*)(?<tie>_)?$/;

/**
 * Parses a measure's compact `notes` string into structured tokens with duration carry-over.
 */
export function parseNoteTokens(
  notesStr: string,
  initialDuration: DurationSpec = DEFAULT_DURATION,
  maxFinger: 4 | 5 = 4,
): TokenParseResult {
  const trimmed = notesStr.trim();
  if (!trimmed) {
    return { tokens: [], errors: [] };
  }

  const rawParts = trimmed.split(/\s+/);
  const tokens: RawNoteToken[] = [];
  const errors: TokenParseError[] = [];
  let lastDuration: DurationSpec = initialDuration;

  for (let i = 0; i < rawParts.length; i++) {
    const raw = rawParts[i];
    const chord = splitChordToken(raw, maxFinger);
    const match = chord && TOKEN_REGEX.exec(chord.head);

    if (!match || !match.groups) {
      errors.push({
        token: raw,
        tokenIndex: i,
        message: `Invalid token syntax "${raw}". Expected format: [PITCH|r|x|@STRING+FRET][/DUR][@STRING+FRET][:FINGER][[TECH]][_]; chord notes are joined with "+", e.g. C3/4@A3:3+E3@D2:2.`,
      });
      continue;
    }

    const g = match.groups;

    // Determine duration (explicit or inherited)
    let duration: DurationSpec;
    let durationInherited = false;
    if (g.dur !== undefined) {
      const parsedDur = parseDurationToken(g.dur);
      if (!parsedDur) {
        errors.push({
          token: raw,
          tokenIndex: i,
          message: `Invalid duration "/${g.dur}" in token "${raw}". Supported denominators: 1, 2, 4, 8, 16, 32 with optional "." (dotted) or "t" (triplet).`,
        });
        continue;
      }
      duration = parsedDur;
      lastDuration = parsedDur;
    } else {
      duration = { ...lastDuration };
      durationInherited = true;
    }

    // Parse position if provided
    let position: { string: StringName; fret: number } | undefined;
    const positionFirst = g.posFirstStr !== undefined;

    if (g.posFirstStr !== undefined && g.posAfterStr !== undefined) {
      errors.push({
        token: raw,
        tokenIndex: i,
        message: `Duplicate fretboard position in token "${raw}".`,
      });
      continue;
    }

    const rawStr = g.posFirstStr ?? g.posAfterStr;
    const rawFret = g.posFirstFret ?? g.posAfterFret;

    if (rawStr !== undefined && rawFret !== undefined) {
      const stringName = toStringName(rawStr);
      if (!stringName) {
        errors.push({
          token: raw,
          tokenIndex: i,
          message: `Unknown string "${rawStr}" in token "${raw}". Valid strings: B, E, A, D, G and, on guitars, e.`,
        });
        continue;
      }
      const fretNum = Number.parseInt(rawFret, 10);
      position = {
        string: stringName,
        fret: fretNum,
      };
    }

    // Parse finger
    let finger: Finger | undefined;
    if (g.finger !== undefined) {
      const fingerNum = Number.parseInt(g.finger, 10);
      if (fingerNum < 0 || fingerNum > maxFinger) {
        errors.push({
          token: raw,
          tokenIndex: i,
          message: `Invalid finger ":${g.finger}" in token "${raw}". Expected :0 (open) through :${maxFinger}.`,
        });
        continue;
      }
      finger = fingerNum as Finger;
    }

    // Parse techniques
    const techniques: Technique[] = [];
    if (g.techs) {
      const techMatches = g.techs.matchAll(/\[([^\]]*)\]/g);
      let techError = false;
      for (const tm of techMatches) {
        const inner = tm[1];
        if (!VALID_TECHNIQUES.has(inner)) {
          errors.push({
            token: raw,
            tokenIndex: i,
            message: `Unknown technique "[${inner}]" in token "${raw}". Valid: [h], [p], [/], [\\], [S], [P], [.].`,
          });
          techError = true;
        } else {
          techniques.push(inner as Technique);
        }
      }
      if (techError) continue;
    }

    // Determine kind & normalized pitch
    let kind: 'note' | 'rest' | 'ghost';
    let pitch: string | undefined;

    if (g.rest !== undefined) {
      kind = 'rest';
      if (position || finger !== undefined || techniques.length > 0) {
        errors.push({
          token: raw,
          tokenIndex: i,
          message: `Rest token "${raw}" cannot have fretboard position, finger, or techniques.`,
        });
        continue;
      }
    } else if (g.ghost !== undefined) {
      kind = 'ghost';
    } else {
      kind = 'note';
      if (g.pitch !== undefined) {
        pitch = normalizePitch(g.pitch);
      }
    }

    tokens.push({
      kind,
      raw,
      index: i,
      pitch,
      position,
      positionFirst,
      chordNotes: chord.chordNotes,
      duration,
      durationInherited,
      finger,
      techniques,
      tie: Boolean(g.tie),
    });
  }

  return { tokens, errors };
}
