import * as midiPkg from '@tonejs/midi';
import type { Midi as MidiType } from '@tonejs/midi';
import { Chord, Note } from 'tonal';
import { estimateKey, midiToKeyPitch, relativeMinor } from '../harmony.js';
import {
  measureTicks,
  SIXTEENTH,
  TICKS_PER_QUARTER,
  writeMeasureNotes,
  type LineNote,
} from '../note-line.js';
import type { TimeSignature } from '../types.js';

type MidiModuleShape = {
  Midi?: typeof MidiType;
  default?: { Midi?: typeof MidiType } | typeof MidiType;
};

function resolveMidiCtor(): typeof MidiType {
  const mod = midiPkg as unknown as MidiModuleShape;
  if (typeof mod?.Midi === 'function') return mod.Midi;
  if (typeof mod?.default === 'function') return mod.default;
  if (mod?.default && typeof mod.default === 'object' && typeof mod.default.Midi === 'function') {
    return mod.default.Midi;
  }
  throw new Error('Unable to resolve Midi constructor from @tonejs/midi');
}

export interface MidiTrackSummary {
  index: number;
  name: string;
  channel: number;
  instrumentName: string;
  instrumentFamily: string;
  program: number;
  noteCount: number;
  minMidi: number | null;
  maxMidi: number | null;
  minPitch: string | null;
  maxPitch: string | null;
  avgMidi: number | null;
  isPercussion: boolean;
  isLikelyBass: boolean;
}

export interface QuantizedBassNote {
  beat: number;
  durationBeats: number;
  midi: number;
  pitch: string;
  /** Not played here: it goes on from the measure before. */
  held?: true;
}

export interface MidiMeasureSummary {
  number: number;
  estimatedChord: string | null;
  bassNotes: QuantizedBassNote[];
  bassTokens: string;
}

export interface MidiInspectionReport {
  name: string;
  bpm: number;
  timeSignature: {
    numerator: number;
    denominator: number;
    raw: string;
    quarterBeats: number;
  };
  ppq: number;
  durationSeconds: number;
  totalMeasures: number;
  tracks: MidiTrackSummary[];
  selectedBassTrackIndex: number | null;
  measures: MidiMeasureSummary[];
  /** What the file has and this report does not show. */
  warnings: string[];
}

export interface MidiInspectOptions {
  /** Explicit 0-based track index to inspect as bass. Auto-detected if omitted. */
  trackIndex?: number;
  /** Maximum number of measures to include in the report (defaults to all). */
  maxMeasures?: number;
}

type TrackSigns = Omit<MidiTrackSummary, 'isLikelyBass'>;

/** Whether the track says it is a bass, by its name or by its sound. */
function isNamedBass({ name, instrumentName, instrumentFamily, program }: TrackSigns): boolean {
  const text = `${name} ${instrumentName} ${instrumentFamily}`.toLowerCase();
  if (/drum|kick/.test(text)) return false;
  // GM Bass programs are 32..39
  return /bass|baixo/.test(text) || (program >= 32 && program <= 39);
}

function isTrackLikelyBass(track: TrackSigns): boolean {
  if (track.isPercussion) return false;
  const { avgMidi } = track;
  return isNamedBass(track) || (avgMidi !== null && avgMidi >= 23 && avgMidi <= 52);
}

/** A note on the grid, in the ticks of `note-line.ts`. */
interface GridNote {
  start: number;
  length: number;
  midi: number;
  pitch: string;
}

/** An eighth note triplet. */
const TRIPLET = TICKS_PER_QUARTER / 3;

const snap = (tick: number, step: number) => Math.round(tick / step) * step;
const beatOf = (tick: number) => Math.floor(tick / TICKS_PER_QUARTER);

/** The beats where the notes begin much closer to triplets than to sixteenths. */
function findTripletBeats(starts: readonly number[]): Set<number> {
  const errors = new Map<number, { straight: number; triplet: number }>();
  for (const start of starts) {
    const [straight, triplet] = [snap(start, SIXTEENTH), snap(start, TRIPLET)];
    // What falls on the beat says nothing about how it is divided
    if (straight === triplet) continue;
    const error = errors.get(beatOf(start)) ?? { straight: 0, triplet: 0 };
    error.straight += Math.abs(start - straight);
    error.triplet += Math.abs(start - triplet);
    errors.set(beatOf(start), error);
  }
  return new Set(
    [...errors].filter(([, { straight, triplet }]) => triplet < straight / 2).map(([beat]) => beat),
  );
}

const isPercussionTrack = ({ instrument, channel }: MidiType['tracks'][number]) =>
  Boolean(instrument?.percussion) || channel === 9;

