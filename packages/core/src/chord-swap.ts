import { voiceInPosition } from './chord-position.js';
import { parseChordSpecs, resolveChord } from './harmony.js';
import { parseChordProgression } from './importers/chords.js';
import type { ChordPosition, EpartDocument } from './types.js';

/** A chord of a progression: its measure and its place inside it, both from zero. */
export interface ChordPlace {
  measure: number;
  chord: number;
}

const MEASURES_PER_LINE = 4;

/** Whether the text is one chord and nothing else, as "C7(9)" and unlike "C(2)" or "C G". */
export function isChordSymbol(text: string): boolean {
  const specs = parseChordSpecs(text);
  return specs.length === 1 && specs[0].explicitBeats === null && resolveChord(text).valid;
}

/**
 * Writes a chord in the place of another, which leaves its beats to it. The `%` are written out,
 * because the one after the swapped chord still repeats the chord that was there.
 */
export function swapChord(progressionText: string, place: ChordPlace, symbol: string): string {
  const lines: string[] = [];
  let inLine = MEASURES_PER_LINE;
  parseChordProgression(progressionText).measures.forEach(({ chord, section }, index) => {
    const written =
      index !== place.measure
        ? chord
        : parseChordSpecs(chord)
            .map((spec, idx) => {
              const beats = spec.explicitBeats === null ? '' : `(${spec.explicitBeats})`;
              return `${idx === place.chord ? symbol : spec.symbol}${beats}`;
            })
            .join(' ');
    if (section || inLine === MEASURES_PER_LINE) {
      lines.push(section ? `[${section}] |` : '|');
      inLine = 0;
    }
    lines[lines.length - 1] += ` ${written} |`;
    inLine += 1;
  });
  return lines.join('\n');
}

/**
 * The music with a chord swapped, ready to be heard against the original: the other chords keep the
 * notes they have there, and the guide bass its octaves, so that only that chord makes a
 * difference. With a position, the chord is played in it.
 */
export function compareWith(
  original: EpartDocument,
  swapped: EpartDocument,
  place: ChordPlace,
  position?: ChordPosition,
): EpartDocument {
  return {
    ...swapped,
    comparedTo: original,
    measures: swapped.measures.map((measure, measureIndex) => ({
      ...measure,
      chords: measure.chords.map((chord, chordIndex) => {
        if (measureIndex !== place.measure || chordIndex !== place.chord) {
          const kept = original.measures[measureIndex]?.chords[chordIndex];
          return kept ? { ...chord, voicing: kept.voicing } : chord;
        }
        return position ? { ...chord, voicing: voiceInPosition(chord.symbol, position) } : chord;
      }),
    })),
  };
}
