import { isMap, isSeq, LineCounter, parseDocument as parseYamlDocument, visit, type Document } from 'yaml';
import { z } from 'zod';
import { voiceInPosition } from './chord-position.js';
import { inferProgressionScales } from './chord-scales.js';
import {
  analyzeProgression,
  buildFretboardMap,
  classifyNoteRole,
  generateCompVoicing,
  midiToKeyPitch,
  parseChordSpecs,
  resolveChord,
  resolveScale,
} from './harmony.js';
import {
  findPositionsForPitch,
  fretToMidi,
  getInstrument,
  hasString,
  midiToPitch,
  pitchToMidi,
  suggestChordPositions,
  suggestPosition,
  toDisplayPitch,
} from './instruments.js';
import type { ParsedChordSpec } from './harmony.js';
import { parseNoteTokens } from './token-parser.js';
import { COMP_VOICINGS, INSTRUMENT_IDS, SONG_STATUSES, STUDY_LEVELS } from './types.js';
import type {
  BackingStyle,
  ChordSegment,
  CompInstrument,
  EpartDocument,
  RawNoteToken,
  ResolvedMeasure,
  ResolvedNoteEvent,
  ResolvedTone,
  StudyMode,
  TimeSignature,
  ValidationIssue,
  VoicingNote,
} from './types.js';

/** The slowest and the fastest tempo a study may have, which are also the limits of the player. */
export const MIN_BPM = 20;
export const MAX_BPM = 300;

const BpmSchema = z.number().min(MIN_BPM).max(MAX_BPM);

const TempoSchema = z
  .object({
    default: BpmSchema,
    min: BpmSchema.optional(),
    max: BpmSchema.optional(),
    ramp_bpm: z.number().min(1).max(50).optional(),
  })
  .refine(
    (t) =>
      (t.min === undefined || t.min <= t.default) &&
      (t.max === undefined || t.max >= t.default),
    {
      message: 'Tempo must satisfy min <= default <= max',
    },
  );

const MixSchema = z
  .object({
    bass: z.number().min(0).max(1).optional(),
    comp: z.number().min(0).max(1).optional(),
    drums: z.number().min(0).max(1).optional(),
  })
  .optional();

const BackingSchema = z
  .object({
    style: z
      .enum([
        'metronome_only',
        'pop_rock',
        'rock',
        'bossa',
        'samba',
        'funk',
        'soul_motown',
        'jazz_swing',
        'blues_shuffle',
        'slow_blues_6_8',
        'reggae',
        'ballad',
      ])
      .optional(),
    comp: z.enum(['rhodes', 'acoustic_guitar', 'none']).optional(),
    voicing: z.enum(COMP_VOICINGS).optional(),
    mix: MixSchema,
    count_in: z.boolean().optional(),
    fills: z.boolean().optional(),
  })
  .optional();

const MeasureSchema = z.object({
  section: z.string().optional(),
  chord: z.string().optional(),
  scale: z.string().optional(),
  tip: z.string().optional(),
  review: z.array(z.number().min(0)).optional(),
  notes: z.string().optional(),
  left: z.string().optional(),
});

export const EpartRawSchema = z.object({
  title: z.string().min(1, 'title is required'),
  mode: z.enum(['study', 'backing']).default('study'),
  level: z.enum(STUDY_LEVELS).optional(),
  artist: z.string().min(1).optional(),
  status: z.enum(SONG_STATUSES).optional(),
  learned: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, 'learned must be a date like 2026-01-31')
    .optional(),
  recording: z
    .object({
      file: z.string().regex(/^[\w-]+\.wav$/i, 'recording.file must be the name of a .wav file'),
      bpm: BpmSchema,
      offset: z.number().min(0),
      skip: z.array(z.number().int().min(1)).optional(),
    })
    .optional(),
  instrument: z.enum(INSTRUMENT_IDS).default('bass_5_beadg'),
  key: z.string().min(1).optional(),
  time: z
    .string()
    .regex(/^\d+\/\d+$/, 'time must be in "numerator/denominator" format (e.g. 4/4, 3/4, 6/8)')
    .default('4/4'),
  tempo: TempoSchema.default({ default: 80, min: 50, max: 140 }),
  backing: BackingSchema,
  measures: z.array(MeasureSchema).min(1, 'measures must contain at least one measure'),
});