/** The key the file gives or, without one, the key its notes seem to be in. */
function findKey({ header, tracks }: MidiType): string {
  const [signature] = header.keySignatures;
  // Many programs write C major when nobody chose a key
  if (signature?.key && (signature.key !== 'C' || signature.scale === 'minor')) {
    // The library names a minor key after its relative major
    return signature.scale === 'minor' ? relativeMinor(signature.key) : signature.key;
  }
  return estimateKey(
    tracks
      .filter((track) => !isPercussionTrack(track))
      .flatMap(({ notes }) => notes.map((n) => ({ midi: n.midi, length: n.durationTicks }))),
  );
}

function placeOnGrid(
  notes: MidiType['tracks'][number]['notes'],
  ppq: number,
  key: string,
): GridNote[] {
  const toTicks = (ticks: number) => (ticks / ppq) * TICKS_PER_QUARTER;
  const triplets = findTripletBeats(notes.map((n) => toTicks(n.ticks)));
  const stepAt = (tick: number) => (triplets.has(beatOf(tick)) ? TRIPLET : SIXTEENTH);

  return notes.map(({ midi, ticks, durationTicks }) => {
    const from = toTicks(ticks);
    const to = toTicks(ticks + durationTicks);
    const start = snap(from, stepAt(from));
    const length = Math.max(stepAt(start), snap(to, stepAt(to)) - start);
    return { start, length, midi, pitch: midiToKeyPitch(midi, key) };
  });
}

/** In quarters, with triplets written short. */
const toBeats = (ticks: number) => Number((ticks / TICKS_PER_QUARTER).toFixed(4));

/** One note at a time: the lowest of those that begin together, until the next one begins. */
function toSingleLine(notes: readonly GridNote[]): LineNote[] {
  const line: LineNote[] = [];
  for (const { start, length, midi, pitch } of [...notes].sort(
    (a, b) => a.start - b.start || a.midi - b.midi,
  )) {
    const previous = line[line.length - 1];
    if (previous?.start === start) continue;
    if (previous) previous.length = Math.min(previous.length, start - previous.start);
    line.push({ start, length, kind: 'note', tones: [{ midi, pitch }], techniques: [] });
  }
  return line;
}

interface Portion {
  measure: number;
  start: number;
  length: number;
}

/** The parts of a note in each measure it goes through. */
function splitByMeasure({ start, length }: GridNote, size: number): Portion[] {
  const portions: Portion[] = [];
  for (let at = start; at < start + length; ) {
    const measure = Math.floor(at / size);
    const end = Math.min(start + length, (measure + 1) * size);
    portions.push({ measure, start: at, length: end - at });
    at = end;
  }
  return portions;
}

/** Leaves out what only anticipates the harmony of the next measure, or is let go of a bit late. */
function harmonicPortions(portions: readonly Portion[]): readonly Portion[] {
  const longest = Math.max(...portions.map(({ length }) => length));
  return portions.filter(({ length }) => length === longest || length >= TICKS_PER_QUARTER);
}

function estimateChordFromPitchClasses(
  pitchClassWeights: Map<string, number>,
  lowestBassPitchClass?: string,
): string | null {
  if (pitchClassWeights.size < 2) {
    return lowestBassPitchClass ?? null;
  }

  const ranked = Array.from(pitchClassWeights.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 5)
    .map(([pc]) => pc);

  // Put bass pitch class first so Chord.detect prefers root-position chords
  const ordered = lowestBassPitchClass
    ? [lowestBassPitchClass, ...ranked.filter((pc) => pc !== lowestBassPitchClass)]
    : ranked;

  const detected = Chord.detect(ordered);
  if (detected.length > 0) {
    // Prefer simpler chord symbol without slash if possible
    const clean = detected.find((c) => !c.includes('/')) ?? detected[0];
    return clean;
  }
  return lowestBassPitchClass ?? null;
}

/** The events that say something other than the one before them, until the music ends. */
function changesOf<T extends { ticks: number }>(
  events: readonly T[],
  valueOf: (event: T) => string,
  endTicks: number,
): Array<{ ticks: number; value: string }> {
  return events
    .map((event) => ({ ticks: event.ticks, value: valueOf(event) }))
    .filter(({ ticks, value }, i, all) => i > 0 && value !== all[i - 1].value && ticks < endTicks);
}

/** How many changes of tempo are named; some files have one in every beat. */
const NAMED_CHANGES = 4;

