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

type Position = NonNullable<ResolvedNoteEvent['position']>;

/** "da casa 12 para a casa 7 na corda G" */
function describeMove(from: Position, to: Position): string {
  return from.string === to.string
    ? `da casa ${from.fret} para a casa ${to.fret} na corda ${to.string}`
    : `da casa ${from.fret} da corda ${from.string} para a casa ${to.fret} da corda ${to.string}`;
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
    if (span > MAX_CHORD_FRETS) problem = `ocupa ${span} casas de distância`;
  } else {
    const span = spread(tones.flatMap((t) => (t.midi === undefined ? [] : [t.midi])));
    if (tones.length > 5) problem = `tem ${tones.length} notas na mesma mão`;
    else if (span > MAX_HAND_SPAN) problem = `abre ${span} semitons na mesma mão`;
  }
  return problem
    ? {
        severity: 'warning',
        code: 'ERGONOMIC_CHORD',
        measure: measure.number,
        line: measure.line,
        token: event.raw,
        tokenIndex: event.eventIndex,
        message: `O acorde ${problem}.`,
        suggestion: 'Aproxime as notas ou use uma inversão.',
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
          message: `A corda ${ev.position.string} solta está marcada com o dedo ${ev.finger}.`,
          suggestion: 'Use :0 ou não marque o dedo.',
        });
      } else if (ev.position.fret > 0 && ev.finger === 0) {
        warnings.push({
          severity: 'warning',
          code: 'ERGONOMIC_FINGERING',
          measure: measure.number,
          line: measure.line,
          token: ev.raw,
          tokenIndex: ev.eventIndex,
          message: `A casa ${ev.position.fret} da corda ${ev.position.string} está marcada como corda solta.`,
          suggestion: 'Marque um dedo, de :1 a :4.',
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
              message: `Salto rápido de ${fretDelta} casas: ${describeMove(prevPlayed.position, ev.position)}.`,
              suggestion: 'Toque as duas notas na mesma região do braço ou use um slide.',
            });
          }
          // 3. Wide hand stretch > 4 frets in consecutive fast notes without slide
          else if (fretDelta > 4 && prevPlayed.durationBeats <= 0.5 && !slideMarked) {
            warnings.push({
              severity: 'warning',
              code: 'ERGONOMIC_STRETCH',
              measure: measure.number,
              line: measure.line,
              token: ev.raw,
              tokenIndex: ev.eventIndex,
              message: `Troca de posição rápida, de ${fretDelta} casas: ${describeMove(prevPlayed.position, ev.position)}.`,
              suggestion: 'Procure a nota em outra corda, mais perto da mão, ou treine a troca devagar.',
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
                message: `Dedos cruzados: ${describeMove(prevPlayed.position, ev.position)}, com o dedo ${prevPlayed.finger} e depois o ${ev.finger}.`,
                suggestion: 'Use um dedo por casa: quanto mais alta a casa, maior o número do dedo.',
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
                message: `Dedos muito abertos: ${describeMove(prevPlayed.position, ev.position)}, com o dedo ${prevPlayed.finger} e depois o ${ev.finger}.`,
                suggestion: 'Use dedos na mesma distância das casas; três casas adiante, do dedo 1 para o 4.',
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
