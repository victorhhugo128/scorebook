import * as midiPkg from '@tonejs/midi';
import type { Midi as MidiType } from '@tonejs/midi';
import { Chord, Note } from 'tonal';
import { midiToPitch } from '../instruments.js';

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
}

export interface MidiInspectOptions {
  /** Explicit 0-based track index to inspect as bass. Auto-detected if omitted. */
  trackIndex?: number;
  /** Maximum number of measures to include in the report (defaults to all). */
  maxMeasures?: number;
}

function isTrackLikelyBass(
  name: string,
  instrumentName: string,
  instrumentFamily: string,
  program: number,
  avgMidi: number | null,
  isPercussion: boolean,
): boolean {
  if (isPercussion) return false;
  const combined = `${name} ${instrumentName} ${instrumentFamily}`.toLowerCase();
  if (combined.includes('bass')) return true;
  // GM Bass programs are 32..39
  if (program >= 32 && program <= 39) return true;
  if (avgMidi !== null && avgMidi >= 23 && avgMidi <= 52) return true;
  return false;
}

function quantizeToSixteenth(beats: number): number {
  return Math.round(beats * 4) / 4;
}

/**
 * Converts a duration in quarter-note beats (multiple of 0.25) into a sequence of
 * standard DSL duration suffixes (e.g. 1 -> ['4'], 1.5 -> ['4.'], 1.25 -> ['4', '16']).
 */
function splitBeatsToDurations(beats: number): string[] {
  const units = Math.max(1, Math.round(beats * 4)); // in 16th-note units
  const table: Array<{ u: number; suffix: string }> = [
    { u: 16, suffix: '1' },
    { u: 12, suffix: '2.' },
    { u: 8, suffix: '2' },
    { u: 6, suffix: '4.' },
    { u: 4, suffix: '4' },
    { u: 3, suffix: '8.' },
    { u: 2, suffix: '8' },
    { u: 1, suffix: '16' },
  ];

  const out: string[] = [];
  let rem = units;
  while (rem > 0) {
    const entry = table.find((t) => t.u <= rem) ?? table[table.length - 1];
    out.push(entry.suffix);
    rem -= entry.u;
  }
  return out;
}

/**
 * Converts quantized monophonic bass notes within a single measure into compact `.epart.yaml` tokens.
 */
