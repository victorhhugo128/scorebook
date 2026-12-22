import { getBackingStyleInfo } from '../backing-styles.js';
import {
  inferScaleForChord,
  isDorianProgression,
  parseChordSpecs,
  resolveChord,
} from '../harmony.js';
import type { BackingStyle, CompInstrument, InstrumentId } from '../types.js';

export interface ParsedProgressionMeasure {
  chord: string;
  scale?: string;
  section?: string;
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
  countIn?: boolean;
  fills?: boolean;
}

/**
 * Parses a chord progression string into measures.
 * Supports:
 *   - Bar-delimited charts: "| Dm7 | G7 | Cmaj7 | A7 |" or "| Dm7 G7 | Cmaj7 |"
 *   - Explicit beat splits: "| Dm7(2) G7(2) | Cmaj7 |"
 *   - Tensions: "| C7(9) | F7(13)(2) Bb7M(2) |"
 *   - Repeat bars: "| Cmaj7 | % |"
 *   - Section markers: "[A] | Cmaj7 | Am7 | [B] | Dm7 | G7 |"
 *   - Multi-line chord sheets and plain space-separated chord lists
 */
export function parseChordProgression(
  input: string,
  key?: string,
): ChordProgressionParseResult {
  const measures: ParsedProgressionMeasure[] = [];
  const invalidChords: string[] = [];

  const normalizedInput = input
    .split(/\r?\n/)
    .map((line) => line.replace(/^[A-Za-zÀ-ÿ0-9\s]+:\s*/, '').trim())
    .filter(Boolean)
    .join(' ');

  if (!normalizedInput) {
    return { measures: [], invalidChords: [] };
  }

  // Split around [Section] markers while keeping them as tokens
  const segments = normalizedInput
    .split(/(\[[^\]]+\])/)
    .map((s) => s.trim())
    .filter(Boolean);

  const symbols = segments
    .filter((segment) => !segment.startsWith('['))
    .flatMap((segment) => parseChordSpecs(segment.replace(/\|/g, ' ')))
    .map((spec) => spec.symbol);
  const dorian = isDorianProgression(symbols, key);

  let pendingSection: string | undefined;
  let previousChord = '';

  const pushMeasure = (chord: string, scale?: string) => {
    measures.push({
      chord,
      scale,
      ...(pendingSection ? { section: pendingSection } : {}),
    });
    pendingSection = undefined;
  };

  for (const segment of segments) {
    const secMatch = /^\[([^\]]+)\]$/.exec(segment);
    if (secMatch) {
      pendingSection = secMatch[1].trim();
      continue;
    }

    let rawBars: string[];
    if (segment.includes('|')) {
      rawBars = segment
        .split(/\|\|?/)
        .map((b) => b.trim())
        .filter(Boolean);
    } else {
      rawBars = segment.split(/\s+/).filter(Boolean);
    }

    for (const bar of rawBars) {
      if (bar === '%' || bar === '/') {
        if (previousChord) {
          const specs = parseChordSpecs(previousChord);
          const scales = specs
            .map((s) => inferScaleForChord(s.symbol, key, dorian))
            .filter((s): s is string => Boolean(s));
          pushMeasure(previousChord, scales.length > 0 ? scales.join(' | ') : undefined);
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

        const inferred = inferScaleForChord(spec.symbol, key, dorian);
        if (inferred) {
          barScales.push(inferred);
        }
      }

      if (barChords.length > 0) {
        const chordStr = barChords.join(' ');
        previousChord = chordStr;
        pushMeasure(
          chordStr,
          barScales.length === barChords.length ? barScales.join(' | ') : undefined,
        );
      }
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
  const style: BackingStyle = options.style ?? 'pop_rock';
  const styleInfo = getBackingStyleInfo(style);
  const time = options.time ?? styleInfo.defaultTime;
  const tempoDefault = options.tempo ?? styleInfo.defaultTempo;
  const tempoMin = Math.min(tempoDefault, Math.max(40, Math.round(tempoDefault * 0.65)));
  const tempoMax = Math.max(tempoDefault, Math.min(220, Math.round(tempoDefault * 1.45)));
  const comp: CompInstrument =
    options.comp ?? (style === 'metronome_only' ? 'none' : styleInfo.defaultComp);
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
  );

  if (options.countIn !== undefined) {
    lines.push(`  count_in: ${options.countIn}`);
  }
  if (options.fills !== undefined) {
    lines.push(`  fills: ${options.fills}`);
  }

  lines.push(``, `measures:`);

  for (const m of parsed.measures) {
    const chordNeedsQuote = /[\s():#]/.test(m.chord);
    const chordVal = chordNeedsQuote ? yamlQuote(m.chord) : m.chord;
    const fields: string[] = [];
    if (m.section) {
      fields.push(`section: ${yamlQuote(m.section)}`);
    }
    fields.push(`chord: ${chordVal}`);
    if (m.scale) {
      const scaleVal = m.scale.includes('|') ? yamlQuote(m.scale) : m.scale;
      fields.push(`scale: ${scaleVal}`);
    }
    lines.push(`  - { ${fields.join(', ')} }`);
  }

  return {
    yaml: `${lines.join('\n')}\n`,
    measures: parsed.measures,
    invalidChords: parsed.invalidChords,
  };
}
