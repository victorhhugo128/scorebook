import type {
  ChordSegment,
  EpartDocument,
  ResolvedNoteEvent,
  TimeScaleMultiplier,
} from '@epart/core';

export type PlaybackStatus = 'stopped' | 'playing' | 'paused';

export interface LoopConfig {
  enabled: boolean;
  startMeasure: number; // 0-based inclusive
  endMeasure: number;   // 0-based inclusive
}

export interface PlaybackSnapshot {
  status: PlaybackStatus;
  isCountingIn: boolean;
  countInBeat: number; // 1-based beat during count-in, 0 otherwise
  currentMeasureIndex: number;
  currentBeat: number;
  activeEventId: string | null;
  activeEvent: ResolvedNoteEvent | null;
  /** What the left hand is playing, on two-staff instruments. */
  activeLeftEvent: ResolvedNoteEvent | null;
  nextEvent: ResolvedNoteEvent | null;
  activeChord?: ChordSegment;
  nextChord?: ChordSegment;
  /** True during the last beat before a chord change, for fretboard ghost-root anticipation. */
  isApproachingNextChord: boolean;
  currentBpm: number;
  effectiveBpm: number;
  timeScale: TimeScaleMultiplier;
  loopIteration: number;
  soundfontStatus: 'idle' | 'loading' | 'ready' | 'fallback';
}

/** A measure that was scheduled, on the clock of the audio context. */
export interface MeasureSpan {
  /** Document and bass line this measure was scheduled from (may differ from the live ones after a swap). */
  doc: EpartDocument;
  bassEvents: ResolvedNoteEvent[];
  isCountIn: boolean;
  measureIndex: number;
  startTime: number;
  endTime: number;
  quarterBeats: number;
  /** Where in the measure the music began, when it began in the middle of it. */
  fromBeat: number;
  bpm: number;
  effectiveBpm: number;
  timeScale: TimeScaleMultiplier;
  loopIteration: number;
}

/** What the engine knows, from which it tells where the music is. */
export interface PlaybackState {
  status: PlaybackStatus;
  doc: EpartDocument | null;
  loop: LoopConfig;
  bpm: number;
  effectiveBpm: number;
  timeScale: TimeScaleMultiplier;
  loopIteration: number;
  soundfontStatus: PlaybackSnapshot['soundfontStatus'];
  /** The notes of a measure on the player's instrument, written or of the guide bass. */
  bassEventsOf: (measureIndex: number) => ResolvedNoteEvent[];
  /** Where the music will begin; `isPlaced` when that is a place of its own, and not just a start. */
  idle: { measureIndex: number; beat: number; isPlaced: boolean };
  /** What is heard now, on the clock of the audio context; null before there is one. */
  now: number | null;
  /** What was scheduled, in order, and the measure that comes after it. */
  spans: readonly MeasureSpan[];
  nextMeasureIndex: number;
}

const EPSILON = 1e-4;

/** The measure that sounds now, the one about to before the first or, after the end, the last. */
export function currentSpan(spans: readonly MeasureSpan[], now: number): MeasureSpan | undefined {
  return spans.find((s) => now < s.endTime) ?? spans.at(-1);
}

/** Index, in the live document, of the measure that follows the given span. */
export function measureAfter(
  spans: readonly MeasureSpan[],
  span: MeasureSpan,
  nextMeasureIndex: number,
): number {
  return spans[spans.indexOf(span) + 1]?.measureIndex ?? nextMeasureIndex;
}

/**
 * Where the music is. The events and chords are the ones of the document, never copies, so that
 * who follows them can tell when nothing changed.
 */
