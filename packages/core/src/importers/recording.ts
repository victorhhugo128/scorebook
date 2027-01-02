import { estimateKey, midiToKeyPitch } from '../harmony.js';
import { findPositionsForPitch, getInstrument } from '../instruments.js';
import {
  measureTicks,
  SIXTEENTH,
  TICKS_PER_QUARTER,
  writeMeasureNotes,
  type LineNote,
} from '../note-line.js';
import { parseTimeSignature } from '../parser.js';
import { linkTechnique } from '../techniques.js';
import type {
  InstrumentId,
  InstrumentProfile,
  RecordingInfo,
  StringName,
  Technique,
  TimeSignature,
} from '../types.js';

/** A note as tools/transcribe/transcribe.py heard it. */
export interface HeardNote {
  /** Seconds since the beginning of the recording. */
  start: number;
  end: number;
  midi: number;
  /** Whether both pitch trackers heard the same note. */
  agreed: boolean;
  /** `attack` was plucked, `legato` only changed pitch and `soft` was heard by one tracker. */
  kind: 'attack' | 'legato' | 'soft';
  /** How much louder it got when the note began, in dB. */
  rise: number;
  /** The same for the high frequencies, which only a new pluck brings back. */
  brightness: number;
  /** Of a `legato` one, whether the pitch passed over the frets on the way, instead of jumping. */
  glided?: boolean;
  /** Another pitch, higher than this one, that seems to have been struck together with it. */
  second?: number;
}

export interface RecordingSongOptions {
  title: string;
  artist?: string;
  instrument: InstrumentId;
  /** For example `4/4`. */
  time: string;
  recording: RecordingInfo;
  /** Where on the neck it is played, as the lowest and the highest fret; anywhere by default. */
  frets?: FretRange;
}

export type FretRange = readonly [lowest: number, highest: number];

export interface RecordingSong {
  yaml: string;
  measures: number;
  notes: number;
  /** How many of the notes are marked to be checked. */
  review: number;
  /** How many of those heard were left out, because the instrument does not go that low or high. */
  tooLow: number;
  tooHigh: number;
}

/** None of the notes is one the instrument has, from the first beat on. */
export class EmptySongError extends Error {}

type Verdict = 'plucked' | 'held' | 'unsure';

/** Tells a note played again from one that is only wavering while it rings. */
function secondAttack({ kind, rise, brightness }: HeardNote): Verdict {
  if (kind !== 'attack') return 'held';
  if (rise >= 3 && brightness >= 2) return 'plucked';
  if (rise < 1 || brightness < 0) return 'held';
  return 'unsure';
}

/** Longest silence that still sounds like the same note going on. */
const HELD_GAP_SEC = 0.08;
/** How far from an eighth a note may be and still be one played loosely. */
const LOOSE_SEC = 0.085;
const LOOSE_STEPS = 0.68;
/** Beyond this fraction of a sixteenth, the rhythm is a guess. */
const UNSURE_STEPS = 0.36;

interface Draft extends HeardNote {
  /** Exact place, in sixteenths since the first beat. */
  at: number;
  slot: number;
  endSlot: number;
  unsure: boolean;
}

/** Attacks late or early by the same amount are the player's or the detector's habit, not rhythm. */
function commonDelay(places: number[]): number {
  const off = places.map((p) => p - Math.round(p)).sort((a, b) => a - b);
  const median = off[Math.floor(off.length / 2)] ?? 0;
  return Math.max(-0.3, Math.min(0.3, median));
}

function joinHeldNotes(heard: readonly HeardNote[]): Array<HeardNote & { unsure: boolean }> {
  const out: Array<HeardNote & { unsure: boolean }> = [];
  for (const note of heard) {
    const last = out[out.length - 1];
    const again = last && last.midi === note.midi && note.start - last.end < HELD_GAP_SEC;
    const verdict = again ? secondAttack(note) : 'plucked';
    if (verdict === 'held') {
      last.end = Math.max(last.end, note.end);
      last.agreed ||= note.agreed;
    } else {
      out.push({ ...note, unsure: verdict === 'unsure' });
    }
  }
  return out;
}

