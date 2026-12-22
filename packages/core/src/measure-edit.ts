import { Document, isMap, isSeq, parseDocument, type YAMLMap } from 'yaml';

/** Raised when a measure edit cannot be applied; the message says what to fix. */
export class MeasureEditError extends Error {}

/** Reads a list of measures written as a bare YAML list or under a `measures` key. */
function readMeasureList(measuresYaml: string): Record<string, unknown>[] {
  const doc = parseDocument(measuresYaml);
  if (doc.errors.length > 0) {
    throw new MeasureEditError(`Invalid YAML: ${doc.errors[0].message}`);
  }
  const root: unknown = doc.toJS();
  const list = Array.isArray(root) ? root : (root as { measures?: unknown } | null)?.measures;
  if (
    !Array.isArray(list) ||
    !list.every((m) => typeof m === 'object' && m !== null && !Array.isArray(m))
  ) {
    throw new MeasureEditError('Expected a YAML list of measures.');
  }
  return list as Record<string, unknown>[];
}

function renderMeasure(measure: Record<string, unknown>, column: number, flow: boolean): string {
  const doc = new Document(measure);
  if (flow) (doc.contents as unknown as YAMLMap).flow = true;
  const text = doc.toString({
    lineWidth: 0,
    defaultStringType: 'QUOTE_DOUBLE',
    defaultKeyType: 'PLAIN',
  });
  const lines = text.trimEnd().split('\n');
  // Flow maps stay on one line whatever their length
  return flow
    ? lines.map((line) => line.trim()).join(' ')
    : lines.join(`\n${' '.repeat(column)}`);
}

/**
 * Replaces measures `start..end` (0-based, inclusive) in the source text. Everything outside
 * them, including comments and formatting, is kept exactly as it was.
 */
export function replaceMeasures(
  yamlText: string,
  start: number,
  end: number,
  measuresYaml: string,
): string {
  const root = parseDocument(yamlText).contents;
  const seq = isMap(root) ? root.get('measures', true) : undefined;
  if (!isSeq(seq) || start < 0 || end < start || end >= seq.items.length) {
    throw new MeasureEditError(`Measures ${start + 1}-${end + 1} do not exist in this study.`);
  }

  const measures = readMeasureList(measuresYaml);
  const expected = end - start + 1;
  if (measures.length !== expected) {
    throw new MeasureEditError(`Expected exactly ${expected} measure(s), got ${measures.length}.`);
  }

  let result = yamlText;
  // Last to first, so the ranges of earlier measures stay valid
  for (let i = end; i >= start; i--) {
    const item = seq.items[i];
    if (!isMap(item) || !item.range) {
      throw new MeasureEditError(`Measure ${i + 1} is not a YAML map.`);
    }
    const [from, to] = item.range;
    const column = from - (yamlText.lastIndexOf('\n', from - 1) + 1);
    const trailing = /\s*$/.exec(yamlText.slice(from, to))?.[0] ?? '';
    const rendered = renderMeasure(measures[i - start], column, Boolean(item.flow || seq.flow));
    result = result.slice(0, from) + rendered + trailing + result.slice(to);
  }
  return yamlText.includes('\r\n') ? result.replace(/\r?\n/g, '\r\n') : result;
}
