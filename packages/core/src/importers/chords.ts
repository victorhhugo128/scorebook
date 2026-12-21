import { inferScaleForChord, parseChordSpecs, resolveChord } from '../harmony.js';
import type { BackingStyle, CompInstrument, InstrumentId } from '../types.js';

export interface ParsedProgressionMeasure {
  chord: string;
  scale?: string;
}

export interface ChordProgressionParseResult {
  measures: ParsedProgressionMeasure[];
  invalidChords: string[];
}

export interface FromChordsOptions {
  title?: string;
  key?: string;
  instrument?: InstrumentId;
  time?: string;
  tempo?: number;
  style?: BackingStyle;
  comp?: CompInstrument;
}

/**
 * Parses a chord progression string into measures.
 * Supports:
 *   - Bar-delimited charts: "| Dm7 | G7 | Cmaj7 | A7 |" or "| Dm7 G7 | Cmaj7 |"
 *   - Explicit beat splits: "| Dm7(2) G7(2) | Cmaj7 |"
 *   - Repeat bars: "| Cmaj7 | % |"
 *   - Multi-line chord sheets (ignoring [Section] headers and empty lines)
 *   - Plain space-separated chord lists: "Dm7 G7 Cmaj7 A7" (1 chord per bar)
 */
export function parseChordProgression(
  input: string,
  key?: string,
): ChordProgressionParseResult {
  const measures: ParsedProgressionMeasure[] = [];
  const invalidChords: string[] = [];

  // Strip section headers like [Verse], [Chorus], or "Intro:"
  const cleanedLines = input
    .split(/\r?\n/)
    .map((line) => line.replace(/\[[^\]]+\]/g, '').replace(/^[A-Za-zÀ-ÿ0-9\s]+:\s*/, '').trim())
    .filter(Boolean);

  const combined = cleanedLines.join(' ');
  if (!combined) {
    return { measures: [], invalidChords: [] };
  }

  let rawBars: string[];
  if (combined.includes('|')) {
    rawBars = combined
      .split(/\|\|?/)
      .map((b) => b.trim())
      .filter(Boolean);
  } else {
    // No barlines: treat each whitespace-separated token as one measure
    rawBars = combined.split(/\s+/).filter(Boolean);
  }

  let previousChord = '';

  for (const bar of rawBars) {
    // Handle repeat symbol (% or /)
    if (bar === '%' || bar === '/') {
      if (previousChord) {
        const specs = parseChordSpecs(previousChord);
        const scales = specs
          .map((s) => inferScaleForChord(s.symbol, key))
          .filter((s): s is string => Boolean(s));
        measures.push({
          chord: previousChord,
          scale: scales.length > 0 ? scales.join(' | ') : undefined,
        });
      }
      continue;
    }

    const specs = parseChordSpecs(bar);
    if (specs.length === 0) continue;

    const barChords: string[] = [];
    const barScales: string[] = [];

    for (const spec of specs) {
      if (spec.symbol === '%' || spec.symbol === '/') {
        if (barChords.length > 0) {
          barChords.push(barChords[barChords.length - 1]);
        }
        continue;
      }

      const resolved = resolveChord(spec.symbol);
      if (!resolved.valid) {
        invalidChords.push(spec.symbol);
      }
      const formatted =
        spec.explicitBeats !== null ? `${spec.symbol}(${spec.explicitBeats})` : spec.symbol;
      barChords.push(formatted);

      const inferred = inferScaleForChord(spec.symbol, key);
      if (inferred) {
        barScales.push(inferred);
      }
    }

    if (barChords.length > 0) {
      const chordStr = barChords.join(' ');
      previousChord = chordStr;
      measures.push({
        chord: chordStr,
        scale: barScales.length === barChords.length ? barScales.join(' | ') : undefined,
      });
    }
  }

  return { measures, invalidChords };
}

function yamlQuote(str: string): string {
  const escaped = str.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
  return `"${escaped}"`;
}

/**
 * Converts a chord progression string into a valid `.epart.yaml` document in `mode: backing`.
 */
export function buildBackingYamlFromChords(
  input: string,
  options: FromChordsOptions = {},
): {
  yaml: string;
  measures: ParsedProgressionMeasure[];
  invalidChords: string[];
} {
  const key = options.key;
  const parsed = parseChordProgression(input, key);

  const instrument: InstrumentId = options.instrument ?? 'bass_5_beadg';
  const time = options.time ?? '4/4';
  const tempoDefault = options.tempo ?? 90;
  const tempoMin = Math.max(40, Math.round(tempoDefault * 0.65));
  const tempoMax = Math.min(220, Math.round(tempoDefault * 1.45));
  const style: BackingStyle = options.style ?? 'pop_rock';
  const comp: CompInstrument = options.comp ?? (style === 'metronome_only' ? 'none' : 'rhodes');
  const title =
    options.title ??
    (key ? `Progressão em ${key} (${style})` : `Progressão de Acordes (${style})`);

  const lines: string[] = [
    `title: ${yamlQuote(title)}`,
    `mode: backing`,
    `instrument: ${instrument}`,
  ];

  if (key) {
    lines.push(`key: ${key}`);
  }

  lines.push(
    `time: ${time}`,
    `tempo: { default: ${tempoDefault}, min: ${tempoMin}, max: ${tempoMax} }`,
    `backing:`,
    `  style: ${style}`,
    `  comp: ${comp}`,
    `  mix: { bass: 0.0, comp: ${comp === 'none' ? '0.0' : '0.8'}, drums: 0.7 }`,
    ``,
    `measures:`,
  );

  for (const m of parsed.measures) {
    const chordNeedsQuote = /[\s():#]/.test(m.chord);
    const chordVal = chordNeedsQuote ? yamlQuote(m.chord) : m.chord;
    if (m.scale) {
      const scaleVal = m.scale.includes('|') ? yamlQuote(m.scale) : m.scale;
      lines.push(`  - { chord: ${chordVal}, scale: ${scaleVal} }`);
    } else {
      lines.push(`  - { chord: ${chordVal} }`);
    }
  }

  return {
    yaml: `${lines.join('\n')}\n`,
    measures: parsed.measures,
    invalidChords: parsed.invalidChords,
  };
}