/** What sounds in each sixteenth of each measure; the attacks tell repeated notes apart. */
function soundMap(drafts: readonly Draft[], perMeasure: number) {
  const pitches: Array<Array<number | undefined>> = [];
  const attacks: Array<Map<number, number>> = [];
  const row = <T>(rows: T[], index: number, create: () => T): T => (rows[index] ??= create());
  for (const note of drafts) {
    for (let slot = note.slot; slot < note.endSlot; slot++) {
      const measure = Math.floor(slot / perMeasure);
      row(pitches, measure, () => Array.from({ length: perMeasure }))[slot % perMeasure] = note.midi;
    }
    row(attacks, Math.floor(note.slot / perMeasure), () => new Map()).set(
      note.slot % perMeasure,
      note.midi,
    );
  }
  return { pitches, attacks };
}

/** How far, in sixteenths, a note may be taken from where it was heard. */
const MAX_MOVE_STEPS = 1.3;
/** How much of a measure must sound the same for another to count as a repetition of it. */
const TWIN_SIMILARITY = 0.75;

/**
 * Songs repeat themselves, so doubts are settled by how the same measure was played the other
 * times: a doubtful second attack is right if most of them have it, and a note between two places
 * goes where most of them put it.
 */
function settleByRepetition(drafts: Draft[], perMeasure: number): Draft[] {
  const { pitches, attacks } = soundMap(drafts, perMeasure);
  const twinsOf = new Map<number, number[]>();
  const findTwins = (measure: number): number[] => {
    const known = twinsOf.get(measure);
    if (known) return known;
    const own = pitches[measure] ?? [];
    const twins = pitches.flatMap((other, index) => {
      if (index === measure) return [];
      let equal = 0;
      let sounding = 0;
      for (let slot = 0; slot < perMeasure; slot++) {
        if (own[slot] === undefined && other[slot] === undefined) continue;
        sounding += 1;
        if (own[slot] === other[slot]) equal += 1;
      }
      return sounding >= perMeasure / 2 && equal / sounding >= TWIN_SIMILARITY ? [index] : [];
    });
    twinsOf.set(measure, twins);
    return twins;
  };

  const taken = new Set(drafts.map((n) => n.slot));
  const out: Draft[] = [];
  for (const note of drafts) {
    const measure = Math.floor(note.slot / perMeasure);
    const place = note.slot % perMeasure;
    const twins = findTwins(measure);
    const share = (slot: number) =>
      twins.filter((t) => attacks[t]?.get(slot) === note.midi).length / twins.length;
    const last = out[out.length - 1];

    if (note.unsure) {
      // Nearly all of them were plucked, so it stays; the mark is for the ear to tell
      out.push({ ...note, unsure: twins.length < 2 || share(place) <= 0.5 });
      continue;
    }

    const loose = Math.abs(note.at - note.slot) > UNSURE_STEPS || note.slot % 2 !== 0;
    if (loose && twins.length >= 2) {
      const better = [place - 1, place + 1].find(
        (slot) =>
          slot >= 0 &&
          slot < perMeasure &&
          !taken.has(note.slot - place + slot) &&
          Math.abs(note.at - (note.slot - place + slot)) < MAX_MOVE_STEPS &&
          share(slot) > 0.5 &&
          share(slot) > share(place),
      );
      if (better !== undefined) {
        const slot = note.slot - place + better;
        taken.delete(note.slot);
        taken.add(slot);
        if (last && last.endSlot === note.slot) last.endSlot = slot;
        out.push({ ...note, at: slot, slot, endSlot: Math.max(note.endSlot, slot + 1) });
        continue;
      }
      // Played like this most of the times: not a doubt anymore
      if (share(place) > 0.5) {
        out.push({ ...note, at: note.slot });
        continue;
      }
    }
    out.push(note);
  }
  return out;
}

