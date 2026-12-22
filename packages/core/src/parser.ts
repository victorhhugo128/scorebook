import { isMap, isSeq, LineCounter, parseDocument as parseYamlDocument } from 'yaml';
import { z } from 'zod';
import {
  analyzeChordFunction,
  buildFretboardMap,
  classifyNoteRole,
  generateCompVoicing,
  inferScaleForChord,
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
  suggestPosition,
  toDisplayPitch,
} from './instruments.js';
import { parseNoteTokens } from './token-parser.js';
import type {
  BackingStyle,
  ChordSegment,
  CompInstrument,
  EpartDocument,
  InstrumentId,
  ResolvedMeasure,
  ResolvedNoteEvent,
  StudyMode,
  TimeSignature,
  ValidationIssue,
  VoicingNote,
} from './types.js';

const TempoSchema = z
  .object({
    default: z.number().min(20).max(300),
    min: z.number().min(20).max(300).optional(),
    max: z.number().min(20).max(300).optional(),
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
    mix: MixSchema,
    count_in: z.boolean().optional(),
    fills: z.boolean().optional(),
  })
  .optional();

const MeasureSchema = z.object({
  section: z.string().min(1).optional(),
  chord: z.string().optional(),
  scale: z.string().optional(),
  tip: z.string().optional(),
  notes: z.string().optional(),
});