export type EpartRawInput = z.infer<typeof EpartRawSchema>;

export function parseTimeSignature(raw: string): TimeSignature | null {
  const match = /^(\d+)\/(\d+)$/.exec(raw.trim());
  if (!match) return null;
  const numerator = Number.parseInt(match[1], 10);
  const denominator = Number.parseInt(match[2], 10);
  if (numerator < 1 || numerator > 32) return null;
  if (![1, 2, 4, 8, 16].includes(denominator)) return null;

  const beatUnitQuarter = 4 / denominator;
  const quarterBeats = numerator * beatUnitQuarter;
  return {
    numerator,
    denominator,
    raw: `${numerator}/${denominator}`,
    quarterBeats,
    beatUnitQuarter,
  };
}

export interface InternalParseOutcome {
  document?: EpartDocument;
  errors: ValidationIssue[];
}

const EPSILON = 1e-4;

function extractMeasureLineNumbers(yamlText: string): Map<number, number> {
  const map = new Map<number, number>();
  const lineCounter = new LineCounter();
  const doc = parseYamlDocument(yamlText, { lineCounter });
  if (!doc.contents || !isMap(doc.contents)) return map;

  const measuresNode = doc.contents.get('measures', true);
  if (!isSeq(measuresNode)) return map;

  measuresNode.items.forEach((item, idx) => {
    const range = (item as { range?: [number, number, number] } | null)?.range;
    if (range && typeof range[0] === 'number') {
      const pos = lineCounter.linePos(range[0]);
      map.set(idx, pos.line);
    }
  });
  return map;
}

/** Where the first `*name` without an anchor of that name is, if there is one. */
function looseAliasOffset(doc: Document.Parsed): number | undefined {
  let offset: number | undefined;
  visit(doc, {
    Alias: (_key, alias) => {
      if (alias.resolve(doc)) return;
      offset = alias.range?.[0];
      return visit.BREAK;
    },
  });
  return offset;
}

/**
 * Parses a `.epart.yaml` string into a resolved `EpartDocument` along with any structural,
 * rhythmic, harmonic, or instrument-physics errors.
 */
