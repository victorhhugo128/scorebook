import { midiToKeyPitch, resolveScale } from './harmony.js';
import {
  eventTones,
  findPositionsForPitch,
  fretToMidi,
  getInstrument,
  midiToPitch,
  pitchToMidi,
  suggestChordPositions,
  suggestPosition,
} from './instruments.js';
import { deleteMeasures, updateMeasures } from './measure-edit.js';
import {
  measureTicks,
  readNoteLine,
  SIXTEENTH,
  splitInFigures,
  toTicks,
  TICKS_PER_QUARTER,
  writeMeasureNotes,
  type LineNote,
} from './note-line.js';
import { marksWithout, setPart, withSection, type Part } from './parts.js';
import { recordedMeasure, setRecordingSkip } from './song-info.js';
import {
  linkDirection,
  linkOf,
  linkTechnique,
  withAttack,
  type Direction,
  type Link,
} from './techniques.js';
import type { EpartDocument, StringName, Technique } from './types.js';

/** Raised when a note cannot be changed as asked; the message is shown to the player. */
export class NoteEditError extends Error {}

/** How far one step takes a note, in ticks. */
export const NOTE_STEPS = {
  sixteenth: SIXTEENTH,
  eighth: TICKS_PER_QUARTER / 2,
  quarter: TICKS_PER_QUARTER,
  triplet: TICKS_PER_QUARTER / 3,
} as const;

export type NoteStep = keyof typeof NOTE_STEPS;

/** How far above the lowest note another one is added. The tenth is the major or minor of the key. */
export type ToneInterval = 'fifth' | 'octave' | 'tenth';

export type NoteEdit =
  /** The previous note is held through this one. */
  | { type: 'join' }
  /** In halves, or in notes as long as a step, the last one shorter when they do not fill it. */
  | { type: 'split'; by?: NoteStep }
  /** Each figure of a tied note becomes a note of its own. */
  | { type: 'untie' }
  /**
   * Takes the whole note elsewhere, leaving a rest where it no longer is. It stays as long as it
   * was, unless it goes from straight figures to triplets or back. Steps are sixteenths by default.
   */
  | { type: 'move'; steps: 1 | -1; by?: NoteStep }
  /** Moves the attack, giving to or taking from what comes before. */
  | { type: 'start'; steps: 1 | -1; by?: NoteStep }
  /** Moves the end, giving to or taking from what comes after. */
  | { type: 'end'; steps: 1 | -1; by?: NoteStep }
  /** Sets how long the note is, giving to or taking from what comes after. */
  | { type: 'length'; ticks: number }
  /** By a half step, or by an octave. Of notes struck together, only the one on a string. */
  | { type: 'pitch'; semitones: 1 | -1 | 12 | -12; on?: StringName }
  /** The same pitch elsewhere; `on` is the string of the one to take, of notes struck together. */
  | { type: 'place'; string: StringName; fret: number; on?: StringName }
  /** The same pitch on the next string, up to the thinner ones or down to the thicker ones. */
  | { type: 'string'; steps: 1 | -1 }
  /** How the note is struck, or linked to the one before it; null takes that away. */
  | { type: 'technique'; technique: Link | 'slap' | 'pop' | null }
  /** Makes a slide of a hammer-on or pull-off, or the other way around, and changes nothing else. */
  | { type: 'swapLegato' }
  /** Makes it a dead note, or gives it back the pitch of its fret. */
  | { type: 'ghost'; dead: boolean }
  /** Another note struck together with this one, on a string that is free. */
  | { type: 'addTone'; at: ToneInterval | { string: StringName; fret: number } }
  /** Takes out the note on a string, of the ones struck together. */
  | { type: 'removeTone'; string: StringName }
  | { type: 'remove' }
  /** The note was checked and is right. */
  | { type: 'confirm' };

/** Where a note starts: ticks since the beginning of the piece. */
export type NoteStart = number;

/** Notes still to be checked, by where they start. */
export function reviewMarks(doc: EpartDocument): NoteStart[] {
  const size = measureTicks(doc.time);
  return doc.measures.flatMap((m) =>
    (m.review ?? []).map((beat) => m.index * size + toTicks(beat)),
  );
}

/** The note that is sounding at a place of the piece. */
export function noteAt(line: readonly LineNote[], tick: number): LineNote | undefined {
  return line.find((n) => tick >= n.start && tick < n.start + n.length);
}

/** The rest at a place of the piece: a written one, or a whole measure with nothing written. */
export function restAt(
  doc: EpartDocument,
  tick: number,
): Pick<LineNote, 'start' | 'length'> | undefined {
  const size = measureTicks(doc.time);
  const index = Math.floor(tick / size);
  if (doc.measures[index]?.events.length === 0 && tick === index * size) {
    return { start: tick, length: size };
  }
  const rest = doc.measures[index]?.events.find(
    (event) => event.kind === 'rest' && index * size + toTicks(event.startBeat) === tick,
  );
  return rest && { start: tick, length: toTicks(rest.durationBeats) };
}

/** Where a note goes on in another tied figure, in its own measure or in the next ones. */
export function tiedStarts(doc: EpartDocument, note: LineNote): NoteStart[] {
  const size = measureTicks(doc.time);
  const end = note.start + note.length;
  return doc.measures
    .slice(Math.floor(note.start / size), Math.ceil(end / size))
    .flatMap((m) => m.events.map((event) => m.index * size + toTicks(event.startBeat)))
    .filter((start) => start > note.start && start < end);
}

/** Straight figures, 32nds and dotted ones included, are all multiples of this; triplets are not. */
const isStraight = (ticks: number) => ticks % 3 === 0;

/**
 * Where one step takes the start or the end of a note. Straight steps keep the distance; triplets,
 * and whatever is off the straight grid, go to the next place of the step's own grid, which
 * starts over at each barline.
 */
function stepFrom(tick: number, steps: 1 | -1, by: NoteStep, doc: EpartDocument): number {
  const step = NOTE_STEPS[by];
  if (by !== 'triplet' && isStraight(tick)) return tick + steps * step;
  const size = measureTicks(doc.time);
  // Going back from a barline is going into the measure before it
  const measure = Math.floor((steps > 0 ? tick : tick - 1) / size) * size;
  const place = (tick - measure) / step;
  return steps > 0
    ? measure + Math.min(size, (Math.floor(place) + 1) * step)
    : measure + (Math.ceil(place) - 1) * step;
}

