import { findPositionsForPitch, getInstrument, midiToPitch, suggestPosition } from './instruments.js';
import { deleteMeasures, updateMeasures } from './measure-edit.js';
import {
  measureTicks,
  readNoteLine,
  SIXTEENTH,
  toTicks,
  TICKS_PER_QUARTER,
  writeMeasureNotes,
  type LineNote,
} from './note-line.js';
import { recordedMeasure, setRecordingSkip } from './song-info.js';
import type { EpartDocument, StringName } from './types.js';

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
  /** By a half step, or by an octave. */
  | { type: 'pitch'; semitones: 1 | -1 | 12 | -12 }
  | { type: 'place'; string: StringName; fret: number }
  /** The same pitch on the next string, up to the thinner ones or down to the thicker ones. */
  | { type: 'string'; steps: 1 | -1 }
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

/** The rest that is written at a place of the piece. */
export function restAt(
  doc: EpartDocument,
  tick: number,
): Pick<LineNote, 'start' | 'length'> | undefined {
  const size = measureTicks(doc.time);
  const index = Math.floor(tick / size);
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
 * triplet eighth between them, which would be hard to read.
 */
function fitBeforeTriplet(previous: LineNote, start: number, doc: EpartDocument): void {
  const size = measureTicks(doc.time);
  const onGrid = (tick: number) => (tick % size) % NOTE_STEPS.triplet === 0;
  const end = previous.start + previous.length;
  const gap = start - end;
  if (gap <= 0 || gap >= NOTE_STEPS.triplet || onGrid(end) || !onGrid(previous.start)) return;
  previous.length = stepFrom(end, -1, 'triplet', doc) - previous.start;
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
        const parts = Array.from({ length: count }, (_, i) => ({
          ...note,
          start: note.start + i * step,
          length: Math.min(step, note.length - i * step),
          techniques: i === 0 ? note.techniques : [],
        }));
        line.splice(index, 1, ...parts);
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
      const starts = [note.start, ...tiedStarts(doc, note)];
      if (starts.length === 1) throw new NoteEditError('Esta nota não tem ligadura para separar.');
      const parts = starts.map((start, i) => ({
        ...note,
        start,
        length: (starts[i + 1] ?? end) - start,
        techniques: i === 0 ? note.techniques : [],
      }));
      line.splice(index, 1, ...parts);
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
      const [tone] = note.tones;
      if (note.kind !== 'note' || note.tones.length > 1 || tone.midi === undefined) {
        throw new NoteEditError('Só dá para mudar a altura de uma nota sozinha.');
      }
      const midi = tone.midi + edit.semitones;
      const instrument = getInstrument(doc.instrument);
      const options = findPositionsForPitch(instrument, midi);
      const isOctave = Math.abs(edit.semitones) === 12;
      const place =
        // An octave on the same string is twelve frets away; another string keeps the hand in place
        (!isOctave && options.find((p) => p.string === tone.position?.string)) ||
        suggestPosition(instrument, midi, tone.position?.fret);
      if (!place) throw new NoteEditError('Esta altura não existe no instrumento.');
      const flats = Boolean(doc.key?.includes('b')) || doc.key === 'F';
      note.tones = [
        {
          midi,
          pitch: midiToPitch(midi, flats),
          position: { string: place.string, fret: place.fret },
        },
      ];
      return note.start;
    }

    case 'place': {
      const [tone] = note.tones;
      const fits =
        note.tones.length === 1 &&
        tone.midi !== undefined &&
        findPositionsForPitch(doc.instrument, tone.midi).some(
          (p) => p.string === edit.string && p.fret === edit.fret,
        );
      if (!fits) throw new NoteEditError('Esta nota não existe nessa casa.');
      note.tones = [{ ...tone, position: { string: edit.string, fret: edit.fret }, finger: undefined }];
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
  const results = targets.map((note) => {
    const measure = Math.floor(note.start / size) + 1;
    try {
      return applyEdit(line, line.indexOf(note), edit, doc);
    } catch (e) {
      if (!(e instanceof NoteEditError)) throw e;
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
  const line = before.map((note) => ({ ...note }));
  const notes = line.filter((note) => starts.includes(note.start));
  if (notes.length === 0 || notes.length < new Set(starts).size) {
    throw new NoteEditError('A nota não existe mais.');
  }
  const spans = notes.map(({ start, length }) => ({ start, end: start + length }));
  let selected = applyToAll(line, notes, edit, doc);
  if (edit.type === 'split' && edit.by) {
    // Every part, to be listened to and changed together
    selected = line
      .map((note) => note.start)
      .filter((start) => spans.some((span) => start >= span.start && start < span.end));
  }
  // The note selected after a removal was not checked
  const settled = edit.type === 'remove' ? starts : [...starts, ...selected];
  return { yaml: writeLine(yamlText, doc, before, line, settled), starts: selected };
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
  const lowest = [...doc.instrumentProfile.strings].sort((a, b) => a.openMidi - b.openMidi)[0];
  if (!lowest) {
    throw new NoteEditError('A edição de notas só existe para instrumentos de corda.');
  }
  const rest = restAt(doc, tick);
  if (!rest) throw new NoteEditError('A pausa não existe mais.');

  const before = readNoteLine(doc);
  const next = before.find((note) => note.start > tick);
  const free = (next?.start ?? doc.measures.length * measureTicks(doc.time)) - tick;
  // A straight note would leave a sliver of the triplet
  const length = isStraight(rest.length) ? NOTE_STEPS[by] : rest.length;

  const pitched = (note: LineNote) => note.kind === 'note' && note.tones[0].midi !== undefined;
  const model =
    before.filter((note) => note.start < tick && pitched(note)).at(-1) ??
    before.find((note) => note.start > tick && pitched(note));
  const { pitch, midi, position } = model?.tones[0] ?? {
    pitch: midiToPitch(lowest.openMidi),
    midi: lowest.openMidi,
    position: { string: lowest.name, fret: 0 },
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
  const pasted = copied
    .map((note) => ({ ...note, start: note.start - from + tick }))
    .sort((a, b) => a.start - b.start);
  const end = Math.max(...pasted.map((note) => note.start + note.length));
  if (end > doc.measures.length * measureTicks(doc.time)) {
    throw new NoteEditError('As notas copiadas não cabem: a música acaba antes.');
  }

  const before = readNoteLine(doc);
  const line = [...before.filter((note) => note.start < tick || note.start >= end), ...pasted].sort(
    (a, b) => a.start - b.start,
  );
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
  const chosen = before.filter((note) => starts.includes(note.start));
  if (chosen.length === 0 || chosen.length < new Set(starts).size) {
    throw new NoteEditError('A nota não existe mais.');
  }
  if (ticks === 0) return { yaml: yamlText, starts: chosen.map((note) => note.start) };

  const total = doc.measures.length * measureTicks(doc.time);
  // Whole beats away the rhythm is the same, so a triplet goes on being one
  const keepsLength = ticks % TICKS_PER_QUARTER === 0;
  const moved = chosen.map((note) => ({
    ...note,
    start: note.start + ticks,
    length: keepsLength ? note.length : lengthFor(note.length, by),
  }));
  if (moved[0].start < 0) throw new NoteEditError('As notas não cabem: a música começa depois.');
  if (moved[moved.length - 1].start >= total) {
    throw new NoteEditError('As notas não cabem: a música acaba antes.');
  }

  const places = new Set(moved.map((note) => note.start));
  const others = before
    .filter((note) => !chosen.includes(note) && !places.has(note.start))
    .map((note) => ({ ...note }));
  const line = [...others, ...moved].sort((a, b) => a.start - b.start);
  line.forEach((note, i) => {
    const next = line[i + 1] as LineNote | undefined;
    note.length = Math.min(note.length, (next?.start ?? total) - note.start);
    if (by === 'triplet' && next && !moved.includes(note) && moved.includes(next)) {
      fitBeforeTriplet(note, next.start, doc);
    }
  });
  const selected = moved.map((note) => note.start);
  return {
    yaml: writeLine(yamlText, doc, before, line, [...starts, ...selected]),
    starts: selected,
  };
}

/**
 * Takes whole measures (0-based) out of the piece; the next ones come in their place, as they are
 * written. A note held across them goes on being held. The recording skips the same measures, so it
 * stays lined up with the others.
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
  const line = before.flatMap((note) => {
    const start = placeOf(note.start);
    const length = placeOf(note.start + note.length) - start;
    if (length === 0) return [];
    const lostAttack = removed.includes(Math.floor(note.start / size));
    return [{ ...note, start, length, techniques: lostAttack ? [] : note.techniques }];
  });

  const updates = new Map<number, (measure: Record<string, unknown>) => Record<string, unknown>>();
  kept.forEach((index, i) => {
    // Only a tie into, or out of, what was taken out is written in another way
    const notes = writeMeasureNotes(line, i, doc.time);
    if (notes === writeMeasureNotes(before, index, doc.time)) return;
    if (notes === null) throw new NoteEditError('Não há figura para esta duração.');
    updates.set(index, (measure) => ({ ...measure, notes }));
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

/** Writes the measures that changed, without the marks of the notes that were settled. */
function writeLine(
  yamlText: string,
  doc: EpartDocument,
  before: readonly LineNote[],
  line: readonly LineNote[],
  settled: readonly NoteStart[],
): string {
  const left = new Set(line.map((note) => note.start));
  const marks = reviewMarks(doc).filter((mark) => !settled.includes(mark) && left.has(mark));

  const size = measureTicks(doc.time);
  const changed = changedMeasures(before, line, size);
  const updates = new Map<number, (measure: Record<string, unknown>) => Record<string, unknown>>();
  for (const { index: i, review: oldReview } of doc.measures) {
    const review = marks
      .filter((mark) => mark >= i * size && mark < (i + 1) * size)
      .map((mark) => Number(((mark - i * size) / TICKS_PER_QUARTER).toFixed(4)));
    const notes = changed.has(i) ? writeMeasureNotes(line, i, doc.time) : undefined;
    // A note untied from the measure before is still written the same way in this one
    const notesChanged = notes !== undefined && notes !== writeMeasureNotes(before, i, doc.time);
    if (!notesChanged && review.length === (oldReview?.length ?? 0)) continue;
    if (notes === null) throw new NoteEditError('Não há figura para esta duração.');
    updates.set(i, ({ review: _old, ...measure }) => ({
      ...measure,
      ...(notesChanged ? { notes } : {}),
      ...(review.length > 0 ? { review } : {}),
    }));
  }
  return updates.size > 0 ? updateMeasures(yamlText, updates) : yamlText;
}
