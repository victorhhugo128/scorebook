import { getBackingStyleInfo } from '../backing-styles.js';
import { inferProgressionScales } from '../chord-scales.js';
import { parseChordSpecs, resolveChord } from '../harmony.js';
import type { BackingStyle, CompInstrument, CompVoicing, InstrumentId } from '../types.js';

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
  voicing?: CompVoicing;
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

  // Split around [Section] markers while keeping them as tokens. Lines are read one by one,
  // because the end of a line also ends its measure
  const segments = input
    .split(/\r?\n/)
    .map((line) => line.replace(/^[A-Za-zÀ-ÿ0-9\s]+:\s*/, ''))
    .flatMap((line) => line.split(/(\[[^\]]+\])/))
    .map((s) => s.trim())
    .filter(Boolean);

  let pendingSection: string | undefined;
  let previousChord = '';
  let previousSymbol = '';

  const pushMeasure = (chord: string) => {
    measures.push({
      chord,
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
          pushMeasure(previousChord);
        }
        continue;
      }

      const specs = parseChordSpecs(bar);
      if (specs.length === 0) continue;

      const barChords: string[] = [];

      for (const spec of specs) {
        const isRepeat = spec.symbol === '%' || spec.symbol === '/';
        if (isRepeat && barChords.length > 0) {
          barChords.push(barChords[barChords.length - 1]);
          continue;
        }
        // Coming from the measure before, only the chord is repeated, not how long it lasted
        const symbol = isRepeat ? previousSymbol : spec.symbol;
        if (!symbol) continue;

        const resolved = resolveChord(symbol);
        if (!resolved.valid) {
          invalidChords.push(symbol);
        }
        barChords.push(spec.explicitBeats !== null ? `${symbol}(${spec.explicitBeats})` : symbol);
        previousSymbol = symbol;
      }

      if (barChords.length > 0) {
        const chordStr = barChords.join(' ');
        previousChord = chordStr;
        pushMeasure(chordStr);
      }
    }
  }

  const symbols = measures.map((m) => parseChordSpecs(m.chord).map((spec) => spec.symbol));
  const scales = inferProgressionScales(symbols.flat(), key);
  measures.forEach((measure, idx) => {
    const own = scales.splice(0, symbols[idx].length);
    if (own.every(Boolean)) measure.scale = own.join(' | ');
  });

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
    ...(options.voicing && options.voicing !== 'auto' ? [`  voicing: ${options.voicing}`] : []),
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