/** The place of the step's grid nearest to a tick; the grid starts over at each barline. */
export function nearestPlace(doc: EpartDocument, tick: number, by: NoteStep): NoteStart {
  const step = NOTE_STEPS[by];
  const size = measureTicks(doc.time);
  const last = doc.measures.length - 1;
  const index = Math.min(last, Math.max(0, Math.floor(tick / size)));
  const place = Math.max(0, Math.round((tick - index * size) / step) * step);
  if (place < size) return index * size + place;
  // Past the last place of a measure comes the next one, if there is any
  return index < last ? (index + 1) * size : index * size + (Math.ceil(size / step) - 1) * step;
}

/** The length of a moved note: a straight eighth becomes a triplet one, and the other way around. */
function lengthFor(length: number, by: NoteStep): number {
  const third = NOTE_STEPS.triplet;
  if (by === 'triplet') {
    if (length % third === 0 || !isStraight(length)) return length;
    return Math.max(1, Math.ceil(length / third - 0.5)) * third;
  }
  return isStraight(length) ? length : Math.ceil(length / SIXTEENTH) * SIXTEENTH;
}

/**
 * Ends the previous note on the triplet grid when the note that was moved leaves less than a
 * triplet eighth between them, which would be hard to read. One that is too short for that is held
 * up to the note that was moved, when that is the next place of the grid.
 */
function fitBeforeTriplet(previous: LineNote, start: number, doc: EpartDocument): void {
  const size = measureTicks(doc.time);
  const onGrid = (tick: number) => (tick % size) % NOTE_STEPS.triplet === 0;
  const end = previous.start + previous.length;
  const gap = start - end;
  if (gap <= 0 || gap >= NOTE_STEPS.triplet || onGrid(end) || !onGrid(previous.start)) return;
  const length = stepFrom(end, -1, 'triplet', doc) - previous.start;
  if (length > 0) previous.length = length;
  else if (onGrid(start)) previous.length = start - previous.start;
}

/** Where the link into a note goes; zero when nothing could link it to the one before. */
function directionInto(line: readonly LineNote[], index: number): Direction {
  const note = line[index];
  const previous = line[index - 1] as LineNote | undefined;
  if (previous?.kind !== 'note' || note.kind !== 'note') return 0;
  if (previous.start + previous.length !== note.start) return 0;
  return linkDirection(previous.tones, note.tones);
}

/** What a note was before a change. */
interface Origin {
  tones: LineNote['tones'];
  direction: Direction;
}
type Origins = ReadonlyMap<LineNote, Origin>;

/** Copies of the notes, to be changed, and what each one was. */
function copyLine(line: readonly LineNote[]): { copies: LineNote[]; origins: Map<LineNote, Origin> } {
  const copies = line.map((note) => ({ ...note }));
  const origins = new Map(
    copies.map((copy, i) => [copy, { tones: line[i].tones, direction: directionInto(line, i) }]),
  );
  return { copies, origins };
}

const soundsLike = (a: LineNote['tones'], b: LineNote['tones']) =>
  a.length === b.length && a.every((tone, i) => tone.midi === b[i].midi);

/**
 * Puts the links right after a change: they turn when the line does, and are gone when a rest, a
 * repeated pitch or another string gets in the way. A note goes along when the one it is linked to
 * is taken to another string. Links that already meant nothing are left as they were written.
 */
function settleLinks(line: readonly LineNote[], origins: Origins, doc: EpartDocument): void {
  line.forEach((note, i) => {
    const link = linkOf(note.techniques);
    const origin = origins.get(note);
    if (!link || !origin || origin.direction === 0) return;
    let direction = directionInto(line, i);
    if (direction === 0 && i > 0 && note.tones === origin.tones) {
      const previous = line[i - 1];
      const before = origins.get(previous);
      if (before && soundsLike(before.tones, previous.tones)) {
        note.tones = placeAlong(previous, note, doc) ?? origin.tones;
        direction = directionInto(line, i);
        if (direction === 0) note.tones = origin.tones;
      }
    }
    if (direction === origin.direction) return;
    note.techniques = withAttack(note.techniques, direction ? linkTechnique(link, direction) : null);
  });
}

/** The same note on the string of the one before it; null when it does not have this pitch. */
function placeAlong(previous: LineNote, note: LineNote, doc: EpartDocument): LineNote['tones'] | null {
  const [tone] = note.tones;
  if (note.tones.length > 1 || tone.midi === undefined) return null;
  const strings = previous.tones.flatMap((t) =>
    t.midi !== tone.midi && t.position ? [t.position.string] : [],
  );
  const place = findPositionsForPitch(doc.instrument, tone.midi).find((p) =>
    strings.includes(p.string),
  );
  if (!place) return null;
  return [{ ...tone, position: { string: place.string, fret: place.fret }, finger: undefined }];
}

/** Links a note to the one before it, taking it to the same string if it must. */
function linkNote(line: readonly LineNote[], index: number, link: Link, doc: EpartDocument): void {
  const note = line[index];
  const previous = line[index - 1] as LineNote | undefined;
  if (note.kind !== 'note') throw new NoteEditError('Uma nota morta não tem altura para ligar.');
  if (!previous || previous.start + previous.length !== note.start) {
    throw new NoteEditError('Não há nota encostada antes desta. Ligada e slide saem da nota anterior.');
  }
  if (previous.kind !== 'note') {
    throw new NoteEditError('A nota anterior é morta, e não soa até esta para ligar as duas.');
  }
  if (directionInto(line, index) === 0) {
    const tones = placeAlong(previous, note, doc);
    if (tones) note.tones = tones;
    else if (note.tones.every(({ midi }) => previous.tones.some((t) => t.midi === midi))) {
      throw new NoteEditError('A nota anterior tem a mesma altura. Ligada e slide mudam de altura.');
    } else {
      const strings = previous.tones.flatMap((t) => t.position?.string ?? []);
      throw new NoteEditError(
        note.tones.length > 1
          ? 'Nenhuma destas notas está na corda da anterior. Ligada e slide ficam na mesma corda.'
          : `Esta nota não existe na corda ${strings.join(' nem na ')}, onde está a anterior. Ligada e slide ficam na mesma corda.`,
      );
    }
  }
  const direction = directionInto(line, index);
  if (direction !== 0) note.techniques = withAttack(note.techniques, linkTechnique(link, direction));
}

/** Where the link of a note goes by the way it is written. */
function writtenDirection(techniques: readonly Technique[]): Direction {
  if (!linkOf(techniques)) return 0;
  return techniques.some((t) => t === 'h' || t === '/') ? 1 : -1;
}