export const EpartRawSchema = z.object({
  title: z.string().min(1, 'title is required'),
  mode: z.enum(['study', 'backing']).default('study'),
  instrument: z.enum(['bass_5_beadg', 'bass_4_eadg']).default('bass_5_beadg'),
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

  const rawJs = yamlDoc.toJS();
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
  const instrumentProfile = getInstrument(raw.instrument as InstrumentId);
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

  const tempo = {
    default: raw.tempo.default,
    min: raw.tempo.min ?? Math.max(30, Math.round(raw.tempo.default * 0.6)),
    max: raw.tempo.max ?? Math.min(240, Math.round(raw.tempo.default * 1.6)),
    ...(raw.tempo.ramp_bpm !== undefined ? { ramp_bpm: raw.tempo.ramp_bpm } : {}),
  };

  const preferFlatsKey = Boolean(raw.key && raw.key.includes('b')) || raw.key === 'F';
  let anchorFret = 5;
  let lastVoicing: VoicingNote[] | undefined;

  const resolvedMeasures: ResolvedMeasure[] = [];

  for (let mIdx = 0; mIdx < raw.measures.length; mIdx++) {
    const mRaw = raw.measures[mIdx];
    const measureNumber = mIdx + 1;
    const line = measureLines.get(mIdx);

    // 1. Resolve chords & scales for this measure
    const chords: ChordSegment[] = [];
    if (mRaw.chord && mRaw.chord.trim()) {
      const specs = parseChordSpecs(mRaw.chord);
      const explicitScales = mRaw.scale
        ? mRaw.scale.split('|').map((s) => s.trim()).filter(Boolean)
        : [];

      const hasExplicitBeats = specs.some((s) => s.explicitBeats !== null);
      let cursorBeat = 0;

      if (hasExplicitBeats) {
        const specifiedTotal = specs.reduce((acc, s) => acc + (s.explicitBeats ?? 0), 0);
        const unspecifiedCount = specs.filter((s) => s.explicitBeats === null).length;
        if (unspecifiedCount === 0 && Math.abs(specifiedTotal - timeSig.numerator) > EPSILON) {
          errors.push({
            severity: 'error',
            code: 'CHORD_DURATION_MISMATCH',
            measure: measureNumber,
            line,
            message: `Measure ${measureNumber}: chord beats sum to ${specifiedTotal}, expected ${timeSig.numerator} for ${timeSig.raw}.`,
          });
        }
        const remainingPerUnspec =
          unspecifiedCount > 0 ? Math.max(0, timeSig.numerator - specifiedTotal) / unspecifiedCount : 0;

        for (let cIdx = 0; cIdx < specs.length; cIdx++) {
          const spec = specs[cIdx];
          const tsBeats = spec.explicitBeats ?? remainingPerUnspec;
          const durationQuarter = tsBeats * timeSig.beatUnitQuarter;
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
          const scaleName = explicitScaleName ?? inferScaleForChord(spec.symbol, raw.key);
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

          const voicing = generateCompVoicing(chordRes, lastVoicing);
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
      } else {
        const durationQuarter = timeSig.quarterBeats / specs.length;
        for (let cIdx = 0; cIdx < specs.length; cIdx++) {
          const spec = specs[cIdx];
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
          const scaleName = explicitScaleName ?? inferScaleForChord(spec.symbol, raw.key);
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

          const voicing = generateCompVoicing(chordRes, lastVoicing);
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
    const events: ResolvedNoteEvent[] = [];
    let beatCursor = 0;

    if (mRaw.notes && mRaw.notes.trim()) {
      const tokenRes = parseNoteTokens(mRaw.notes);
      for (const tokErr of tokenRes.errors) {
        errors.push({
          severity: 'error',
          code: 'TOKEN_SYNTAX',
          measure: measureNumber,
          line,
          token: tokErr.token,
          tokenIndex: tokErr.tokenIndex,
          message: `Measure ${measureNumber}: ${tokErr.message}`,
        });
      }

      for (let tIdx = 0; tIdx < tokenRes.tokens.length; tIdx++) {
        const tok = tokenRes.tokens[tIdx];
        const eventStart = beatCursor;
        beatCursor += tok.duration.beats;

        // Find active chord segment at this beat
        const activeChord = findActiveChordSegment(chords, eventStart);
        const preferFlats =
          preferFlatsKey ||
          Boolean(tok.pitch && tok.pitch.includes('b')) ||
          Boolean(activeChord && activeChord.root.includes('b'));

        // Validate position bounds if present
        let positionValid = true;
        if (tok.position) {
          if (!hasString(instrumentProfile, tok.position.string)) {
            positionValid = false;
            const available = instrumentProfile.strings.map((s) => s.name).join(', ');
            errors.push({
              severity: 'error',
              code: 'INVALID_STRING',
              measure: measureNumber,
              line,
              token: tok.raw,
              tokenIndex: tok.index,
              message: `Measure ${measureNumber}: string "${tok.position.string}" does not exist on ${instrumentProfile.id} (available strings: ${available}).`,
            });
          } else if (tok.position.fret < 0 || tok.position.fret > instrumentProfile.frets) {
            positionValid = false;
            errors.push({
              severity: 'error',
              code: 'INVALID_FRET',
              measure: measureNumber,
              line,
              token: tok.raw,
              tokenIndex: tok.index,
              message: `Measure ${measureNumber}: fret ${tok.position.fret} out of range (0-${instrumentProfile.frets}) in token "${tok.raw}".`,
            });
          }
        }

        if (tok.kind === 'rest' || tok.kind === 'ghost') {
          events.push({
            id: `m${measureNumber}-e${tIdx}`,
            measureIndex: mIdx,
            eventIndex: tIdx,
            kind: tok.kind,
            raw: tok.raw,
            startBeat: eventStart,
            durationBeats: tok.duration.beats,
            duration: tok.duration,
            position: positionValid ? tok.position : undefined,
            positionSuggested: false,
            finger: tok.finger,
            techniques: tok.techniques,
            tie: tok.tie,
            chordSymbol: activeChord?.symbol,
          });
          continue;
        }

        // Resolve pitch <-> position
        let resolvedPitch = tok.pitch;
        let resolvedMidi: number | undefined;
        let resolvedPosition = positionValid ? tok.position : undefined;
        let positionSuggested = false;

        if (tok.pitch && tok.position && positionValid) {
          const pitchMidi = pitchToMidi(tok.pitch);
          const fretMidi = fretToMidi(instrumentProfile, tok.position.string, tok.position.fret);

          if (pitchMidi === null) {
            errors.push({
              severity: 'error',
              code: 'INVALID_PITCH',
              measure: measureNumber,
              line,
              token: tok.raw,
              tokenIndex: tok.index,
              message: `Measure ${measureNumber}: invalid pitch "${tok.pitch}" in token "${tok.raw}".`,
            });
          } else if (pitchMidi !== fretMidi) {
            const actualPitchAtFret = midiToPitch(fretMidi, preferFlats);
            const validPositions = findPositionsForPitch(instrumentProfile, pitchMidi);
            const posSuggestions = validPositions
              .map((p) => `${tok.pitch}@${p.string}${p.fret}`)
              .join(' / ');
            const suggestion = posSuggestions
              ? `Use ${actualPitchAtFret}@${tok.position.string}${tok.position.fret} (for that fret) or ${posSuggestions} (for ${tok.pitch}).`
              : `Use ${actualPitchAtFret}@${tok.position.string}${tok.position.fret} (${tok.pitch} is out of range on ${instrumentProfile.id}).`;

            errors.push({
              severity: 'error',
              code: 'PITCH_FRET_MISMATCH',
              measure: measureNumber,
              line,
              token: tok.raw,
              tokenIndex: tok.index,
              message: `Measure ${measureNumber}: pitch ${tok.pitch} (MIDI ${pitchMidi}) does not match @${tok.position.string}${tok.position.fret} (${actualPitchAtFret}, MIDI ${fretMidi}).`,
              suggestion,
            });
            resolvedMidi = pitchMidi;
          } else {
            resolvedMidi = pitchMidi;
          }
        } else if (tok.position && positionValid && !tok.pitch) {
          // Position-first mode: derive concert pitch automatically
          resolvedMidi = fretToMidi(instrumentProfile, tok.position.string, tok.position.fret);
          resolvedPitch = midiToPitch(resolvedMidi, preferFlats);
        } else if (tok.pitch && !tok.position) {
          // Pitch-first without explicit position: suggest ergonomic position
          const pitchMidi = pitchToMidi(tok.pitch);
          if (pitchMidi === null) {
            errors.push({
              severity: 'error',
              code: 'INVALID_PITCH',
              measure: measureNumber,
              line,
              token: tok.raw,
              tokenIndex: tok.index,
              message: `Measure ${measureNumber}: invalid pitch "${tok.pitch}" in token "${tok.raw}".`,
            });
          } else {
            resolvedMidi = pitchMidi;
            const suggested = suggestPosition(instrumentProfile, pitchMidi, anchorFret);
            if (!suggested) {
              errors.push({
                severity: 'error',
                code: 'PITCH_OUT_OF_RANGE',
                measure: measureNumber,
                line,
                token: tok.raw,
                tokenIndex: tok.index,
                message: `Measure ${measureNumber}: pitch ${tok.pitch} is out of playable range for ${instrumentProfile.id}.`,
              });
            } else {
              resolvedPosition = { string: suggested.string, fret: suggested.fret };
              positionSuggested = true;
            }
          }
        }

        if (resolvedPosition && resolvedPosition.fret > 0) {
          anchorFret = resolvedPosition.fret;
        }

        // Compute harmonic degree & role relative to active chord
        let degree: string | undefined;
        let role: ResolvedNoteEvent['role'];
        if (resolvedPitch && activeChord) {
          const chordInfo = resolveChord(activeChord.symbol);
          const classified = classifyNoteRole(
            resolvedPitch,
            activeChord.root,
            activeChord.chordNotes,
            chordInfo.intervals,
            activeChord.scaleNotes,
          );
          degree = classified.degree;
          role = classified.role;
        }

        events.push({
          id: `m${measureNumber}-e${tIdx}`,
          measureIndex: mIdx,
          eventIndex: tIdx,
          kind: 'note',
          raw: tok.raw,
          startBeat: eventStart,
          durationBeats: tok.duration.beats,
          duration: tok.duration,
          pitch: resolvedPitch,
          midi: resolvedMidi,
          displayPitch: resolvedPitch
            ? toDisplayPitch(instrumentProfile, resolvedPitch)
            : undefined,
          position: resolvedPosition,
          positionSuggested,
          finger: tok.finger,
          techniques: tok.techniques,
          tie: tok.tie,
          chordSymbol: activeChord?.symbol,
          degree,
          role,
        });
      }

      // Check rhythmic closure only if all tokens parsed without syntax errors
      if (tokenRes.errors.length === 0 && Math.abs(beatCursor - timeSig.quarterBeats) > EPSILON) {
        const diff = beatCursor - timeSig.quarterBeats;
        const direction = diff > 0 ? 'exceeds' : 'is shorter than';
        errors.push({
          severity: 'error',
          code: 'MEASURE_DURATION_MISMATCH',
          measure: measureNumber,
          line,
          message: `Measure ${measureNumber}: note durations sum to ${roundBeats(beatCursor)} quarter beats, which ${direction} ${timeSig.raw} (${roundBeats(timeSig.quarterBeats)} quarter beats).`,
        });
      }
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
      notesRaw: mRaw.notes,
      chords,
      events,
      totalQuarterBeats: roundBeats(beatCursor),
      line,
    });
  }

  // Second pass: enrich every ChordSegment with its functional harmonic analysis relative to document key
  if (raw.key) {
    const allSegments: ChordSegment[] = [];
    for (const m of resolvedMeasures) {
      for (const seg of m.chords) {
        allSegments.push(seg);
      }
    }
    for (let i = 0; i < allSegments.length; i++) {
      const curr = allSegments[i];
      const next = allSegments.length > 1 ? allSegments[(i + 1) % allSegments.length] : undefined;
      curr.harmonicFunction = analyzeChordFunction(curr.symbol, raw.key, next?.symbol);
    }
  }

  const document: EpartDocument = {
    title: raw.title,
    mode,
    instrument: raw.instrument as InstrumentId,
    instrumentProfile,
    key: raw.key,
    time: timeSig,
    tempo,
    backing: {
      style: defaultStyle,
      comp: defaultComp,
      mix,
      ...(raw.backing?.count_in !== undefined ? { count_in: raw.backing.count_in } : {}),
      ...(raw.backing?.fills !== undefined ? { fills: raw.backing.fills } : {}),
    },
    measures: resolvedMeasures,
  };

  return { document, errors };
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
