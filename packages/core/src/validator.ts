import { eventTones } from './instruments.js';
import { parseEpartYaml } from './parser.js';
import type {
  EpartDocument,
  ResolvedMeasure,
  ResolvedNoteEvent,
  ValidationIssue,
  ValidationResult,
} from './types.js';

function hasSlideTechnique(event: ResolvedNoteEvent): boolean {
  return event.techniques.includes('/') || event.techniques.includes('\\');
}

/** Widest comfortable distance, in semitones, between the thumb and the little finger: a ninth. */
const MAX_HAND_SPAN = 14;
/** Frets a chord may span, counting only pressed strings. */
const MAX_CHORD_FRETS = 4;

/** Checks that one hand can hold all notes of a chord. */
function checkChordReach(
  event: ResolvedNoteEvent,
  measure: ResolvedMeasure,
  isFretted: boolean,
): ValidationIssue | null {
  const tones = eventTones(event);
  if (tones.length < 2) return null;
  const spread = (values: number[]) =>
    values.length > 0 ? Math.max(...values) - Math.min(...values) : 0;

  let problem: string | null = null;
  if (isFretted) {
    const span = spread(tones.flatMap((t) => (t.position?.fret ? [t.position.fret] : [])));
    if (span > MAX_CHORD_FRETS) problem = `spans ${span} frets`;
  } else {
    const span = spread(tones.flatMap((t) => (t.midi === undefined ? [] : [t.midi])));
    if (tones.length > 5) problem = `has ${tones.length} notes in one hand`;
    else if (span > MAX_HAND_SPAN) problem = `spans ${span} semitones in one hand`;
  }
  return problem
    ? {
        severity: 'warning',
        code: 'ERGONOMIC_CHORD',
        measure: measure.number,
        line: measure.line,
        token: event.raw,
        tokenIndex: event.eventIndex,
        message: `Measure ${measure.number}: chord "${event.raw}" ${problem}.`,
        suggestion: 'Use a closer voicing or an inversion.',
      }
    : null;
}

/**
 * Runs ergonomic heuristics over a parsed `EpartDocument` and returns orientative warnings.
 *
 * Checks:
 * 1. Open-string / fretted fingering sanity (`:0` vs `:1..4`).
 * 2. Large position jump (> 7 frets) in 16th notes (or faster) without slide indication.
 * 3. Wide hand stretch (> 4 frets) between consecutive fast fretted notes without shift/slide.
 * 4. Inconsistent finger ordering on the same string inside the same hand position.
 * 5. Chords too wide for one hand.
 */
