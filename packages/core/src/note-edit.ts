import { parseDocument } from 'yaml';
import { findPositionsForPitch, getInstrument, midiToPitch, suggestPosition } from './instruments.js';
import { replaceMeasures } from './measure-edit.js';
import {
  measureTicks,
  readNoteLine,
  SIXTEENTH,
  toTicks,
  TICKS_PER_QUARTER,
  writeMeasureNotes,
  type LineNote,
} from './note-line.js';
import type { EpartDocument, StringName } from './types.js';

/** Raised when a note cannot be changed as asked; the message is shown to the player. */
export class NoteEditError extends Error {}

export type NoteEdit =
  /** The previous note is held through this one. */
  | { type: 'join' }
  | { type: 'split' }
  /** Each figure of a tied note becomes a note of its own. */
  | { type: 'untie' }
  /** Takes the whole note elsewhere, as long as it was, leaving a rest where it no longer is. */
  | { type: 'move'; steps: 1 | -1 }
  /** Moves the attack, giving to or taking from what comes before. */
  | { type: 'start'; steps: 1 | -1 }
  /** Moves the end, giving to or taking from what comes after. */
  | { type: 'end'; steps: 1 | -1 }
  /** By a half step, or by an octave. */
  | { type: 'pitch'; semitones: 1 | -1 | 12 | -12 }
  | { type: 'place'; string: StringName; fret: number }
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

/** Where a note goes on in another tied figure, in its own measure or in the next ones. */
export function tiedStarts(doc: EpartDocument, note: LineNote): NoteStart[] {
  const size = measureTicks(doc.time);
  const end = note.start + note.length;
  return doc.measures
    .slice(Math.floor(note.start / size), Math.ceil(end / size))
    .flatMap((m) => m.events.map((event) => m.index * size + toTicks(event.startBeat)))
    .filter((start) => start > note.start && start < end);
}

/** Sixteenths, or triplet eighths for the notes that are off that grid. */
function stepFor(note: LineNote): number {
  return note.start % SIXTEENTH === 0 && note.length % SIXTEENTH === 0
    ? SIXTEENTH
    : TICKS_PER_QUARTER / 3;
}

function halfOf(note: LineNote): number {
  const half = note.length / 2;
  // Whole sixteenths when there is room for them
  return note.length % SIXTEENTH === 0 && note.length > SIXTEENTH
    ? Math.ceil(half / SIXTEENTH) * SIXTEENTH
    : half;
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
      const shift = edit.steps * stepFor(note);
      const start = note.start + shift;
      if (start < 0) throw new NoteEditError('A nota já está no início da música.');
      if (end + shift > doc.measures.length * measureTicks(doc.time)) {
        throw new NoteEditError('A música acaba aqui.');
      }
      if (previous && previous.start + previous.length > start) {
        if (start <= previous.start) {
          throw new NoteEditError('A nota anterior ficaria sem duração. Junte as duas.');
        }
        previous.length = start - previous.start;
      }
      if (next && end + shift > next.start) {
        const nextEnd = next.start + next.length;
        if (end + shift >= nextEnd) {
          throw new NoteEditError('A próxima nota ficaria sem duração. Junte as duas.');
        }
        next.start = end + shift;
        next.length = nextEnd - next.start;
      }
      note.start = start;
      return start;
    }

    case 'start': {
      const step = stepFor(note);
      const start = note.start + edit.steps * step;
      if (edit.steps > 0) {
        if (note.length <= step) throw new NoteEditError('A nota ficaria sem duração.');
        // What was held up to this note goes on being held
        if (previous && previous.start + previous.length === note.start) previous.length += step;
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

    case 'end': {
      const step = stepFor(note);
      const newEnd = end + edit.steps * step;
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

    case 'remove':
      line.splice(index, 1);
      return (previous ?? next)?.start ?? 0;

    case 'confirm':
      return note.start;
  }
}

/**
 * Changes one note of a study and rewrites only the measures it touches. Returns the new source
 * and where the note to keep selected starts.
 */
export function editNote(
  yamlText: string,
  doc: EpartDocument,
  start: NoteStart,
  edit: NoteEdit,
): { yaml: string; start: NoteStart } {
  if (doc.instrumentProfile.strings.length === 0) {
    throw new NoteEditError('A edição de notas só existe para instrumentos de corda.');
  }
  const before = readNoteLine(doc);
  const line = before.map((note) => ({ ...note }));
  const index = line.findIndex((note) => note.start === start);
  if (index < 0) throw new NoteEditError('A nota não existe mais.');
  const selected = applyEdit(line, index, edit, doc);

  const starts = new Set(line.map((note) => note.start));
  const marks = reviewMarks(doc).filter(
    (mark) => mark !== start && mark !== selected && starts.has(mark),
  );

  const size = measureTicks(doc.time);
  const raw = (parseDocument(yamlText).toJS() as { measures: Record<string, unknown>[] }).measures;
  let yaml = yamlText;
  for (let i = doc.measures.length - 1; i >= 0; i--) {
    const notes = writeMeasureNotes(line, i, doc.time);
    const notesChanged = notes !== writeMeasureNotes(before, i, doc.time);
    const review = marks
      .filter((mark) => mark >= i * size && mark < (i + 1) * size)
      .map((mark) => Number(((mark - i * size) / TICKS_PER_QUARTER).toFixed(4)));
    if (!notesChanged && review.length === (doc.measures[i].review?.length ?? 0)) continue;
    if (notes === null) throw new NoteEditError('Não há figura para esta duração.');
    const { review: _old, ...measure } = raw[i];
    const next = {
      ...measure,
      ...(notesChanged ? { notes } : {}),
      ...(review.length > 0 ? { review } : {}),
    };
    // JSON is YAML too
    yaml = replaceMeasures(yaml, i, i, JSON.stringify([next]));
  }
  return { yaml, start: selected };
}