/** Puts the notes on the grid of sixteenths, preferring eighths. */
function placeOnGrid(
  heard: readonly HeardNote[],
  stepSec: number,
  offset: number,
): { drafts: Draft[]; delaySec: number } {
  const joined = joinHeldNotes(heard);
  const delay = commonDelay(
    joined.filter((n) => n.kind === 'attack').map((n) => (n.start - offset) / stepSec),
  );
  const place = (sec: number) => (sec - offset) / stepSec - delay;

  const bySlot = new Map<number, Draft>();
  const put = (draft: Draft) => {
    const rival = bySlot.get(draft.slot);
    // Two attacks in one place: the longer is the note, the other its noise
    if (!rival || rival.end - rival.start < draft.end - draft.start) bySlot.set(draft.slot, draft);
  };
  for (const note of joined) {
    const at = place(note.start);
    const slot = Math.round(at);
    // What comes before the first beat is noise, unless it is that beat played early
    if (slot < 0) continue;
    put({ ...note, at, slot, endSlot: Math.max(slot + 1, Math.round(place(note.end))) });
  }

  const loose = Math.min(LOOSE_STEPS, LOOSE_SEC / stepSec);
  for (const slot of [...bySlot.keys()].filter((s) => s % 2 !== 0).sort((a, b) => a - b)) {
    const note = bySlot.get(slot)!;
    const eighth = 2 * Math.round(note.at / 2);
    if (Math.abs(note.at - eighth) < loose && !bySlot.has(eighth)) {
      bySlot.delete(slot);
      bySlot.set(eighth, { ...note, slot: eighth, endSlot: Math.max(eighth + 1, note.endSlot) });
    }
  }
  const drafts = closeGaps([...bySlot.values()].sort((a, b) => a.slot - b.slot));
  return { drafts, delaySec: delay * stepSec };
}

/** Ends each note where the next one begins; a gap of one sixteenth is articulation, not a rest. */
function closeGaps(notes: Draft[]): Draft[] {
  return notes.map((note, index) => {
    const next = notes[index + 1]?.slot;
    if (next === undefined) return note;
    const gap = next - note.endSlot;
    return gap <= 1 ? { ...note, endSlot: next } : note;
  });
}

/** For each fret a note is away from where the player wants to play. */
const OUTSIDE_COST = 0.5;
/** A note that was not plucked comes out of the string of the one before, unless it has no such fret. */
const LEFT_STRING_COST = 20;

/** Frets one hand can hold at once. */
const HAND_FRETS = 4;

/** Where to play a note together with another one, on a string of its own and within reach. */
function placeBeside(
  instrument: InstrumentProfile,
  { string, fret }: { string: StringName; fret: number },
  midi: number,
): { string: StringName; fret: number } | undefined {
  const away = (other: number) => (fret === 0 || other === 0 ? 0 : Math.abs(other - fret));
  const [nearest] = findPositionsForPitch(instrument, midi)
    .filter((p) => p.string !== string && away(p.fret) <= HAND_FRETS)
    .sort((a, b) => away(a.fret) - away(b.fret) || a.fret - b.fret);
  return nearest && { string: nearest.string, fret: nearest.fret };
}

/** Whether a note came out of the one before it without being plucked. */
const isLinked = (note: Draft, before: Draft | undefined) =>
  note.kind === 'legato' && before?.endSlot === note.slot && before.midi !== note.midi;

interface HandPlace {
  string: StringName;
  stringIndex: number;
  fret: number;
  /** Fret under the first finger. */
  hand: number;
}

function placesFor(instrument: InstrumentProfile, midi: number): HandPlace[] {
  return findPositionsForPitch(instrument, midi).flatMap(({ string, fret }) => {
    const stringIndex = instrument.strings.findIndex((s) => s.name === string);
    const hands =
      fret === 0
        ? Array.from({ length: 12 }, (_, i) => i + 1)
        : [fret - 3, fret - 2, fret - 1, fret].filter((h) => h > 0);
    return hands.map((hand) => ({ string, stringIndex, fret, hand }));
  });
}