export function takeSnapshot(state: PlaybackState): PlaybackSnapshot {
  const { status, doc, now } = state;
  const resting: PlaybackSnapshot = {
    status,
    isCountingIn: false,
    countInBeat: 0,
    currentMeasureIndex: 0,
    currentBeat: 0,
    activeEventId: null,
    activeEvent: null,
    activeLeftEvent: null,
    nextEvent: null,
    activeChord: undefined,
    nextChord: undefined,
    isApproachingNextChord: false,
    currentBpm: state.bpm,
    effectiveBpm: Math.round(state.effectiveBpm),
    timeScale: state.timeScale,
    loopIteration: state.loopIteration,
    soundfontStatus: state.soundfontStatus,
  };
  if (!doc) return resting;
  if (status !== 'playing' || now === null) return { ...resting, ...whileIdle(state, doc) };

  const span = currentSpan(state.spans, now);
  if (!span) return { ...resting, ...beforeMeasure(state, doc, state.nextMeasureIndex) };

  // The tempo may have changed since this measure was scheduled
  const sounding: PlaybackSnapshot = {
    ...resting,
    currentBpm: span.bpm,
    effectiveBpm: Math.round(span.effectiveBpm),
    timeScale: span.timeScale,
    loopIteration: span.loopIteration,
  };
  const elapsedSec = Math.max(0, now - span.startTime);
  const beat = Math.min(
    span.quarterBeats - 0.0001,
    Math.max(span.fromBeat, elapsedSec * (span.effectiveBpm / 60)),
  );
  if (!span.isCountIn) return { ...sounding, ...duringMeasure(state, doc, span, beat) };

  const countInBeat = Math.floor(beat / doc.time.beatUnitQuarter) + 1;
  return {
    ...sounding,
    ...beforeMeasure(state, doc, span.measureIndex),
    isCountingIn: true,
    countInBeat: Math.max(1, Math.min(doc.time.numerator, countInBeat)),
    isApproachingNextChord: true,
  };
}

/** Stopped, paused or on a note picked by the player. */
function whileIdle(state: PlaybackState, doc: EpartDocument): Partial<PlaybackSnapshot> {
  const { beat, isPlaced } = state.idle;
  const index = Math.max(0, Math.min(doc.measures.length - 1, state.idle.measureIndex));
  const measure = doc.measures[index];
  const activeChord = findActiveChord(measure?.chords ?? [], beat);
  const activeEvent = isPlaced ? findActiveEvent(state.bassEventsOf(index), beat) : null;
  return {
    currentMeasureIndex: index,
    currentBeat: beat,
    activeEventId: activeEvent?.id ?? null,
    activeEvent,
    activeLeftEvent: isPlaced ? findActiveEvent(measure?.leftEvents ?? [], beat) : null,
    nextEvent: findNextPlayableNoteEvent(
      doc,
      state.bassEventsOf,
      index,
      beat,
      activeEvent,
      state.loop,
      { isBeforeMeasureStart: !isPlaced },
    ),
    activeChord,
    nextChord: findUpcomingChord(doc, state.loop, index, activeChord),
  };
}

/** Nothing sounds yet, and this measure is the one that comes. */
function beforeMeasure(
  state: PlaybackState,
  doc: EpartDocument,
  measureIndex: number,
): Partial<PlaybackSnapshot> {
  const activeChord = doc.measures[measureIndex]?.chords[0];
  return {
    currentMeasureIndex: measureIndex,
    nextEvent: findNextPlayableNoteEvent(
      doc,
      state.bassEventsOf,
      measureIndex,
      0,
      null,
      state.loop,
      { isBeforeMeasureStart: true },
    ),
    activeChord,
    nextChord: findUpcomingChord(doc, state.loop, measureIndex, activeChord),
  };
}

