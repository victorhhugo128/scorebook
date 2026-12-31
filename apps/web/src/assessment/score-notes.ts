import {
  eventTones,
  linkMoves,
  measureTicks,
  readNoteLine,
  TICKS_PER_QUARTER,
  toTicks,
  type EpartDocument,
  type LineNote,
} from '@epart/core';

/** A note of the score that the player has to strike. */
export interface ScoreNote {
  measureIndex: number;
  /** Where it begins in the measure, in quarter notes. */
  beat: number;
  /** The figures that write it, tied ones included. */
  eventIds: string[];
  /** Any of these pitches will do; none for a dead note. */
  midis: number[];
  /** Hammered, pulled or slid into: it has no attack of its own. */
  legato: boolean;
  /** The note before it can be heard going into this one, so plucking it again was not needed. */
  linked: boolean;
}

/** The notes that begin in a measure, and the one it receives from the measure before. */
export interface MeasureNotes {
  notes: ScoreNote[];
  held: ScoreNote | null;
}

const LEGATO = ['h', 'p', '/', '\\'];

/** Whether a note comes straight out of the one before, on the same string. */
const isLinked = (from: LineNote | undefined, to: LineNote) =>
  from !== undefined &&
  from.start + from.length === to.start &&
  linkMoves(from.tones, to.tones).length > 0;

/** Notes struck together of which all are looked for; of more than these, only the lowest is. */
export const MAX_TOGETHER = 2;

/** Whether some of what is written will not be checked. */
export const hasFullChords = (doc: EpartDocument) =>
  doc.measures.some((m) => m.events.some((e) => eventTones(e).length > MAX_TOGETHER));

/** The notes are recognized in the range and in the way of a bass, so the others are left out. */
export function canAssess(doc: EpartDocument): boolean {
  return (
    doc.instrumentProfile.family === 'bass' &&
    doc.measures.some((m) => m.events.some((e) => e.kind !== 'rest'))
  );
}

export function scoreNotes(doc: EpartDocument): MeasureNotes[] {
  const size = measureTicks(doc.time);
  const measures = doc.measures.map((): MeasureNotes => ({ notes: [], held: null }));
  const events = doc.measures.flatMap((measure) =>
    measure.events
      .filter((event) => event.kind !== 'rest')
      .map((event) => ({ event, tick: measure.index * size + toTicks(event.startBeat) })),
  );
  let next = 0;
  let before: LineNote | undefined;
  for (const line of readNoteLine(doc)) {
    const legato = line.techniques.some((t) => LEGATO.includes(t));
    const linked = legato && isLinked(before, line);
    before = line;
    const figures = [];
    const end = line.start + line.length;
    while (next < events.length && events[next].tick < end) figures.push(events[next++].event);
    if (figures.length === 0) continue;
    const measureIndex = Math.floor(line.start / size);
    const note: ScoreNote = {
      measureIndex,
      beat: (line.start % size) / TICKS_PER_QUARTER,
      eventIds: figures.map((event) => event.id),
      midis:
        line.kind === 'ghost'
          ? []
          : eventTones(figures[0]).flatMap((tone) => (tone.midi === undefined ? [] : [tone.midi])),
      legato,
      linked,
    };
    measures[measureIndex].notes.push(note);
    for (let i = measureIndex + 1; i * size < end && i < measures.length; i++) {
      measures[i].held = note;
    }
  }
  return measures;
}

/** Which measure is played when, as the player hears it. */
export interface PlayedMeasure {
  measureIndex: number;
  startTime: number;
  secPerQuarter: number;
}

/** From the end of the count-in to the end of the last measure; empty when none was played. */
export function musicSpan(
  played: readonly PlayedMeasure[],
  quarterBeats: number,
): { start: number; end: number } {
  const last = played.at(-1);
  return {
    start: played[0]?.startTime ?? Infinity,
    end: last ? last.startTime + quarterBeats * last.secPerQuarter : Infinity,
  };
}

export interface ExpectedNote extends ScoreNote {
  /** Order in the take. */
  index: number;
  time: number;
}

/**
 * The notes of the measures played, in order. One held from the measure before is only struck again
 * when the music begins on it.
 */
export function expectedNotes(
  score: readonly MeasureNotes[],
  played: readonly PlayedMeasure[],
): ExpectedNote[] {
  const expected: ExpectedNote[] = [];
  played.forEach(({ measureIndex, startTime, secPerQuarter }, i) => {
    const measure = score[measureIndex];
    if (!measure) return;
    const continues = i > 0 && played[i - 1].measureIndex === measureIndex - 1;
    // There is nothing to come out of where the music begins
    const alone = { measureIndex, beat: 0, legato: false, linked: false };
    const struck = continues
      ? measure.notes
      : [
          ...(measure.held ? [{ ...measure.held, ...alone }] : []),
          ...measure.notes.map((note) => (note.beat === 0 ? { ...note, ...alone } : note)),
        ];
    for (const note of struck) {
      expected.push({
        ...note,
        index: expected.length,
        time: startTime + note.beat * secPerQuarter,
      });
    }
  });
  return expected;
}