/**
 * Chooses where to play a whole line, so the left hand moves as little as possible. Looking at
 * the phrase, not at one note after another, keeps repeated notes in the same place. With a range of
 * frets, it only leaves them for what they do not have, or when going there is not worth it.
 */
export function placeOnNeck(
  notes: ReadonlyArray<{
    midi: number;
    slot: number;
    endSlot: number;
    linked?: boolean;
    second?: number;
  }>,
  instrument: InstrumentProfile,
  frets?: FretRange,
): Array<{ string: StringName; fret: number } | undefined> {
  const [lowest, highest] = frets ?? [0, Infinity];
  const places = notes.map(({ midi, second }) => {
    const all = placesFor(instrument, midi);
    if (second === undefined) return all;
    const withBoth = all.filter((place) => placeBeside(instrument, place, second));
    return withBoth.length > 0 ? withBoth : all;
  });
  const playable = notes.map((_, i) => i).filter((i) => places[i].length > 0);
  let costs: number[] = [];
  const cameFrom: number[][] = [];

  playable.forEach((noteIndex, step) => {
    const here = places[noteIndex];
    const own = here.map(
      ({ fret, hand }) =>
        (frets ? 0 : 0.04 * hand + 0.25 * Math.max(0, hand - 9)) +
        (fret === 0 && hand > 4 ? 0.3 : 0) +
        OUTSIDE_COST * Math.max(0, lowest - fret, fret - highest),
    );
    if (step === 0) {
      costs = own;
      cameFrom.push([]);
      return;
    }
    const before = notes[playable[step - 1]];
    const there = places[playable[step - 1]];
    // A rest or a long note gives time to move
    const hasTime =
      notes[noteIndex].slot - before.endSlot >= 2 || before.endSlot - before.slot >= 8;
    const ease = hasTime ? 0.4 : 1;
    const from: number[] = [];
    const total = here.map((to, i) => {
      let best = Infinity;
      there.forEach((prev, j) => {
        const shift = Math.abs(to.hand - prev.hand);
        const cost =
          costs[j] +
          ease * ((shift > 0 ? 1.2 : 0) + 0.5 * shift) +
          0.25 * Math.abs(to.stringIndex - prev.stringIndex) +
          (notes[noteIndex].linked && to.stringIndex !== prev.stringIndex ? LEFT_STRING_COST : 0);
        if (cost < best) {
          best = cost;
          from[i] = j;
        }
      });
      return own[i] + best;
    });
    costs = total;
    cameFrom.push(from);
  });

  const out: Array<{ string: StringName; fret: number } | undefined> = notes.map(() => undefined);
  let state = costs.indexOf(Math.min(...costs));
  for (let step = playable.length - 1; step >= 0; step--) {
    const { string, fret } = places[playable[step]][state];
    out[playable[step]] = { string, fret };
    state = cameFrom[step][state];
  }
  return out;
}

const quoted = (text: string) => JSON.stringify(text);