export function runErgonomicChecks(doc: EpartDocument): ValidationIssue[] {
  const warnings: ValidationIssue[] = [];

  for (const measure of doc.measures) {
    let prevPlayed: ResolvedNoteEvent | null = null;

    for (const ev of [...measure.events, ...(measure.leftEvents ?? [])]) {
      const issue = checkChordReach(ev, measure, doc.instrumentProfile.strings.length > 0);
      if (issue) warnings.push(issue);
    }

    for (const ev of measure.events) {
      if (ev.kind === 'rest') {
        // Rest gives time to reset hand position
        prevPlayed = null;
        continue;
      }

      if (ev.kind !== 'note' || !ev.position) {
        continue;
      }

      if (ev.chordNotes) {
        // The hand reshapes for a chord, so note-to-note distances say nothing about it
        prevPlayed = null;
        continue;
      }

      // 1. Open string / fretted finger mismatch
      if (ev.position.fret === 0 && ev.finger !== undefined && ev.finger !== 0) {
        warnings.push({
          severity: 'warning',
          code: 'ERGONOMIC_FINGERING',
          measure: measure.number,
          line: measure.line,
          token: ev.raw,
          tokenIndex: ev.eventIndex,
          message: `Measure ${measure.number}: open string @${ev.position.string}0 should use finger :0 (or omit finger), found :${ev.finger}.`,
        });
      } else if (ev.position.fret > 0 && ev.finger === 0) {
        warnings.push({
          severity: 'warning',
          code: 'ERGONOMIC_FINGERING',
          measure: measure.number,
          line: measure.line,
          token: ev.raw,
          tokenIndex: ev.eventIndex,
          message: `Measure ${measure.number}: fretted note @${ev.position.string}${ev.position.fret} cannot use open-string finger :0.`,
        });
      }

      if (prevPlayed && prevPlayed.position) {
        const prevFret = prevPlayed.position.fret;
        const currFret = ev.position.fret;
        const fretDelta = Math.abs(currFret - prevFret);
        const bothFretted = prevFret > 0 && currFret > 0;
        const slideMarked = hasSlideTechnique(prevPlayed) || hasSlideTechnique(ev);

        if (bothFretted) {
          // 2. Sudden jump > 7 frets in 16th notes (or faster) without slide
          if (fretDelta > 7 && prevPlayed.durationBeats <= 0.25 && !slideMarked) {
            warnings.push({
              severity: 'warning',
              code: 'ERGONOMIC_JUMP',
              measure: measure.number,
              line: measure.line,
              token: ev.raw,
              tokenIndex: ev.eventIndex,
              message: `Measure ${measure.number}: sudden ${fretDelta}-fret jump (@${prevPlayed.position.string}${prevFret} -> @${ev.position.string}${currFret}) in fast 16th notes without slide ([/] or [\\]).`,
              suggestion: 'Consider keeping the passage in one hand position or marking a slide.',
            });
          }
          // 3. Wide hand stretch > 4 frets in consecutive fast notes without slide
          else if (fretDelta > 4 && prevPlayed.durationBeats <= 0.5 && !slideMarked) {
            const minFret = Math.min(prevFret, currFret);
            const lowRegisterNote = minFret <= 5 ? ' (especially wide in lower frets)' : '';
            warnings.push({
              severity: 'warning',
              code: 'ERGONOMIC_STRETCH',
              measure: measure.number,
              line: measure.line,
              token: ev.raw,
              tokenIndex: ev.eventIndex,
              message: `Measure ${measure.number}: wide ${fretDelta}-fret stretch between @${prevPlayed.position.string}${prevFret} and @${ev.position.string}${currFret}${lowRegisterNote}.`,
              suggestion: 'Use an adjacent string in the same position or plan a deliberate position shift.',
            });
          }

          // 4. Inconsistent finger ordering within the same 4-fret box on the same string
          if (
            prevPlayed.position.string === ev.position.string &&
            prevPlayed.finger !== undefined &&
            ev.finger !== undefined &&
            prevPlayed.finger > 0 &&
            ev.finger > 0 &&
            fretDelta > 0 &&
            fretDelta <= 3 &&
            !slideMarked
          ) {
            const ascendingFret = currFret > prevFret;
            const ascendingFinger = ev.finger > prevPlayed.finger;
            const descendingFret = currFret < prevFret;
            const descendingFinger = ev.finger < prevPlayed.finger;

            if (
              (ascendingFret && ev.finger < prevPlayed.finger) ||
              (descendingFret && ev.finger > prevPlayed.finger)
            ) {
              warnings.push({
                severity: 'warning',
                code: 'ERGONOMIC_FINGERING',
                measure: measure.number,
                line: measure.line,
                token: ev.raw,
                tokenIndex: ev.eventIndex,
                message: `Measure ${measure.number}: inconsistent fingering on string ${ev.position.string} (@${prevPlayed.position.string}${prevFret}:${prevPlayed.finger} -> @${ev.position.string}${currFret}:${ev.finger}).`,
                suggestion: 'Use 1-finger-per-fret order (higher fret -> higher finger number) within the same box.',
              });
            } else if (
              (ascendingFret && ascendingFinger && currFret - prevFret > ev.finger - prevPlayed.finger + 1) ||
              (descendingFret && descendingFinger && prevFret - currFret > prevPlayed.finger - ev.finger + 1)
            ) {
              // e.g. fret 5 with :1 then fret 8 with :2 (3-fret span between index and middle finger)
              warnings.push({
                severity: 'warning',
                code: 'ERGONOMIC_FINGERING',
                measure: measure.number,
                line: measure.line,
                token: ev.raw,
                tokenIndex: ev.eventIndex,
                message: `Measure ${measure.number}: awkward finger stretch on string ${ev.position.string} (@${prevPlayed.position.string}${prevFret}:${prevPlayed.finger} -> @${ev.position.string}${currFret}:${ev.finger}).`,
                suggestion: 'Assign fingers proportionally to fret spacing (e.g. :1 -> :4 for a 3-fret span).',
              });
            }
          }
        }
      }

      prevPlayed = ev;
    }
  }

  return warnings;
}

/**
 * Full parse + structural/musical/physical/ergonomic validation entry point for `.epart.yaml`.
 */
export function validateEpartYaml(yamlText: string): ValidationResult {
  const { document, errors } = parseEpartYaml(yamlText);
  const warnings = document ? runErgonomicChecks(document) : [];

  return {
    valid: errors.length === 0,
    document,
    errors,
    warnings,
  };
}