const SWAPPED: Partial<Record<Technique, Technique>> = { h: '/', p: '\\', '/': 'h', '\\': 'p' };

const isPitched = (note: LineNote) => note.kind === 'note' && note.tones[0].midi !== undefined;

/** The note that sounded last before a place of the line, or else the first one after it. */
function soundNear(line: readonly LineNote[], tick: number): LineNote | undefined {
  return (
    line.filter((note) => note.start < tick && isPitched(note)).at(-1) ??
    line.find((note) => note.start > tick && isPitched(note))
  );
}

/** The lowest string, played open. */
function lowestPlace(doc: EpartDocument): { string: StringName; fret: number } {
  const [lowest] = [...doc.instrumentProfile.strings].sort((a, b) => a.openMidi - b.openMidi);
  return { string: lowest.name, fret: 0 };
}

/** Which of the notes struck together an edit is about; undefined when it does not say. */
function toneOn(note: LineNote, string: StringName | undefined): LineNote['tones'][number] | undefined {
  if (string === undefined) return note.tones.length === 1 ? note.tones[0] : undefined;
  return note.tones.find((tone) => tone.position?.string === string);
}

/** Frets one hand can hold at once. */
const HAND_FRETS = 4;
/** Beyond this many frets, an open string is not worth a jump of the hand. */
const JUMP_FRETS = 7;