/** In the middle of a measure that sounds. */
function duringMeasure(
  state: PlaybackState,
  doc: EpartDocument,
  span: MeasureSpan,
  beat: number,
): Partial<PlaybackSnapshot> {
  const { measureIndex } = span;
  // After a live document swap the sounding measure still comes from the previous document
  const isStale = span.doc !== doc;
  const upcomingIndex = isStale
    ? measureAfter(state.spans, span, state.nextMeasureIndex)
    : measureIndex;
  const measure = span.doc.measures[measureIndex];
  const chords = measure?.chords ?? [];
  const bassEvents = isStale ? span.bassEvents : state.bassEventsOf(measureIndex);
  const activeEvent = findActiveEvent(bassEvents, beat);
  const activeChord = findActiveChord(chords, beat);
  const nextChord = isStale
    ? (chords[activeChord ? chords.indexOf(activeChord) + 1 : 0] ??
      doc.measures[upcomingIndex]?.chords[0])
    : findUpcomingChord(doc, state.loop, measureIndex, activeChord);

  let isApproachingNextChord = false;
  if (activeChord && nextChord && nextChord.symbol !== activeChord.symbol) {
    const chordEndBeat = activeChord.startBeat + activeChord.durationBeats;
    const anticipationWindow = Math.min(1.0, activeChord.durationBeats * 0.4);
    isApproachingNextChord = beat >= chordEndBeat - anticipationWindow - EPSILON;
  }

  return {
    currentMeasureIndex: measureIndex,
    currentBeat: beat,
    activeEventId: activeEvent?.id ?? null,
    activeEvent,
    activeLeftEvent: findActiveEvent(measure?.leftEvents ?? [], beat),
    nextEvent: findNextPlayableNoteEvent(
      doc,
      state.bassEventsOf,
      upcomingIndex,
      isStale ? 0 : beat,
      isStale ? null : activeEvent,
      state.loop,
      { isBeforeMeasureStart: isStale },
    ),
    activeChord,
    nextChord,
    isApproachingNextChord,
  };
}

/** The chord that comes after one, going around the loop. */
function findUpcomingChord(
  doc: EpartDocument,
  loop: LoopConfig,
  measureIndex: number,
  activeChord?: ChordSegment,
): ChordSegment | undefined {
  if (doc.measures.length === 0) return undefined;
  const measure = doc.measures[measureIndex];
  if (measure && activeChord) {
    const idx = measure.chords.indexOf(activeChord);
    if (idx >= 0 && idx + 1 < measure.chords.length) return measure.chords[idx + 1];
  }

  const lastIndex = doc.measures.length - 1;
  const startBound = loop.enabled ? loop.startMeasure : 0;
  const endBound = loop.enabled ? Math.min(loop.endMeasure, lastIndex) : lastIndex;
  const spanLen = Math.max(1, endBound - startBound + 1);
  for (let step = 1; step <= spanLen; step++) {
    const nextIdx =
      measureIndex + step <= endBound
        ? measureIndex + step
        : startBound + ((measureIndex + step - startBound) % spanLen);
    const chord = doc.measures[nextIdx]?.chords[0];
    if (chord) return chord;
  }
  return undefined;
}

function isPlayableNote(ev: ResolvedNoteEvent): boolean {
  return ev.kind === 'note' && ev.midi !== undefined;
}

/**
 * Finds the next bass note to be attacked on the fretboard, skipping rests,
 * ghost notes, and tied continuations of the currently sustained note, while
 * respecting loop bounds across measures.
 */