/** Writes the song in the DSL, with the doubtful notes marked in the `review` of each measure. */
export function songFromRecording(
  heard: readonly HeardNote[],
  options: RecordingSongOptions,
): RecordingSong {
  const time: TimeSignature | null = parseTimeSignature(options.time);
  if (!time) throw new Error(`Unsupported time signature "${options.time}".`);
  const instrument = getInstrument(options.instrument);
  const { recording } = options;
  const perMeasure = measureTicks(time) / SIXTEENTH;
  if (!Number.isInteger(perMeasure)) throw new Error(`Unsupported time signature "${options.time}".`);

  const { low, high } = instrument.range;
  const stepSec = 60 / recording.bpm / 4;
  const inRange = heard.filter((n) => n.midi >= low && n.midi <= high);
  const inSong = heard.filter((n) => n.start > recording.offset - stepSec / 2);
  const placed = placeOnGrid(inRange, stepSec, recording.offset);
  const drafts = closeGaps(settleByRepetition(placed.drafts, perMeasure));
  if (drafts.length === 0) throw new EmptySongError('No notes were heard.');

  const linked = drafts.map((note, i) => isLinked(note, drafts[i - 1]));
  const places = placeOnNeck(
    drafts.map((note, i) => ({ ...note, linked: linked[i] })),
    instrument,
    options.frets,
  );
  /** Hammered and slid notes sound alike, so it takes a clear slide to write one. */
  const techniqueOf = (index: number): Technique[] => {
    const [from, to] = [places[index - 1], places[index]];
    if (!linked[index] || !from || from.string !== to?.string) return [];
    // A finger does not slide out of an open string, nor into one
    const slides = drafts[index].glided && from.fret > 0 && to.fret > 0;
    return [linkTechnique(slides ? 'slide' : 'legato', to.fret > from.fret ? 1 : -1)];
  };
  const key = estimateKey(drafts.map((n) => ({ midi: n.midi, length: n.endSlot - n.slot })));
  const tonesOf = ({ midi, second }: Draft, index: number): LineNote['tones'] => {
    const position = places[index];
    const beside = second !== undefined && position && placeBeside(instrument, position, second);
    return [
      { midi, pitch: midiToKeyPitch(midi, key), position },
      ...(beside ? [{ midi: second, pitch: midiToKeyPitch(second, key), position: beside }] : []),
    ];
  };
  const line = drafts.map(
    (note, index): LineNote => ({
      start: note.slot * SIXTEENTH,
      length: (note.endSlot - note.slot) * SIXTEENTH,
      kind: 'note',
      tones: tonesOf(note, index),
      techniques: techniqueOf(index),
    }),
  );
  const touches = (a?: Draft, b?: Draft) => a && b && a.midi === b.midi && a.endSlot === b.slot;
  const doubtful = drafts.filter(
    (n, i) =>
      n.unsure ||
      !n.agreed ||
      linked[i] ||
      n.second !== undefined ||
      Math.abs(n.at - n.slot) > UNSURE_STEPS ||
      // Often the finger landing on the string, or a long note cut short
      (n.endSlot - n.slot === 1 && (touches(drafts[i - 1], n) || touches(n, drafts[i + 1]))),
  );

  const measures = Math.ceil(Math.max(...drafts.map((n) => n.endSlot)) / perMeasure);
  const rows = Array.from({ length: measures }, (_, index) => {
    const notes = writeMeasureNotes(line, index, time);
    const review = doubtful
      .filter((n) => Math.floor(n.slot / perMeasure) === index)
      .map((n) => ((n.slot % perMeasure) * SIXTEENTH) / TICKS_PER_QUARTER);
    return [
      `  - notes: ${quoted(notes ?? '')}`,
      ...(review.length > 0 ? [`    review: [${review.join(', ')}]`] : []),
    ].join('\n');
  });

  const { bpm } = recording;
  // Lined up with what was played, so the recording and the notes sound together
  const offset = Math.max(0, Number((recording.offset + placed.delaySec).toFixed(3)));
  const yaml = [
    `title: ${quoted(options.title)}`,
    ...(options.artist ? [`artist: ${quoted(options.artist)}`] : []),
    'mode: study',
    'status: learning',
    `instrument: ${options.instrument}`,
    `time: ${time.raw}`,
    'tempo:',
    `  default: ${Math.round(bpm)}`,
    `  min: ${Math.max(20, Math.round(bpm / 2))}`,
    `  max: ${Math.min(300, Math.round(bpm * 1.25))}`,
    'backing:',
    '  style: metronome_only',
    '  comp: none',
    'recording:',
    `  file: ${recording.file}`,
    `  bpm: ${bpm}`,
    `  offset: ${offset}`,
    '',
    'measures:',
    ...rows,
    '',
  ].join('\n');
  return {
    yaml,
    measures,
    notes: drafts.length,
    review: doubtful.length,
    tooLow: inSong.filter((n) => n.midi < low).length,
    tooHigh: inSong.filter((n) => n.midi > high).length,
  };
}