function describeChanges(
  { tempos, timeSignatures }: MidiType['header'],
  time: TimeSignature,
  ticksPerMeasure: number,
  endTicks: number,
): string[] {
  const place = ({ ticks, value }: { ticks: number; value: string }) =>
    `${value} in measure ${Math.floor(ticks / ticksPerMeasure) + 1}`;
  const warnings: string[] = [];

  const meters = changesOf(timeSignatures, (e) => e.timeSignature.join('/'), endTicks);
  if (meters.length > 0) {
    warnings.push(
      `The time signature changes to ${place(meters[0])}, but all measures were read as ${time.raw}: ` +
        'from there on, the barlines are not where they should be.',
    );
  }

  const speeds = changesOf(tempos, (e) => `${Math.round(e.bpm)} BPM`, endTicks);
  if (speeds.length > 0) {
    const named = speeds.slice(0, NAMED_CHANGES).map(place).join(', ');
    const rest = speeds.length > NAMED_CHANGES ? ', …' : '';
    const times = speeds.length === 1 ? 'once' : `${speeds.length} times`;
    warnings.push(`The tempo changes ${times} (${named}${rest}), but only the first one is given.`);
  }
  return warnings;
}

/**
 * Inspects a binary MIDI buffer and produces a structured, LLM-ready summary with
 * tempo, time signature, tracks, quantized bass line, and estimated chords per measure.
 */
export function inspectMidiBuffer(
  buffer: ArrayBuffer | Uint8Array,
  options: MidiInspectOptions = {},
): MidiInspectionReport {
  const MidiCtor = resolveMidiCtor();
  const midi = new MidiCtor(buffer);
  const ppq = midi.header.ppq || 480;
  const key = findKey(midi);
  const firstTempo = midi.header.tempos[0];
  const bpm = firstTempo ? Math.round(firstTempo.bpm) : 120;

  const firstTs = midi.header.timeSignatures[0];
  const numerator = firstTs?.timeSignature?.[0] ?? 4;
  const denominator = firstTs?.timeSignature?.[1] ?? 4;
  const beatUnitQuarter = 4 / denominator;
  const quarterBeats = numerator * beatUnitQuarter;
  const time: TimeSignature = {
    numerator,
    denominator,
    raw: `${numerator}/${denominator}`,
    quarterBeats,
    beatUnitQuarter,
  };
  const measureSize = measureTicks(time);

  const tracks: MidiTrackSummary[] = midi.tracks.map((track, index) => {
    const noteCount = track.notes.length;
    const isPercussion = isPercussionTrack(track);
    let minMidi: number | null = null;
    let maxMidi: number | null = null;
    let avgMidi: number | null = null;

    if (noteCount > 0) {
      let sum = 0;
      minMidi = Infinity;
      maxMidi = -Infinity;
      for (const n of track.notes) {
        if (n.midi < minMidi) minMidi = n.midi;
        if (n.midi > maxMidi) maxMidi = n.midi;
        sum += n.midi;
      }
      avgMidi = Math.round((sum / noteCount) * 10) / 10;
    }

    const instrumentName = track.instrument?.name ?? 'unknown';
    const instrumentFamily = track.instrument?.family ?? 'unknown';
    const program = track.instrument?.number ?? 0;

    const summary: TrackSigns = {
      index,
      name: track.name || `Track ${index}`,
      channel: track.channel,
      instrumentName,
      instrumentFamily,
      program,
      noteCount,
      minMidi,
      maxMidi,
      minPitch: minMidi !== null ? midiToKeyPitch(minMidi, key) : null,
      maxPitch: maxMidi !== null ? midiToKeyPitch(maxMidi, key) : null,
      avgMidi,
      isPercussion,
    };
    return { ...summary, isLikelyBass: isTrackLikelyBass(summary) };
  });

  // Select bass track
  let selectedBassTrackIndex: number | null = null;
  if (
    options.trackIndex !== undefined &&
    options.trackIndex >= 0 &&
    options.trackIndex < midi.tracks.length
  ) {
    selectedBassTrackIndex = options.trackIndex;
  } else {
    // What only sounds low may be a kick or the left hand of a piano
    const bassCandidates = tracks
      .filter((t) => t.isLikelyBass && t.noteCount > 0)
      .sort(
        (a, b) =>
          Number(isNamedBass(b)) - Number(isNamedBass(a)) || (a.avgMidi ?? 999) - (b.avgMidi ?? 999),
      );
    if (bassCandidates.length > 0) {
      selectedBassTrackIndex = bassCandidates[0].index;
    } else {
      const nonPerc = tracks
        .filter((t) => !t.isPercussion && t.noteCount > 0)
        .sort((a, b) => (a.avgMidi ?? 999) - (b.avgMidi ?? 999));
      selectedBassTrackIndex = nonPerc[0]?.index ?? null;
    }
  }

  const onGrid = midi.tracks.map((track) => placeOnGrid(track.notes, ppq, key));
  const lastEnd = onGrid.flat().reduce((last, n) => Math.max(last, n.start + n.length), 0);
  const totalMeasuresRaw = Math.max(1, Math.ceil(lastEnd / measureSize));
  const totalMeasures =
    options.maxMeasures !== undefined
      ? Math.min(totalMeasuresRaw, options.maxMeasures)
      : totalMeasuresRaw;

  // Bucket harmonic pitch classes per measure across all non-percussion tracks
  const measurePitchWeights: Array<Map<string, number>> = Array.from(
    { length: totalMeasures },
    () => new Map(),
  );
  const measureLowestBassPc: Array<string | undefined> = Array.from(
    { length: totalMeasures },
    () => undefined,
  );
  const measureLowestBassMidi: number[] = Array.from({ length: totalMeasures }, () => Infinity);

  onGrid.forEach((notes, tIdx) => {
    if (tracks[tIdx].isPercussion) return;
    const isBass = tIdx === selectedBassTrackIndex;

    for (const n of notes) {
      const pc = Note.pitchClass(n.pitch);
      for (const { measure, length } of harmonicPortions(splitByMeasure(n, measureSize))) {
        if (measure >= totalMeasures) continue;
        const weight = (length / TICKS_PER_QUARTER) * (isBass ? 2 : 1);
        const weights = measurePitchWeights[measure];
        weights.set(pc, (weights.get(pc) ?? 0) + weight);

        if (isBass && n.midi < measureLowestBassMidi[measure]) {
          measureLowestBassMidi[measure] = n.midi;
          measureLowestBassPc[measure] = pc;
        }
      }
    }
  });

  // Bucket quantized bass notes per measure
  const measureBassNotes: QuantizedBassNote[][] = Array.from({ length: totalMeasures }, () => []);
  const bass = selectedBassTrackIndex === null ? [] : onGrid[selectedBassTrackIndex];
  for (const n of bass) {
    splitByMeasure(n, measureSize).forEach(({ measure, start, length }, part) => {
      measureBassNotes[measure]?.push({
        beat: toBeats(start - measure * measureSize),
        durationBeats: toBeats(length),
        midi: n.midi,
        pitch: n.pitch,
        ...(part > 0 ? { held: true } : {}),
      });
    });
  }
  const bassLine = toSingleLine(bass);

  const measures: MidiMeasureSummary[] = [];
  for (let mIdx = 0; mIdx < totalMeasures; mIdx++) {
    const estimatedChord = estimateChordFromPitchClasses(
      measurePitchWeights[mIdx],
      measureLowestBassPc[mIdx],
    );
    measures.push({
      number: mIdx + 1,
      estimatedChord,
      bassNotes: measureBassNotes[mIdx],
      // Every place of the grid has a figure
      bassTokens: writeMeasureNotes(bassLine, mIdx, time) ?? '',
    });
  }

  return {
    name: midi.name || 'Untitled MIDI',
    bpm,
    timeSignature: {
      numerator,
      denominator,
      raw: `${numerator}/${denominator}`,
      quarterBeats,
    },
    ppq,
    // Without notes, the library says it is minus infinity
    durationSeconds: Math.round(Math.max(0, midi.duration) * 100) / 100,
    totalMeasures,
    tracks,
    selectedBassTrackIndex,
    measures,
    warnings: describeChanges(
      midi.header,
      time,
      ppq * quarterBeats,
      (lastEnd / TICKS_PER_QUARTER) * ppq,
    ),
  };
}