export function findNextPlayableNoteEvent(
  doc: EpartDocument,
  getMeasureEvents: (measureIndex: number) => ResolvedNoteEvent[],
  measureIndex: number,
  beat: number,
  activeEvent: ResolvedNoteEvent | null,
  loop: LoopConfig,
  options?: { isBeforeMeasureStart?: boolean },
): ResolvedNoteEvent | null {
  const totalMeasures = doc.measures.length;
  if (totalMeasures === 0) return null;

  const safeMeasureIdx = Math.max(0, Math.min(totalMeasures - 1, measureIndex));
  const currentEvents = getMeasureEvents(safeMeasureIdx);

  let carriesTieAcrossBarline = false;
  let tiedMidi: number | undefined;

  if (options?.isBeforeMeasureStart) {
    for (const ev of currentEvents) {
      if (isPlayableNote(ev)) return ev;
    }
  } else if (activeEvent) {
    const activeIdx = currentEvents.findIndex((e) => e.id === activeEvent.id);
    if (activeIdx >= 0) {
      let cursor = activeIdx;
      if (activeEvent.kind === 'note' && activeEvent.midi !== undefined) {
        while (
          currentEvents[cursor].tie &&
          cursor + 1 < currentEvents.length &&
          currentEvents[cursor + 1].kind === 'note' &&
          currentEvents[cursor + 1].midi === activeEvent.midi
        ) {
          cursor += 1;
        }
        if (cursor === currentEvents.length - 1 && currentEvents[cursor].tie) {
          carriesTieAcrossBarline = true;
          tiedMidi = activeEvent.midi;
        }
      }

      for (let i = cursor + 1; i < currentEvents.length; i++) {
        if (isPlayableNote(currentEvents[i])) {
          return currentEvents[i];
        }
      }
    }
  } else {
    for (const ev of currentEvents) {
      if (ev.startBeat >= beat - EPSILON && isPlayableNote(ev)) {
        return ev;
      }
    }
  }

  // Scan subsequent measures respecting loop boundaries
  const candidateMeasures: number[] = [];
  if (loop.enabled) {
    const startBound = Math.max(0, Math.min(totalMeasures - 1, loop.startMeasure));
    const endBound = Math.max(startBound, Math.min(totalMeasures - 1, loop.endMeasure));
    if (safeMeasureIdx >= startBound && safeMeasureIdx <= endBound) {
      const spanLen = endBound - startBound + 1;
      for (let step = 1; step <= spanLen; step++) {
        const nextIdx =
          safeMeasureIdx + step <= endBound
            ? safeMeasureIdx + step
            : startBound + ((safeMeasureIdx + step - startBound) % spanLen);
        candidateMeasures.push(nextIdx);
      }
    } else {
      for (let idx = safeMeasureIdx + 1; idx < totalMeasures; idx++) {
        candidateMeasures.push(idx);
      }
    }
  } else {
    for (let idx = safeMeasureIdx + 1; idx < totalMeasures; idx++) {
      candidateMeasures.push(idx);
    }
  }

  for (const nextIdx of candidateMeasures) {
    const evts = getMeasureEvents(nextIdx);
    if (evts.length === 0) {
      carriesTieAcrossBarline = false;
      continue;
    }

    let startIdx = 0;
    if (
      carriesTieAcrossBarline &&
      tiedMidi !== undefined &&
      evts[0].kind === 'note' &&
      evts[0].midi === tiedMidi
    ) {
      let cursor = 0;
      while (
        evts[cursor].tie &&
        cursor + 1 < evts.length &&
        evts[cursor + 1].kind === 'note' &&
        evts[cursor + 1].midi === tiedMidi
      ) {
        cursor += 1;
      }
      carriesTieAcrossBarline = cursor === evts.length - 1 && evts[cursor].tie;
      startIdx = cursor + 1;
    } else {
      carriesTieAcrossBarline = false;
    }

    for (let i = startIdx; i < evts.length; i++) {
      if (isPlayableNote(evts[i])) {
        return evts[i];
      }
    }
  }

  return null;
}

function findActiveEvent(
  events: ResolvedNoteEvent[],
  beat: number,
): ResolvedNoteEvent | null {
  for (const ev of events) {
    if (
      beat >= ev.startBeat - EPSILON &&
      beat < ev.startBeat + ev.durationBeats - EPSILON
    ) {
      return ev;
    }
  }
  return null;
}

function findActiveChord(
  chords: ChordSegment[],
  beat: number,
): ChordSegment | undefined {
  if (chords.length === 0) return undefined;
  for (const seg of chords) {
    if (
      beat >= seg.startBeat - EPSILON &&
      beat < seg.startBeat + seg.durationBeats - EPSILON
    ) {
      return seg;
    }
  }
  return chords[chords.length - 1];
}