export function parseEpartYaml(yamlText: string): InternalParseOutcome {
  const errors: ValidationIssue[] = [];
  const lineCounter = new LineCounter();
  const yamlDoc = parseYamlDocument(yamlText, { lineCounter });

  if (yamlDoc.errors.length > 0) {
    for (const err of yamlDoc.errors) {
      const line = err.linePos?.[0]?.line;
      errors.push({
        severity: 'error',
        code: 'YAML_SYNTAX',
        message: err.message,
        line,
      });
    }
    return { errors };
  }

  let rawJs: unknown;
  try {
    rawJs = yamlDoc.toJS();
  } catch (error) {
    // Aliases are only followed here, and text that begins with an asterisk is read as one
    const offset = looseAliasOffset(yamlDoc);
    errors.push({
      severity: 'error',
      code: 'YAML_SYNTAX',
      message: error instanceof Error ? error.message : String(error),
      ...(offset === undefined
        ? {}
        : {
            line: lineCounter.linePos(offset).line,
            suggestion: 'Put text that begins with an asterisk in quotes.',
          }),
    });
    return { errors };
  }
  const schemaResult = EpartRawSchema.safeParse(rawJs);
  if (!schemaResult.success) {
    for (const issue of schemaResult.error.issues) {
      const pathStr = issue.path.length > 0 ? `${issue.path.join('.')}: ` : '';
      errors.push({
        severity: 'error',
        code: 'SCHEMA_INVALID',
        message: `${pathStr}${issue.message}`,
      });
    }
    return { errors };
  }

  const raw = schemaResult.data;
  const timeSig = parseTimeSignature(raw.time);
  if (!timeSig) {
    errors.push({
      severity: 'error',
      code: 'INVALID_TIME_SIGNATURE',
      message: `Unsupported time signature "${raw.time}". Denominator must be 1, 2, 4, 8, or 16.`,
    });
    return { errors };
  }

  const measureLines = extractMeasureLineNumbers(yamlText);
  const instrumentProfile = getInstrument(raw.instrument);
  const mode: StudyMode = raw.mode;
  const defaultStyle: BackingStyle =
    raw.backing?.style ?? (mode === 'backing' ? 'pop_rock' : 'metronome_only');
  const defaultComp: CompInstrument =
    raw.backing?.comp ?? (mode === 'backing' ? 'rhodes' : 'none');

  const mix = {
    bass: raw.backing?.mix?.bass ?? (mode === 'backing' ? 0.0 : 0.85),
    comp: raw.backing?.mix?.comp ?? (defaultComp === 'none' ? 0.0 : 0.75),
    drums: raw.backing?.mix?.drums ?? 0.65,
  };

  const bpm = raw.tempo.default;
  const tempo = {
    default: bpm,
    min: raw.tempo.min ?? Math.min(bpm, Math.max(30, Math.round(bpm * 0.6))),
    max: raw.tempo.max ?? Math.max(bpm, Math.min(240, Math.round(bpm * 1.6))),
    ...(raw.tempo.ramp_bpm !== undefined ? { ramp_bpm: raw.tempo.ramp_bpm } : {}),
  };

  let anchorFret = 5;
  let lastVoicing: VoicingNote[] | undefined;

  const resolvedMeasures: ResolvedMeasure[] = [];

  /** Resolves one line of notes (a hand, on keyboards) and checks that it fills the measure. */
  const resolveVoice = (
    notesRaw: string,
    voice: {
      measureIndex: number;
      line: number | undefined;
      chords: ChordSegment[];
      isLeft: boolean;
    },
  ): { events: ResolvedNoteEvent[]; beats: number } => {
    const { measureIndex, line, chords, isLeft } = voice;
    const measureNumber = measureIndex + 1;
    const where = `Measure ${measureNumber}${isLeft ? ' (left hand)' : ''}`;
    const isFretted = instrumentProfile.strings.length > 0;
    const events: ResolvedNoteEvent[] = [];
    let beats = 0;

    const parsed = parseNoteTokens(notesRaw, undefined, instrumentProfile.maxFinger);
    for (const tokErr of parsed.errors) {
      errors.push({
        severity: 'error',
        code: 'TOKEN_SYNTAX',
        measure: measureNumber,
        line,
        token: tokErr.token,
        tokenIndex: tokErr.tokenIndex,
        message: `${where}: ${tokErr.message}`,
      });
    }

    parsed.tokens.forEach((tok, tokenIdx) => {
      const eventStart = beats;
      beats += tok.duration.beats;

      const report = (code: string, message: string, suggestion?: string) =>
        errors.push({
          severity: 'error',
          code,
          measure: measureNumber,
          line,
          token: tok.raw,
          tokenIndex: tok.index,
          message: `${where}: ${message}`,
          ...(suggestion ? { suggestion } : {}),
        });

      // Find active chord segment at this beat
      const activeChord = findActiveChordSegment(chords, eventStart);
      const chordInfo = activeChord && resolveChord(activeChord.symbol);

      /** Drops positions that do not exist on the instrument, reporting them. */
      const checkPosition = (position: RawNoteToken['position']): RawNoteToken['position'] => {
        if (!position) return undefined;
        if (!isFretted) {
          report(
            'UNSUPPORTED_ON_INSTRUMENT',
            `${instrumentProfile.id} has no strings; write only the pitch, without "@".`,
          );
          return undefined;
        }
        // `@e5` means the E string on instruments without a high `e`
        const string =
          position.string === 'e' && !hasString(instrumentProfile, 'e') ? 'E' : position.string;
        if (!hasString(instrumentProfile, string)) {
          const available = instrumentProfile.strings.map((s) => s.name).join(', ');
          report(
            'INVALID_STRING',
            `string "${string}" does not exist on ${instrumentProfile.id} (available strings: ${available}).`,
          );
          return undefined;
        }
        if (position.fret < 0 || position.fret > instrumentProfile.frets) {
          report(
            'INVALID_FRET',
            `fret ${position.fret} out of range (0-${instrumentProfile.frets}) in token "${tok.raw}".`,
          );
          return undefined;
        }
        return { string, fret: position.fret };
      };

      const base = {
        id: `m${measureNumber}-${isLeft ? 'l' : 'e'}${tokenIdx}`,
        measureIndex,
        eventIndex: tokenIdx,
        kind: tok.kind,
        raw: tok.raw,
        startBeat: eventStart,
        durationBeats: tok.duration.beats,
        duration: tok.duration,
        techniques: tok.techniques,
        tie: tok.tie,
        chordSymbol: activeChord?.symbol,
      };

      if (!isFretted && (tok.kind === 'ghost' || tok.techniques.some((t) => t !== '.'))) {
        report(
          'UNSUPPORTED_ON_INSTRUMENT',
          `ghost notes and string techniques do not exist on ${instrumentProfile.id}; only [.] is available.`,
        );
      }

      if (tok.kind !== 'note') {
        events.push({
          ...base,
          position: checkPosition(tok.position),
          positionSuggested: false,
          finger: tok.finger,
        });
        return;
      }

      const tones = [tok, ...tok.chordNotes].map((note): ResolvedTone => {
        const position = checkPosition(note.position);
        const nameOf = (midi: number) => midiToKeyPitch(midi, raw.key, activeChord?.root);
        const tone: ResolvedTone = { pitch: note.pitch, position, finger: note.finger };

        if (!note.pitch) {
          // Position-first mode: derive concert pitch automatically
          if (position) {
            tone.midi = fretToMidi(instrumentProfile, position.string, position.fret);
            tone.pitch = nameOf(tone.midi);
          }
          return tone;
        }

        const pitchMidi = pitchToMidi(note.pitch);
        if (pitchMidi === null) {
          report('INVALID_PITCH', `invalid pitch "${note.pitch}" in token "${tok.raw}".`);
          return tone;
        }
        // An invalid position was already reported; leave the note unresolved
        if (note.position && !position) return tone;
        tone.midi = pitchMidi;

        if (position) {
          const fretMidi = fretToMidi(instrumentProfile, position.string, position.fret);
          if (pitchMidi !== fretMidi) {
            const at = `@${position.string}${position.fret}`;
            const actualPitchAtFret = note.pitch.includes('b')
              ? midiToPitch(fretMidi, true)
              : nameOf(fretMidi);
            const posSuggestions = findPositionsForPitch(instrumentProfile, pitchMidi)
              .map((p) => `${note.pitch}@${p.string}${p.fret}`)
              .join(' / ');
            report(
              'PITCH_FRET_MISMATCH',
              `pitch ${note.pitch} (MIDI ${pitchMidi}) does not match ${at} (${actualPitchAtFret}, MIDI ${fretMidi}).`,
              posSuggestions
                ? `Use ${actualPitchAtFret}${at} (for that fret) or ${posSuggestions} (for ${note.pitch}).`
                : `Use ${actualPitchAtFret}${at} (${note.pitch} is out of range on ${instrumentProfile.id}).`,
            );
          }
        } else if (
          pitchMidi < instrumentProfile.range.low ||
          pitchMidi > instrumentProfile.range.high
        ) {
          report(
            'PITCH_OUT_OF_RANGE',
            `pitch ${note.pitch} is out of playable range for ${instrumentProfile.id}.`,
          );
          tone.midi = undefined;
        }
        return tone;
      });

      // Suggest ergonomic positions for pitches written without one
      let positionSuggested = false;
      if (isFretted && tones.every((t) => t.midi !== undefined)) {
        const written = tones.flatMap((t) => (t.position ? [t.position.string] : []));
        if (new Set(written).size < written.length) {
          report('CHORD_UNPLAYABLE', `chord "${tok.raw}" uses the same string twice.`);
        } else if (written.length < tones.length) {
          const single = tones.length === 1;
          const suggested = single
            ? suggestPosition(instrumentProfile, tones[0].midi!, anchorFret)
            : null;
          const positions = single
            ? suggested && [{ string: suggested.string, fret: suggested.fret }]
            : suggestChordPositions(
                instrumentProfile,
                tones.map((t) => ({ midi: t.midi!, position: t.position })),
                anchorFret,
              );
          if (positions) {
            tones.forEach((tone, idx) => {
              tone.position = positions[idx];
            });
            positionSuggested = true;
          } else {
            report(
              'CHORD_UNPLAYABLE',
              `chord "${tok.raw}" does not fit on the neck with one note per string.`,
            );
          }
        }
      }

      const fretted = tones.flatMap((t) => (t.position && t.position.fret > 0 ? [t.position.fret] : []));
      if (fretted.length > 0) anchorFret = Math.min(...fretted);

      // Compute harmonic degree & role relative to active chord
      for (const tone of tones) {
        if (!tone.pitch) continue;
        tone.displayPitch = toDisplayPitch(instrumentProfile, tone.pitch);
        if (activeChord && chordInfo) {
          const { degree, role } = classifyNoteRole(
            tone.pitch,
            activeChord.root,
            activeChord.chordNotes,
            chordInfo.intervals,
            activeChord.scaleNotes,
          );
          tone.degree = degree;
          tone.role = role;
        }
      }

      const [first, ...others] = tones;
      events.push({
        ...base,
        ...first,
        ...(others.length > 0 ? { chordNotes: others } : {}),
        positionSuggested,
      });
    });

    // Check rhythmic closure only if all tokens parsed without syntax errors
    if (parsed.errors.length === 0 && Math.abs(beats - timeSig.quarterBeats) > EPSILON) {
      const direction = beats > timeSig.quarterBeats ? 'exceeds' : 'is shorter than';
      errors.push({
        severity: 'error',
        code: 'MEASURE_DURATION_MISMATCH',
        measure: measureNumber,
        line,
        message: `${where}: note durations sum to ${roundBeats(beats)} quarter beats, which ${direction} ${timeSig.raw} (${roundBeats(timeSig.quarterBeats)} quarter beats).`,
      });
    }

    return { events, beats };
  };

  // Scales are inferred up front because each chord depends on the ones around it
  const inferredScales = inferProgressionScales(
    raw.measures.flatMap((m) => parseChordSpecs(m.chord ?? '').map((spec) => spec.symbol)),
    raw.key,
  );
  let chordCount = 0;

  for (let mIdx = 0; mIdx < raw.measures.length; mIdx++) {
    const mRaw = raw.measures[mIdx];
    const measureNumber = mIdx + 1;
    const line = measureLines.get(mIdx);

    // 1. Resolve chords & scales for this measure
    const chords: ChordSegment[] = [];
    if (mRaw.chord && mRaw.chord.trim()) {
      const specs = parseChordSpecs(mRaw.chord);
      const firstChord = chordCount;
      chordCount += specs.length;
      const explicitScales = mRaw.scale
        ? mRaw.scale.split('|').map((s) => s.trim()).filter(Boolean)
        : [];

      const durations = chordDurations(specs, timeSig);
      const specifiedTotal = specs.reduce((acc, s) => acc + (s.explicitBeats ?? 0), 0);
      if (
        specs.every((s) => s.explicitBeats !== null) &&
        Math.abs(specifiedTotal - timeSig.numerator) > EPSILON
      ) {
        errors.push({
          severity: 'error',
          code: 'CHORD_DURATION_MISMATCH',
          measure: measureNumber,
          line,
          message: `Measure ${measureNumber}: chord beats sum to ${specifiedTotal}, expected ${timeSig.numerator} for ${timeSig.raw}.`,
        });
      }
      const withoutBeats = specs.filter((s) => s.explicitBeats === null).map((s) => s.symbol);
      if (withoutBeats.length > 0 && specifiedTotal > timeSig.numerator - EPSILON) {
        errors.push({
          severity: 'error',
          code: 'CHORD_DURATION_MISMATCH',
          measure: measureNumber,
          line,
          message: `Measure ${measureNumber}: the written chord beats sum to ${specifiedTotal}, which leaves none of ${timeSig.raw} for ${withoutBeats.join(', ')}.`,
          suggestion: `Write fewer beats, or the beats of every chord, so that they sum to ${timeSig.numerator}.`,
        });
      }

      let cursorBeat = 0;
      for (let cIdx = 0; cIdx < specs.length; cIdx++) {
        const spec = specs[cIdx];
        const durationQuarter = durations[cIdx];
        const chordRes = resolveChord(spec.symbol);
        if (!chordRes.valid) {
          errors.push({
            severity: 'error',
            code: 'UNKNOWN_CHORD',
            measure: measureNumber,
            line,
            token: spec.symbol,
            message: `Measure ${measureNumber}: unrecognized chord symbol "${spec.symbol}".`,
          });
          cursorBeat += durationQuarter;
          continue;
        }

        const explicitScaleName = explicitScales[cIdx] ?? (specs.length === 1 ? explicitScales[0] : undefined);
        const scaleName = explicitScaleName ?? inferredScales[firstChord + cIdx];
        const scaleRes = scaleName ? resolveScale(scaleName) : undefined;
        if (explicitScaleName && scaleRes && !scaleRes.valid) {
          errors.push({
            severity: 'error',
            code: 'UNKNOWN_SCALE',
            measure: measureNumber,
            line,
            token: explicitScaleName,
            message: `Measure ${measureNumber}: unrecognized scale "${explicitScaleName}".`,
          });
        }

        const position = raw.backing?.voicing ?? 'auto';
        const voicing =
          position === 'auto'
            ? generateCompVoicing(chordRes, lastVoicing)
            : voiceInPosition(spec.symbol, position);
        if (voicing.length > 0) lastVoicing = voicing;

        const fretboardMap = buildFretboardMap(
          instrumentProfile,
          chordRes,
          scaleRes?.valid ? scaleRes : undefined,
        );

        chords.push({
          symbol: spec.symbol,
          scale: scaleRes?.valid ? scaleName : undefined,
          startBeat: cursorBeat,
          durationBeats: durationQuarter,
          root: chordRes.root,
          chordNotes: chordRes.notes,
          scaleNotes: scaleRes?.valid ? scaleRes.notes : [],
          voicing,
          fretboardMap,
        });
        cursorBeat += durationQuarter;
      }
    } else if (mRaw.scale && mRaw.scale.trim()) {
      const scaleRes = resolveScale(mRaw.scale);
      if (!scaleRes.valid) {
        errors.push({
          severity: 'error',
          code: 'UNKNOWN_SCALE',
          measure: measureNumber,
          line,
          token: mRaw.scale,
          message: `Measure ${measureNumber}: unrecognized scale "${mRaw.scale}".`,
        });
      }
    }

    // 2. Parse and resolve note events
    let events: ResolvedNoteEvent[] = [];
    let beatCursor = 0;
    let leftEvents: ResolvedNoteEvent[] | undefined;

    if (mRaw.left?.trim()) {
      if (instrumentProfile.clef === 'grand') {
        leftEvents = resolveVoice(mRaw.left, { measureIndex: mIdx, line, chords, isLeft: true }).events;
      } else {
        errors.push({
          severity: 'error',
          code: 'UNSUPPORTED_ON_INSTRUMENT',
          measure: measureNumber,
          line,
          message: `Measure ${measureNumber}: "left" (left hand) is only available on piano, not on ${instrumentProfile.id}.`,
        });
      }
    }

    if (mRaw.notes && mRaw.notes.trim()) {
      const voice = resolveVoice(mRaw.notes, { measureIndex: mIdx, line, chords, isLeft: false });
      events = voice.events;
      beatCursor = voice.beats;
    } else if (mode === 'study') {
      errors.push({
        severity: 'error',
        code: 'MEASURE_EMPTY_NOTES',
        measure: measureNumber,
        line,
        message: `Measure ${measureNumber}: "notes" is required in study mode (use e.g. "r/1" for a full-measure rest).`,
      });
    }

    resolvedMeasures.push({
      index: mIdx,
      number: measureNumber,
      section: mRaw.section,
      chordRaw: mRaw.chord,
      scaleRaw: mRaw.scale,
      tip: mRaw.tip,
      ...(mRaw.review?.length ? { review: mRaw.review } : {}),
      notesRaw: mRaw.notes,
      chords,
      events,
      ...(leftEvents ? { leftEvents } : {}),
      totalQuarterBeats: roundBeats(beatCursor),
      line,
    });
  }

  // Second pass: enrich every ChordSegment with its functional harmonic analysis relative to document key
  if (raw.key) {
    const segments = resolvedMeasures.flatMap((m) => m.chords);
    const functions = analyzeProgression(
      segments.map((seg) => seg.symbol),
      raw.key,
    );
    segments.forEach((seg, idx) => {
      seg.harmonicFunction = functions[idx];
    });
  }

  const document: EpartDocument = {
    title: raw.title,
    mode,
    level: raw.level,
    artist: raw.artist,
    status: raw.status,
    learned: raw.learned,
    recording: raw.recording,
    instrument: raw.instrument,
    instrumentProfile,
    key: raw.key,
    time: timeSig,
    tempo,
    backing: {
      style: defaultStyle,
      comp: defaultComp,
      ...(raw.backing?.voicing !== undefined ? { voicing: raw.backing.voicing } : {}),
      mix,
      ...(raw.backing?.count_in !== undefined ? { count_in: raw.backing.count_in } : {}),
      ...(raw.backing?.fills !== undefined ? { fills: raw.backing.fills } : {}),
    },
    measures: resolvedMeasures,
  };

  return { document, errors };
}

/**
 * How long each chord of a measure lasts, in quarter beats. Written beats follow the time
 * signature, as in "Dm7(2) G7(2)"; chords without them share what is left of the measure.
 */
function chordDurations(specs: ParsedChordSpec[], timeSig: TimeSignature): number[] {
  if (specs.every((s) => s.explicitBeats === null)) {
    return specs.map(() => timeSig.quarterBeats / specs.length);
  }
  const written = specs.reduce((acc, s) => acc + (s.explicitBeats ?? 0), 0);
  const unwritten = specs.filter((s) => s.explicitBeats === null).length;
  const share = unwritten > 0 ? Math.max(0, timeSig.numerator - written) / unwritten : 0;
  return specs.map((s) => (s.explicitBeats ?? share) * timeSig.beatUnitQuarter);
}

function findActiveChordSegment(
  chords: ChordSegment[],
  beat: number,
): ChordSegment | undefined {
  if (chords.length === 0) return undefined;
  for (const seg of chords) {
    if (beat >= seg.startBeat - EPSILON && beat < seg.startBeat + seg.durationBeats - EPSILON) {
      return seg;
    }
  }
  return chords[chords.length - 1];
}

function roundBeats(val: number): number {
  return Math.round(val * 10000) / 10000;
}