/**
 * Formats a `MidiInspectionReport` as a concise, LLM-friendly Markdown summary.
 */
export function formatMidiInspectionSummary(report: MidiInspectionReport): string {
  const lines: string[] = [
    `# MIDI Inspection: ${report.name}`,
    ``,
    `- **BPM:** ${report.bpm}`,
    `- **Time Signature:** ${report.timeSignature.raw}`,
    `- **Duration:** ${report.durationSeconds}s (${report.totalMeasures} measures)`,
    `- **Selected Bass Track:** ${
      report.selectedBassTrackIndex !== null
        ? `#${report.selectedBassTrackIndex} (${report.tracks[report.selectedBassTrackIndex]?.name})`
        : 'none'
    }`,
    ...report.warnings.map((warning) => `- **Warning:** ${warning}`),
    ``,
    `## Tracks`,
    `| # | Name | Instrument | Notes | Range | Bass? |`,
    `| --- | --- | --- | --- | --- | --- |`,
  ];

  for (const t of report.tracks) {
    const range = t.minPitch && t.maxPitch ? `${t.minPitch}-${t.maxPitch}` : '-';
    lines.push(
      `| ${t.index} | ${t.name} | ${t.instrumentName} | ${t.noteCount} | ${range} | ${t.isLikelyBass ? 'yes' : 'no'} |`,
    );
  }

  lines.push(``, `## Measures (Estimated Chords + Quantized Bass)`, ``);
  for (const m of report.measures) {
    const chord = m.estimatedChord ?? '?';
    lines.push(`- M${m.number} [${chord}]: \`${m.bassTokens}\``);
  }

  return `${lines.join('\n')}\n`;
}