function encodeMeasureNotesToTokens(
  notes: QuantizedBassNote[],
  measureQuarterBeats: number,
): string {
  const sorted = [...notes].sort((a, b) => a.beat - b.beat);
  // Collapse overlapping notes into monophonic line (keep earliest/lowest at each slot)
  const mono: QuantizedBassNote[] = [];
  for (const n of sorted) {
    const prev = mono[mono.length - 1];
    if (prev && Math.abs(prev.beat - n.beat) < 1e-4) {
      if (n.midi < prev.midi) {
        mono[mono.length - 1] = n;
      }
      continue;
    }
    mono.push({ ...n });
  }

  // Clamp durations so notes do not overlap the next note or measure boundary
  for (let i = 0; i < mono.length; i++) {
    const nextStart = i + 1 < mono.length ? mono[i + 1].beat : measureQuarterBeats;
    const maxDur = Math.max(0.25, quantizeToSixteenth(nextStart - mono[i].beat));
    mono[i].durationBeats = Math.min(Math.max(0.25, mono[i].durationBeats), maxDur);
  }

  const tokens: string[] = [];
  let cursor = 0;
  let lastDur = '';

  const emit = (head: string, beats: number, tieBetweenParts: boolean) => {
    const parts = splitBeatsToDurations(beats);
    parts.forEach((dur, idx) => {
      const durPart = dur === lastDur ? '' : `/${dur}`;
      lastDur = dur;
      const tie = tieBetweenParts && idx < parts.length - 1 ? '_' : '';
      tokens.push(`${head}${durPart}${tie}`);
    });
  };

  for (const n of mono) {
    if (n.beat > cursor + 1e-4) {
      emit('r', n.beat - cursor, false);
      cursor = n.beat;
    }
    const end = Math.min(measureQuarterBeats, cursor + n.durationBeats);
    if (end > cursor + 1e-4) {
      emit(n.pitch, end - cursor, true);
      cursor = end;
    }
  }

  if (cursor < measureQuarterBeats - 1e-4) {
    emit('r', measureQuarterBeats - cursor, false);
  }

  return tokens.join(' ');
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
  const firstTempo = midi.header.tempos[0];
  const bpm = firstTempo ? Math.round(firstTempo.bpm) : 120;

  const firstTs = midi.header.timeSignatures[0];
  const numerator = firstTs?.timeSignature?.[0] ?? 4;
  const denominator = firstTs?.timeSignature?.[1] ?? 4;
  const quarterBeats = numerator * (4 / denominator);
  const ticksPerMeasure = ppq * quarterBeats;

  const tracks: MidiTrackSummary[] = midi.tracks.map((track, index) => {
    const noteCount = track.notes.length;
    const isPercussion = Boolean(track.instrument?.percussion) || track.channel === 9;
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

    return {
      index,
      name: track.name || `Track ${index}`,
      channel: track.channel,
      instrumentName,
      instrumentFamily,
      program,
      noteCount,
      minMidi,
      maxMidi,
      minPitch: minMidi !== null ? midiToPitch(minMidi) : null,
      maxPitch: maxMidi !== null ? midiToPitch(maxMidi) : null,
      avgMidi,
      isPercussion,
      isLikelyBass: isTrackLikelyBass(
        track.name || '',
        instrumentName,
        instrumentFamily,
        program,
        avgMidi,
        isPercussion,
      ),
    };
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
    const bassCandidates = tracks
      .filter((t) => t.isLikelyBass && t.noteCount > 0)
      .sort((a, b) => (a.avgMidi ?? 999) - (b.avgMidi ?? 999));
    if (bassCandidates.length > 0) {
      selectedBassTrackIndex = bassCandidates[0].index;
    } else {
      const nonPerc = tracks
        .filter((t) => !t.isPercussion && t.noteCount > 0)
        .sort((a, b) => (a.avgMidi ?? 999) - (b.avgMidi ?? 999));
      selectedBassTrackIndex = nonPerc[0]?.index ?? null;
    }
  }

  const totalMeasuresRaw = Math.max(1, Math.ceil(midi.durationTicks / ticksPerMeasure));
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

  midi.tracks.forEach((track, tIdx) => {
    const summary = tracks[tIdx];
    if (summary.isPercussion) return;

    for (const n of track.notes) {
      const mIdx = Math.floor(n.ticks / ticksPerMeasure);
      if (mIdx < 0 || mIdx >= totalMeasures) continue;
      const pc = Note.pitchClass(midiToPitch(n.midi));
      const weight = Math.max(0.25, n.durationTicks / ppq) * (tIdx === selectedBassTrackIndex ? 2 : 1);
      measurePitchWeights[mIdx].set(pc, (measurePitchWeights[mIdx].get(pc) ?? 0) + weight);

      if (tIdx === selectedBassTrackIndex && n.midi < measureLowestBassMidi[mIdx]) {
        measureLowestBassMidi[mIdx] = n.midi;
        measureLowestBassPc[mIdx] = pc;
      }
    }
  });

  // Bucket quantized bass notes per measure
  const measureBassNotes: QuantizedBassNote[][] = Array.from({ length: totalMeasures }, () => []);
  if (selectedBassTrackIndex !== null) {
    const bassTrack = midi.tracks[selectedBassTrackIndex];
    for (const n of bassTrack.notes) {
      const startQuarterAbs = quantizeToSixteenth(n.ticks / ppq);
      const mIdx = Math.floor(startQuarterAbs / quarterBeats);
      if (mIdx < 0 || mIdx >= totalMeasures) continue;

      const beatInMeasure = quantizeToSixteenth(startQuarterAbs - mIdx * quarterBeats);
      if (beatInMeasure >= quarterBeats) continue;

      const durQuarter = Math.max(0.25, quantizeToSixteenth(n.durationTicks / ppq));
      measureBassNotes[mIdx].push({
        beat: beatInMeasure,
        durationBeats: Math.min(durQuarter, quarterBeats - beatInMeasure),
        midi: n.midi,
        pitch: midiToPitch(n.midi),
      });
    }
  }

  const measures: MidiMeasureSummary[] = [];
  for (let mIdx = 0; mIdx < totalMeasures; mIdx++) {
    const bassNotes = measureBassNotes[mIdx];
    const estimatedChord = estimateChordFromPitchClasses(
      measurePitchWeights[mIdx],
      measureLowestBassPc[mIdx],
    );
    const bassTokens =
      bassNotes.length > 0
        ? encodeMeasureNotesToTokens(bassNotes, quarterBeats)
        : encodeMeasureNotesToTokens([], quarterBeats);

    measures.push({
      number: mIdx + 1,
      estimatedChord,
      bassNotes,
      bassTokens,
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
    durationSeconds: Math.round(midi.duration * 100) / 100,
    totalMeasures,
    tracks,
    selectedBassTrackIndex,
    measures,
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