/** Whether the scale of the moment, or else the key, has the minor third above a pitch. */
function hasMinorThird(doc: EpartDocument, tick: number, midi: number): boolean {
  const size = measureTicks(doc.time);
  const beat = (tick % size) / TICKS_PER_QUARTER;
  const chord = doc.measures[Math.floor(tick / size)]?.chords.find(
    (c) => beat >= c.startBeat && beat < c.startBeat + c.durationBeats,
  );
  const [, tonic, minor] = /^([A-G][#b]?)\s*(m(?!aj)\w*)?/.exec(doc.key ?? '') ?? [];
  const scale =
    chord?.scaleNotes ?? (tonic ? resolveScale(`${tonic} ${minor ? 'minor' : 'major'}`).notes : []);
  const has = (pitch: number) => scale.some((name) => (pitchToMidi(`${name}4`)! - pitch) % 12 === 0);
  return has(midi + 3) && !has(midi + 4);
}

/** In the key or, while the song has none, with the accidentals that are already in it. */
function nameNote(midi: number, doc: EpartDocument): string {
  if (doc.key) return midiToKeyPitch(midi, doc.key);
  const pitches = doc.measures.flatMap((m) => m.events.flatMap(eventTones)).map((t) => t.pitch ?? '');
  const count = (accidental: string) => pitches.filter((p) => p.includes(accidental)).length;
  return midiToPitch(midi, count('b') > count('#'));
}

/** The notes with another one, on a free string within reach of the hand. */
function withTone(note: LineNote, midi: number, doc: EpartDocument): LineNote['tones'] {
  if (note.tones.some((tone) => tone.midi === midi)) {
    throw new NoteEditError('Esta altura já está tocando.');
  }
  const added = { midi, pitch: nameNote(midi, doc), position: undefined };
  const tones: LineNote['tones'] = [...note.tones, added];
  const anchor = note.tones[0].position?.fret ?? 0;
  const isWithinReach = (places: Array<{ fret: number }>) => {
    const frets = places.flatMap(({ fret }) => (fret > 0 ? [fret] : []));
    return Math.max(0, ...frets) - Math.min(Infinity, ...frets) <= HAND_FRETS;
  };
  const place = (keeps: boolean) =>
    suggestChordPositions(
      doc.instrument,
      tones.map((t) => ({ midi: t.midi!, position: keeps ? t.position : undefined })),
      anchor,
    );
  // The hand only leaves where it is when the other note is out of reach from there
  const here = place(true);
  const isNear = here && Math.abs(here[here.length - 1].fret - anchor) <= JUMP_FRETS;
  const places = (isNear ? [here, place(false)] : [place(false), here]).find(
    (option) => option !== null && isWithinReach(option),
  );
  if (!places) throw new NoteEditError('A mão não alcança esta nota junto com a outra.');
  return tones.map((tone, i) => {
    const { string, fret } = places[i];
    const stays = tone.position?.string === string && tone.position.fret === fret;
    return stays ? tone : { ...tone, position: { string, fret }, finger: undefined };
  });
}

function halfOf(note: LineNote): number {
  const half = note.length / 2;
  // Whole sixteenths when there is room for them
  return note.length % SIXTEENTH === 0 && note.length > SIXTEENTH
    ? Math.ceil(half / SIXTEENTH) * SIXTEENTH
    : half;
}

/** How many notes a note becomes when split by a step; one when it cannot be. */
export function splitCount(doc: EpartDocument, note: LineNote, by: NoteStep): number {
  const step = NOTE_STEPS[by];
  const at = note.start % measureTicks(doc.time);
  // Straight notes inside triplets, or the other way around, would leave slivers
  const fits =
    by === 'triplet'
      ? at % step === 0 && note.length % step === 0
      : isStraight(at) && isStraight(note.length);
  return fits ? Math.ceil(note.length / step) : 1;
}

/** Changes the line in place and returns where the note to keep selected starts. */
function applyEdit(line: LineNote[], index: number, edit: NoteEdit, doc: EpartDocument): NoteStart {
  const note = line[index];
  const previous = line[index - 1] as LineNote | undefined;
  const next = line[index + 1] as LineNote | undefined;
  const end = note.start + note.length;

  switch (edit.type) {
    case 'join':
      if (!previous) throw new NoteEditError('Não há nota antes desta para juntar.');
      previous.length = end - previous.start;
      line.splice(index, 1);
      return previous.start;

    case 'split': {
      if (edit.by) {
        const step = NOTE_STEPS[edit.by];
        const count = splitCount(doc, note, edit.by);
        if (count === 1) throw new NoteEditError('Esta nota não dá para dividir nessa figura.');
        const parts = Array.from({ length: count - 1 }, (_, i) => ({
          ...note,
          start: note.start + (i + 1) * step,
          length: Math.min(step, note.length - (i + 1) * step),
          techniques: [],
        }));
        note.length = step;
        line.splice(index + 1, 0, ...parts);
        return note.start;
      }
      const half = halfOf(note);
      if (half < SIXTEENTH / 2 || !Number.isInteger(half)) {
        throw new NoteEditError('Esta nota é curta demais para dividir.');
      }
      line.splice(index + 1, 0, {
        ...note,
        start: note.start + half,
        length: note.length - half,
        techniques: [],
      });
      note.length = half;
      return note.start;
    }

    case 'untie': {
      const starts = tiedStarts(doc, note);
      if (starts.length === 0) throw new NoteEditError('Esta nota não tem ligadura para separar.');
      const parts = starts.map((start, i) => ({
        ...note,
        start,
        length: (starts[i + 1] ?? end) - start,
        techniques: [],
      }));
      note.length = starts[0] - note.start;
      line.splice(index + 1, 0, ...parts);
      return note.start;
    }

    case 'move': {
      const by = edit.by ?? 'sixteenth';
      const start = stepFrom(note.start, edit.steps, by, doc);
      const length = lengthFor(note.length, by);
      const newEnd = start + length;
      if (start < 0) throw new NoteEditError('A nota já está no início da música.');
      if (newEnd > doc.measures.length * measureTicks(doc.time)) {
        throw new NoteEditError('A música acaba aqui.');
      }
      if (previous && previous.start + previous.length > start) {
        if (start <= previous.start) {
          throw new NoteEditError('A nota anterior ficaria sem duração. Junte as duas.');
        }
        previous.length = start - previous.start;
      }
      if (next && newEnd > next.start) {
        const nextEnd = next.start + next.length;
        if (newEnd >= nextEnd) {
          throw new NoteEditError('A próxima nota ficaria sem duração. Junte as duas.');
        }
        next.start = newEnd;
        next.length = nextEnd - newEnd;
      }
      if (previous && by === 'triplet') fitBeforeTriplet(previous, start, doc);
      note.start = start;
      note.length = length;
      return start;
    }

    case 'start': {
      const start = stepFrom(note.start, edit.steps, edit.by ?? 'sixteenth', doc);
      if (edit.steps > 0) {
        if (start >= end) throw new NoteEditError('A nota ficaria sem duração.');
        // What was held up to this note goes on being held
        if (previous && previous.start + previous.length === note.start) {
          previous.length = start - previous.start;
        }
      } else {
        if (start < 0) throw new NoteEditError('A nota já está no início da música.');
        if (previous && previous.start + previous.length > start) {
          if (start <= previous.start) {
            throw new NoteEditError('A nota anterior ficaria sem duração. Junte as duas.');
          }
          previous.length = start - previous.start;
        }
      }
      note.start = start;
      note.length = end - start;
      return start;
    }

    case 'end':
    case 'length': {
      const newEnd =
        edit.type === 'length'
          ? note.start + edit.ticks
          : stepFrom(end, edit.steps, edit.by ?? 'sixteenth', doc);
      if (newEnd <= note.start) throw new NoteEditError('A nota ficaria sem duração.');
      if (newEnd > doc.measures.length * measureTicks(doc.time)) {
        throw new NoteEditError('A música acaba aqui.');
      }
      if (next && newEnd > next.start) {
        const nextEnd = next.start + next.length;
        if (newEnd >= nextEnd) {
          throw new NoteEditError('A próxima nota ficaria sem duração. Junte as duas.');
        }
        next.start = newEnd;
        next.length = nextEnd - newEnd;
      }
      note.length = newEnd - note.start;
      return note.start;
    }

    case 'pitch': {
      const tone = toneOn(note, edit.on);
      if (note.kind !== 'note' || tone?.midi === undefined) {
        throw new NoteEditError('Só dá para mudar a altura de uma nota sozinha.');
      }
      const midi = tone.midi + edit.semitones;
      const instrument = getInstrument(doc.instrument);
      const others = note.tones.filter((t) => t !== tone);
      const isFree = ({ string }: { string: StringName }) =>
        !others.some((t) => t.position?.string === string);
      const options = findPositionsForPitch(instrument, midi).filter(isFree);
      const from = tone.position?.fret ?? 0;
      const nearest = [...options].sort((a, b) => Math.abs(a.fret - from) - Math.abs(b.fret - from));
      const isOctave = Math.abs(edit.semitones) === 12;
      const place =
        // An octave on the same string is twelve frets away; another string keeps the hand in place
        (!isOctave && options.find((p) => p.string === tone.position?.string)) ||
        (others.length > 0 ? nearest[0] : suggestPosition(instrument, midi, tone.position?.fret));
      if (!place) {
        throw new NoteEditError(
          others.length > 0
            ? 'Não há corda livre para esta altura.'
            : 'Esta altura não existe no instrumento.',
        );
      }
      const changed = {
        midi,
        pitch: nameNote(midi, doc),
        position: { string: place.string, fret: place.fret },
      };
      note.tones = note.tones.map((t) => (t === tone ? changed : t));
      return note.start;
    }

    case 'place': {
      const tone = toneOn(note, edit.on);
      const fits =
        tone?.midi !== undefined &&
        findPositionsForPitch(doc.instrument, tone.midi).some(
          (p) => p.string === edit.string && p.fret === edit.fret,
        );
      if (!fits) throw new NoteEditError('Esta nota não existe nessa casa.');
      if (note.tones.some((t) => t !== tone && t.position?.string === edit.string)) {
        throw new NoteEditError(`A corda ${edit.string} já está em uso por outra nota.`);
      }
      const taken = { ...tone, position: { string: edit.string, fret: edit.fret }, finger: undefined };
      note.tones = note.tones.map((t) => (t === tone ? taken : t));
      return note.start;
    }

    case 'string': {
      const [tone] = note.tones;
      const from = tone.position?.string;
      if (note.tones.length > 1 || tone.midi === undefined || !from) {
        throw new NoteEditError('Só dá para mudar a corda de uma nota sozinha.');
      }
      const strings = [...doc.instrumentProfile.strings].sort((a, b) => a.openMidi - b.openMidi);
      const to = strings[strings.findIndex((s) => s.name === from) + edit.steps];
      if (!to) {
        throw new NoteEditError(`A nota já está na corda mais ${edit.steps > 0 ? 'aguda' : 'grave'}.`);
      }
      const place = findPositionsForPitch(doc.instrument, tone.midi).find((p) => p.string === to.name);
      if (!place) throw new NoteEditError(`Esta nota não existe na corda ${to.name}.`);
      note.tones = [
        { ...tone, position: { string: place.string, fret: place.fret }, finger: undefined },
      ];
      return note.start;
    }

    case 'technique': {
      const { technique } = edit;
      if (technique === 'legato' || technique === 'slide') linkNote(line, index, technique, doc);
      else {
        const attack = technique && (technique === 'slap' ? 'S' : 'P');
        note.techniques = withAttack(note.techniques, attack);
      }
      return note.start;
    }

    case 'swapLegato':
      if (!linkOf(note.techniques)) throw new NoteEditError('Esta nota não é ligada nem slide.');
      note.techniques = note.techniques.map((t) => SWAPPED[t] ?? t);
      return note.start;

    case 'ghost': {
      if (edit.dead === (note.kind === 'ghost')) return note.start;
      const [{ position, finger }] = note.tones;
      if (edit.dead) {
        if (note.tones.length > 1) {
          throw new NoteEditError('Só dá para abafar uma nota sozinha. Tire a outra antes.');
        }
        note.kind = 'ghost';
        note.tones = [{ position, finger }];
        // It cannot be held, so each figure of a long one would be another attack
        const size = measureTicks(doc.time);
        const at = note.start % size;
        const figures = splitInFigures(at, Math.min(note.length, size - at), doc.time);
        note.length = figures?.[0].ticks ?? note.length;
      } else {
        const place = position ?? soundNear(line, note.start)?.tones[0].position ?? lowestPlace(doc);
        const midi = fretToMidi(doc.instrument, place.string, place.fret);
        note.kind = 'note';
        note.tones = [{ midi, pitch: nameNote(midi, doc), position: place, finger }];
      }
      return note.start;
    }

    case 'addTone': {
      const lowest = Math.min(...note.tones.map((tone) => tone.midi ?? Infinity));
      if (note.kind !== 'note' || !Number.isFinite(lowest)) {
        throw new NoteEditError('Uma nota morta não toca junto com outra.');
      }
      if (typeof edit.at === 'string') {
        const third = hasMinorThird(doc, note.start, lowest) ? 3 : 4;
        const semitones = { fifth: 7, octave: 12, tenth: 12 + third }[edit.at];
        note.tones = withTone(note, lowest + semitones, doc);
      } else {
        const { string, fret } = edit.at;
        const { strings, frets } = doc.instrumentProfile;
        if (!strings.some((s) => s.name === string) || !(fret >= 0 && fret <= frets)) {
          throw new NoteEditError(`Escolha uma casa de 0 a ${frets}.`);
        }
        if (note.tones.some((tone) => tone.position?.string === string)) {
          throw new NoteEditError(`A corda ${string} já está em uso por outra nota.`);
        }
        const midi = fretToMidi(doc.instrument, string, fret);
        const pitch = nameNote(midi, doc);
        note.tones = [...note.tones, { midi, pitch, position: { string, fret } }];
      }
      note.tones.sort((a, b) => (a.midi ?? 0) - (b.midi ?? 0));
      return note.start;
    }

    case 'removeTone': {
      const tone = toneOn(note, edit.string);
      if (!tone) throw new NoteEditError(`Não há nota na corda ${edit.string}.`);
      if (note.tones.length === 1) {
        throw new NoteEditError('Esta é a única nota. Para tirá-la, use Apagar.');
      }
      note.tones = note.tones.filter((t) => t !== tone);
      return note.start;
    }

    case 'remove':
      line.splice(index, 1);
      return (previous ?? next)?.start ?? 0;

    case 'confirm':
      return note.start;
  }
}

/** Changes several notes in the line and returns where the ones to keep selected start. */
function applyToAll(
  line: LineNote[],
  notes: readonly LineNote[],
  edit: NoteEdit,
  doc: EpartDocument,
): NoteStart[] {
  if (notes.length === 1) return [applyEdit(line, line.indexOf(notes[0]), edit, doc)];

  let targets = [...notes];
  if (edit.type === 'join') {
    // They become one note, instead of also joining the one before them
    const first = line.indexOf(notes[0]);
    if (notes.some((note, i) => line[first + i] !== note)) {
      throw new NoteEditError('Só dá para juntar notas vizinhas.');
    }
    targets.shift();
  } else if (edit.type === 'untie') {
    const tied = targets.filter((note) => tiedStarts(doc, note).length > 0);
    if (tied.length > 0) targets = tied;
  } else if (edit.type === 'split' && edit.by) {
    const { by } = edit;
    const long = targets.filter((note) => splitCount(doc, note, by) > 1);
    if (long.length > 0) targets = long;
  } else if (edit.type === 'length' || ('steps' in edit && edit.steps > 0)) {
    // The last one goes first, to make room for the others
    targets.reverse();
  }

  const size = measureTicks(doc.time);
  // In a phrase, the first note has nothing to be linked to, and not all of them are linked
  const skipsUnfit =
    edit.type === 'swapLegato' ||
    (edit.type === 'technique' && (edit.technique === 'legato' || edit.technique === 'slide'));
  let unfit = 0;
  const results = targets.map((note) => {
    const measure = Math.floor(note.start / size) + 1;
    try {
      return applyEdit(line, line.indexOf(note), edit, doc);
    } catch (e) {
      if (!(e instanceof NoteEditError)) throw e;
      unfit += 1;
      if (skipsUnfit && unfit < targets.length) return note.start;
      throw new NoteEditError(`Compasso ${measure}: ${e.message}`);
    }
  });
  if (edit.type === 'join') return [notes[0].start];
  if (edit.type === 'length' && notes.some((note) => note.length !== edit.ticks)) {
    throw new NoteEditError('As notas selecionadas não cabem com esta duração.');
  }
  if (edit.type === 'remove') {
    // One neighbour is enough to go on from
    return results.filter((start) => line.some((note) => note.start === start)).slice(0, 1);
  }
  // Read at the end, as a note may be pushed by the next one to change
  return notes.map((note) => note.start);
}

/**
 * Whether a measure ends in a tie that holds nothing, as the next note is another one. It would
 * hold the note that comes to be there, if it is the same.
 */
function endsInLooseTie(doc: EpartDocument, line: readonly LineNote[], index: number): boolean {
  const end = (index + 1) * measureTicks(doc.time);
  const last = doc.measures[index]?.events.at(-1);
  return last?.tie === true && !line.some((n) => n.start < end && n.start + n.length > end);
}

/** The measures where the two lines do not have the same notes. */
function changedMeasures(before: readonly LineNote[], after: readonly LineNote[], size: number) {
  const measures = new Set<number>();
  const compare = (line: readonly LineNote[], other: readonly LineNote[]) => {
    const others = new Map(other.map((note) => [note.start, note]));
    for (const note of line) {
      const twin = others.get(note.start);
      if (
        twin?.length === note.length &&
        twin.tones === note.tones &&
        twin.techniques === note.techniques
      ) {
        continue;
      }
      const last = Math.floor((note.start + note.length - 1) / size);
      for (let i = Math.floor(note.start / size); i <= last; i++) measures.add(i);
    }
  };
  compare(before, after);
  compare(after, before);
  return measures;
}

/**
 * Changes notes of a study, all of them or none, and rewrites only the measures they touch.
 * Returns the new source and where the notes to keep selected start.
 */
export function editNotes(
  yamlText: string,
  doc: EpartDocument,
  starts: readonly NoteStart[],
  edit: NoteEdit,
): { yaml: string; starts: NoteStart[] } {
  if (doc.instrumentProfile.strings.length === 0) {
    throw new NoteEditError('A edição de notas só existe para instrumentos de corda.');
  }
  const before = readNoteLine(doc);
  const { copies: line, origins } = copyLine(before);
  const notes = line.filter((note) => starts.includes(note.start));
  if (notes.length === 0 || notes.length < new Set(starts).size) {
    throw new NoteEditError('A nota não existe mais.');
  }
  const spans = notes.map(({ start, length }) => ({ start, end: start + length }));
  const noteOf = new Map(line.map((note) => [note.start, note]));
  let selected = applyToAll(line, notes, edit, doc);
  settleLinks(line, origins, doc);
  if (edit.type === 'split' && edit.by) {
    // Every part, to be listened to and changed together
    selected = line
      .map((note) => note.start)
      .filter((start) => spans.some((span) => start >= span.start && start < span.end));
  }
  // How a note is played says nothing about its pitch and place, which are still to be checked
  const isTechnique = ['technique', 'swapLegato', 'ghost'].includes(edit.type);
  // The note selected after a removal was not checked
  const settled = isTechnique || edit.type === 'remove' ? [] : selected;
  const marks = reviewMarks(doc)
    .filter((mark) => isTechnique || !starts.includes(mark))
    // A note that was pushed to another place takes its doubt along
    .map((mark) => noteOf.get(mark)?.start ?? mark)
    .filter((mark) => !settled.includes(mark));
  return { yaml: writeMarkedLine(yamlText, doc, before, line, marks), starts: selected };
}

/**
 * Puts a note in place of a rest, as long as the step or as what is free there. It sounds like the
 * note before it, or the next one at the beginning, to be changed from there.
 */
export function addNote(
  yamlText: string,
  doc: EpartDocument,
  tick: NoteStart,
  by: NoteStep,
): { yaml: string; starts: NoteStart[] } {
  if (doc.instrumentProfile.strings.length === 0) {
    throw new NoteEditError('A edição de notas só existe para instrumentos de corda.');
  }
  const rest = restAt(doc, tick);
  if (!rest) throw new NoteEditError('A pausa não existe mais.');

  const before = readNoteLine(doc);
  const next = before.find((note) => note.start > tick);
  const free = (next?.start ?? doc.measures.length * measureTicks(doc.time)) - tick;
  // A straight note would leave a sliver of the triplet
  const length = isStraight(rest.length) ? NOTE_STEPS[by] : rest.length;

  const open = lowestPlace(doc);
  const openMidi = fretToMidi(doc.instrument, open.string, open.fret);
  const { pitch, midi, position } = soundNear(before, tick)?.tones[0] ?? {
    pitch: midiToPitch(openMidi),
    midi: openMidi,
    position: open,
  };
  const added: LineNote = {
    start: tick,
    length: Math.min(length, free),
    kind: 'note',
    tones: [{ pitch, midi, position }],
    techniques: [],
  };
  const line = [...before, added].sort((a, b) => a.start - b.start);
  return { yaml: writeLine(yamlText, doc, before, line, [tick]), starts: [tick] };
}

/**
 * Puts copies of notes where a note or a rest starts, as far from each other as they were. What was
 * there gives way, from the start of the first one to the end of the last one.
 */
export function pasteNotes(
  yamlText: string,
  doc: EpartDocument,
  tick: NoteStart,
  copied: readonly LineNote[],
): { yaml: string; starts: NoteStart[] } {
  if (doc.instrumentProfile.strings.length === 0) {
    throw new NoteEditError('A edição de notas só existe para instrumentos de corda.');
  }
  if (copied.length === 0) throw new NoteEditError('Nenhuma nota foi copiada.');
  const from = Math.min(...copied.map((note) => note.start));
  const copies = copyLine([...copied].sort((a, b) => a.start - b.start));
  const pasted = copies.copies;
  for (const note of pasted) {
    note.start += tick - from;
    // What it was linked to may not have been copied, so its link has to make sense in the new place
    const origin = copies.origins.get(note)!;
    origin.direction ||= writtenDirection(note.techniques);
  }
  const end = Math.max(...pasted.map((note) => note.start + note.length));
  if (end > doc.measures.length * measureTicks(doc.time)) {
    throw new NoteEditError('As notas copiadas não cabem: a música acaba antes.');
  }

  const before = readNoteLine(doc);
  const old = copyLine(before);
  const line = [
    ...old.copies.filter((note) => note.start < tick || note.start >= end),
    ...pasted,
  ].sort((a, b) => a.start - b.start);
  settleLinks(line, new Map([...old.origins, ...copies.origins]), doc);
  const starts = pasted.map((note) => note.start);
  return { yaml: writeLine(yamlText, doc, before, line, starts), starts };
}

/**
 * Takes notes to another place of the piece, all by the same distance, leaving rests where they
 * were. The others stay where they are: whatever would sound over the next note ends where that one
 * starts, and only a note that starts at the very same place is replaced.
 */
export function moveNotes(
  yamlText: string,
  doc: EpartDocument,
  starts: readonly NoteStart[],
  ticks: number,
  by: NoteStep,
): { yaml: string; starts: NoteStart[] } {
  if (doc.instrumentProfile.strings.length === 0) {
    throw new NoteEditError('A edição de notas só existe para instrumentos de corda.');
  }
  const before = readNoteLine(doc);
  const { copies, origins } = copyLine(before);
  const chosen = copies.filter((note) => starts.includes(note.start));
  if (chosen.length === 0 || chosen.length < new Set(starts).size) {
    throw new NoteEditError('A nota não existe mais.');
  }
  if (ticks === 0) return { yaml: yamlText, starts: chosen.map((note) => note.start) };

  const total = doc.measures.length * measureTicks(doc.time);
  // Whole beats away the rhythm is the same, so a triplet goes on being one
  const keepsLength = ticks % TICKS_PER_QUARTER === 0;
  const places = new Set(chosen.map((note) => note.start + ticks));
  const others = copies.filter((note) => !chosen.includes(note) && !places.has(note.start));
  const moved = chosen;
  for (const note of moved) {
    note.start += ticks;
    if (!keepsLength) note.length = lengthFor(note.length, by);
  }
  if (moved[0].start < 0) throw new NoteEditError('As notas não cabem: a música começa depois.');
  if (moved[moved.length - 1].start >= total) {
    throw new NoteEditError('As notas não cabem: a música acaba antes.');
  }

  const line = [...others, ...moved].sort((a, b) => a.start - b.start);
  line.forEach((note, i) => {
    const next = line[i + 1] as LineNote | undefined;
    note.length = Math.min(note.length, (next?.start ?? total) - note.start);
    if (by === 'triplet' && next && !moved.includes(note) && moved.includes(next)) {
      fitBeforeTriplet(note, next.start, doc);
    }
  });
  settleLinks(line, origins, doc);
  const selected = moved.map((note) => note.start);
  return {
    yaml: writeLine(yamlText, doc, before, line, [...starts, ...selected]),
    starts: selected,
  };
}

/**
 * Takes whole measures (0-based) out of the piece; the next ones come in their place, as they are
 * written. A note held across them goes on being held. The recording skips the same measures, so it
 * stays lined up with the others, and a part that loses its first measure starts at the next one.
 */
export function removeMeasures(
  yamlText: string,
  doc: EpartDocument,
  measures: readonly number[],
): { yaml: string; starts: NoteStart[] } {
  if (doc.instrumentProfile.strings.length === 0) {
    throw new NoteEditError('A edição de notas só existe para instrumentos de corda.');
  }
  const removed = [...new Set(measures)].sort((a, b) => a - b);
  const kept = doc.measures.map((m) => m.index).filter((index) => !removed.includes(index));
  if (removed.length === 0 || kept.length + removed.length > doc.measures.length) {
    throw new NoteEditError('O compasso não existe mais.');
  }
  if (kept.length === 0) throw new NoteEditError('A música precisa ter pelo menos um compasso.');

  const size = measureTicks(doc.time);
  /** Where a tick goes; the ones that were taken out go to the barline that closes the gap. */
  const placeOf = (tick: number) =>
    removed.reduce((at, i) => at - Math.min(size, Math.max(0, tick - i * size)), tick);
  const before = readNoteLine(doc);
  const { copies, origins } = copyLine(before);
  const line = copies.filter((note) => {
    const start = placeOf(note.start);
    const length = placeOf(note.start + note.length) - start;
    if (removed.includes(Math.floor(note.start / size))) note.techniques = [];
    Object.assign(note, { start, length });
    return length > 0;
  });
  settleLinks(line, origins, doc);

  const updates = new Map<number, (measure: Record<string, unknown>) => Record<string, unknown>>();
  const sections = marksWithout(doc, removed);
  kept.forEach((index, i) => {
    // Only a tie into, or out of, what was taken out is written in another way
    const notes = writeMeasureNotes(line, i, doc.time);
    const notesChanged =
      notes !== writeMeasureNotes(before, index, doc.time) ||
      ((kept[i + 1] ?? index + 1) !== index + 1 && endsInLooseTie(doc, before, index));
    if (!notesChanged && !sections.has(index)) return;
    if (notesChanged && notes === null) throw new NoteEditError('Não há figura para esta duração.');
    updates.set(index, (measure) => ({
      ...(sections.has(index) ? withSection(measure, sections.get(index)) : measure),
      ...(notesChanged ? { notes } : {}),
    }));
  });
  let yaml = updates.size > 0 ? updateMeasures(yamlText, updates) : yamlText;
  yaml = deleteMeasures(yaml, removed);
  const { recording } = doc;
  if (recording) {
    const skipped = removed.map((index) => recordedMeasure(recording, index) + 1);
    const skip = [...new Set([...(recording.skip ?? []), ...skipped])].sort((a, b) => a - b);
    yaml = setRecordingSkip(yaml, skip);
  }
  return { yaml, starts: [Math.min(removed[0], kept.length - 1) * size] };
}

/** A measure and the one its notes go to, both 0-based. */
export interface MeasureCopy {
  from: number;
  to: number;
}

/**
 * Puts the notes of some measures in the place of others. What the measures around them hold into
 * the copies, or out of them, follows the source where it can; a note that is left without its
 * attack gets one, and a mark to be checked.
 */
function copyInto(
  doc: EpartDocument,
  copies: readonly MeasureCopy[],
): { before: LineNote[]; line: LineNote[]; marks: NoteStart[] } {
  if (doc.instrumentProfile.strings.length === 0) {
    throw new NoteEditError('A edição de notas só existe para instrumentos de corda.');
  }
  const count = doc.measures.length;
  if (copies.some(({ from, to }) => Math.min(from, to) < 0 || Math.max(from, to) >= count)) {
    throw new NoteEditError('O compasso não existe mais.');
  }
  // Measures in a row go together, so what is held between them goes on being held
  const runs: Array<MeasureCopy & { count: number }> = [];
  for (const { from, to } of [...copies].sort((a, b) => a.to - b.to)) {
    const run = runs[runs.length - 1];
    if (run && run.from + run.count === from && run.to + run.count === to) run.count += 1;
    else runs.push({ from, to, count: 1 });
  }

  const size = measureTicks(doc.time);
  const before = readNoteLine(doc);
  const { copies: old, origins } = copyLine(before);
  let line = old;
  let struck: NoteStart[] = [];
  for (const run of runs) {
    const [from, to] = [run.from * size, run.to * size];
    const [fromEnd, end] = [from + run.count * size, to + run.count * size];
    const endOf = (note: LineNote) => note.start + note.length;
    const heldOut = line.find((note) => note.start < end && endOf(note) > end);
    const heldUntil = heldOut ? endOf(heldOut) : end;
    const others = line.filter((note) => note.start < to || note.start >= end);
    struck = struck.filter((start) => start < to || start >= end);

    const previous = others.filter((note) => note.start < to).at(-1);
    const reaches = previous !== undefined && endOf(previous) >= to;
    if (previous && reaches) previous.length = to - previous.start;

    let last: LineNote | undefined;
    before.forEach((note, i) => {
      if (note.start >= fromEnd || endOf(note) <= from) return;
      const start = Math.max(note.start, from) + to - from;
      const length = Math.min(endOf(note), fromEnd) + to - from - start;
      const isHeld = note.start < from;
      if (isHeld && previous && reaches && soundsLike(previous.tones, note.tones)) {
        previous.length += length;
        last = previous;
        return;
      }
      last = { ...note, start, length, techniques: isHeld ? [] : note.techniques };
      const direction = directionInto(before, i) || writtenDirection(note.techniques);
      origins.set(last, { tones: note.tones, direction });
      if (isHeld) struck.push(start);
      others.push(last);
    });

    if (heldOut) {
      const goesOn = before.some((note) => note.start < fromEnd && endOf(note) > fromEnd);
      if (goesOn && last) last.length = heldUntil - last.start;
      else {
        const tail = { ...heldOut, start: end, length: heldUntil - end, techniques: [] };
        origins.set(tail, { tones: tail.tones, direction: 0 });
        struck.push(end);
        others.push(tail);
      }
    }
    line = others.sort((a, b) => a.start - b.start);
  }
  settleLinks(line, origins, doc);

  const isSame = (index: number) =>
    writeMeasureNotes(line, index, doc.time) === writeMeasureNotes(before, index, doc.time);
  const sources = new Map(copies.map(({ from, to }) => [to, from]));
  const marks = reviewMarks(doc);
  const copied = marks.filter((mark) => {
    const to = Math.floor(mark / size);
    const from = sources.get(to);
    // The same notes, already checked in one of the two places
    return from === undefined || (isSame(to) && marks.includes(mark + (from - to) * size));
  });
  for (const [to, from] of sources) {
    if (isSame(to)) continue;
    const inSource = marks.filter((mark) => Math.floor(mark / size) === from);
    copied.push(...inSource.map((mark) => mark + (to - from) * size));
  }
  const wasThere = (start: NoteStart) =>
    isSame(Math.floor(start / size)) && before.some((note) => note.start === start);
  return { before, line, marks: [...copied, ...struck.filter((start) => !wasThere(start))] };
}

/** What a copy would change in a measure. */
export interface MeasureChange extends MeasureCopy {
  /** The notes, or only which of them are still to be checked. */
  kind: 'notes' | 'marks';
  /** Its notes as they are and as they would be. */
  before: string;
  after: string;
}

/** What each measure would become with the notes of another; the ones left as they are do not come. */
export function previewCopy(doc: EpartDocument, copies: readonly MeasureCopy[]): MeasureChange[] {
  const { before, line, marks } = copyInto(doc, copies);
  const size = measureTicks(doc.time);
  const starts = new Set(line.map((note) => note.start));
  const marksIn = (all: readonly NoteStart[], index: number) =>
    [...new Set(all)].filter((mark) => Math.floor(mark / size) === index && starts.has(mark)).length;
  const old = reviewMarks(doc);
  return copies.flatMap(({ from, to }): MeasureChange[] => {
    const notes = {
      before: writeMeasureNotes(before, to, doc.time) ?? '',
      after: writeMeasureNotes(line, to, doc.time) ?? '',
    };
    if (notes.before !== notes.after) return [{ from, to, kind: 'notes', ...notes }];
    return marksIn(old, to) === marksIn(marks, to) ? [] : [{ from, to, kind: 'marks', ...notes }];
  });
}

/**
 * Puts the notes of some measures in the place of others, all of them or none. The marks to check
 * go along, but the same notes stay checked if they were checked in either place.
 */
export function copyMeasures(
  yamlText: string,
  doc: EpartDocument,
  copies: readonly MeasureCopy[],
): string {
  const { before, line, marks } = copyInto(doc, copies);
  return writeMarkedLine(yamlText, doc, before, line, marks);
}

/**
 * Puts a part again from another measure on (0-based), in the place of what is there, with the same
 * name: from then on, the two are the same part.
 */
export function pastePart(
  yamlText: string,
  doc: EpartDocument,
  part: Part,
  start: number,
): string {
  const length = part.end - part.start + 1;
  const end = start + length - 1;
  if (end >= doc.measures.length) {
    throw new NoteEditError('A parte não cabe aqui: a música acaba antes.');
  }
  if (start <= part.end && end >= part.start) {
    throw new NoteEditError('A parte não pode ser colada sobre ela mesma.');
  }
  const copies = Array.from({ length }, (_, i) => ({ from: part.start + i, to: start + i }));
  // Copying notes leaves the marks of the parts where they were
  return setPart(copyMeasures(yamlText, doc, copies), doc, { start, end }, part.name);
}

/** Writes the measures that changed, without the marks of the notes that were settled. */
function writeLine(
  yamlText: string,
  doc: EpartDocument,
  before: readonly LineNote[],
  line: readonly LineNote[],
  settled: readonly NoteStart[],
): string {
  const marks = reviewMarks(doc).filter((mark) => !settled.includes(mark));
  return writeMarkedLine(yamlText, doc, before, line, marks);
}

/** Writes the measures that changed, with these marks where there still is a note. */
function writeMarkedLine(
  yamlText: string,
  doc: EpartDocument,
  before: readonly LineNote[],
  line: readonly LineNote[],
  wanted: readonly NoteStart[],
): string {
  const left = new Set(line.map((note) => note.start));
  const marks = [...new Set(wanted)].filter((mark) => left.has(mark)).sort((a, b) => a - b);

  const size = measureTicks(doc.time);
  const changed = changedMeasures(before, line, size);
  const updates = new Map<number, (measure: Record<string, unknown>) => Record<string, unknown>>();
  for (const { index: i, review: oldReview } of doc.measures) {
    const review = marks
      .filter((mark) => mark >= i * size && mark < (i + 1) * size)
      .map((mark) => Number(((mark - i * size) / TICKS_PER_QUARTER).toFixed(4)));
    const isLoose = changed.has(i + 1) && endsInLooseTie(doc, before, i);
    const notes = changed.has(i) || isLoose ? writeMeasureNotes(line, i, doc.time) : undefined;
    // A note untied from the measure before is still written the same way in this one
    const notesChanged =
      notes !== undefined && (isLoose || notes !== writeMeasureNotes(before, i, doc.time));
    const old = oldReview ?? [];
    const marksChanged =
      review.length !== old.length || review.some((beat) => !old.some((o) => toTicks(o) === toTicks(beat)));
    if (!notesChanged && !marksChanged) continue;
    if (notes === null) throw new NoteEditError('Não há figura para esta duração.');
    updates.set(i, ({ review: _old, ...measure }) => ({
      ...measure,
      ...(notesChanged ? { notes } : {}),
      ...(review.length > 0 ? { review } : {}),
    }));
  }
  return updates.size > 0 ? updateMeasures(yamlText, updates) : yamlText;
}
