import { Document, isMap, isNode, isSeq, parseDocument, visit, type YAMLMap } from 'yaml';

/** Raised when a measure edit cannot be applied; the message says what to fix. */
export class MeasureEditError extends Error {}

/** Reads a list of measures written as a bare YAML list or under a `measures` key. */
function readMeasureList(measuresYaml: string): Record<string, unknown>[] {
  const doc = parseDocument(measuresYaml);
  if (doc.errors.length > 0) {
    throw new MeasureEditError(`Invalid YAML: ${doc.errors[0].message}`);
  }
  let root: unknown;
  try {
    root = doc.toJS();
  } catch (error) {
    // An alias without its anchor, such as text that begins with an asterisk
    throw new MeasureEditError(`Invalid YAML: ${(error as Error).message}`);
  }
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

type Measure = Record<string, unknown>;

/**
 * Some measures (0-based) are about to be written again or taken out, and their anchors go with
 * them. Writes the value in place of each alias that leads to one of them, and of each of these
 * measures that is itself an alias, so that everything else goes on reading as it did.
 */
function inlineAliases(yamlText: string, indices: Iterable<number>): string {
  // Hardly any file has anchors
  if (!yamlText.includes('&')) return yamlText;
  const doc = parseDocument(yamlText);
  const root = doc.contents;
  const seq = isMap(root) ? root.get('measures', true) : undefined;
  if (!isSeq(seq)) return yamlText;
  const touched = [...indices].flatMap((index) => {
    const item = seq.items[index];
    return isNode(item) && item.range ? [{ item, from: item.range[0], to: item.range[1] }] : [];
  });
  const isTouched = (at: number) => touched.some(({ from, to }) => at >= from && at < to);

  const found: Array<{ from: number; to: number; value: unknown }> = [];
  visit(doc, {
    Alias: (_key, alias) => {
      const source = alias.resolve(doc);
      if (!alias.range || !source?.range) return;
      const isMeasure = touched.some(({ item }) => item === alias);
      if (!isMeasure && (isTouched(alias.range[0]) || !isTouched(source.range[0]))) return;
      found.push({ from: alias.range[0], to: alias.range[1], value: source.toJS(doc) });
    },
  });
  // Last to first, so the ranges of the earlier ones stay valid. JSON is YAML on a single line
  return found.reduceRight(
    (text, { from, to, value }) => text.slice(0, from) + JSON.stringify(value) + text.slice(to),
    yamlText,
  );
}

/**
 * Rewrites some measures (0-based) in the source text, reading it only once. Everything outside
 * them, including comments and formatting, is kept exactly as it was.
 */
export function updateMeasures(
  source: string,
  changes: ReadonlyMap<number, (measure: Measure) => Measure>,
): string {
  const yamlText = inlineAliases(source, changes.keys());
  const doc = parseDocument(yamlText);
  const root = doc.contents;
  const seq = isMap(root) ? root.get('measures', true) : undefined;

  let result = yamlText;
  // Last to first, so the ranges of earlier measures stay valid
  for (const index of [...changes.keys()].sort((a, b) => b - a)) {
    const item = isSeq(seq) ? seq.items[index] : undefined;
    if (!isSeq(seq) || item === undefined) {
      throw new MeasureEditError(`Measure ${index + 1} does not exist in this study.`);
    }
    if (!isMap(item) || !item.range) {
      throw new MeasureEditError(`Measure ${index + 1} is not a YAML map.`);
    }
    const [from, to] = item.range;
    const column = from - (yamlText.lastIndexOf('\n', from - 1) + 1);
    const trailing = /\s*$/.exec(yamlText.slice(from, to))?.[0] ?? '';
    const measure = changes.get(index)!(item.toJS(doc) as Measure);
    const rendered = renderMeasure(measure, column, Boolean(item.flow || seq.flow));
    result = result.slice(0, from) + rendered + trailing + result.slice(to);
  }
  return yamlText.includes('\r\n') ? result.replace(/\r?\n/g, '\r\n') : result;
}

/**
 * Takes measures (0-based) out of the source text. The lines of the others, and all comments that
 * are not inside the ones taken out, are kept.
 */
export function deleteMeasures(source: string, indices: readonly number[]): string {
  const yamlText = inlineAliases(source, indices);
  const doc = parseDocument(yamlText);
  const root = doc.contents;
  const seq = isMap(root) ? root.get('measures', true) : undefined;
  if (!isSeq(seq)) throw new MeasureEditError('This study has no list of measures.');

  const order = [...new Set(indices)].sort((a, b) => b - a);
  const missing = order.find((index) => seq.items[index] === undefined);
  if (missing !== undefined) {
    throw new MeasureEditError(`Measure ${missing + 1} does not exist in this study.`);
  }
  if (seq.flow) {
    // On a single line there are commas in between, so the list is written again
    for (const index of order) seq.items.splice(index, 1);
    const text = doc.toString({ lineWidth: 0 });
    return yamlText.includes('\r\n') ? text.replace(/\r?\n/g, '\r\n') : text;
  }

  let result = yamlText;
  // Last to first, so the ranges of earlier measures stay valid
  for (const index of order) {
    const item = seq.items[index];
    if (!isMap(item) || !item.range) {
      throw new MeasureEditError(`Measure ${index + 1} is not a YAML map.`);
    }
    const dash = yamlText.lastIndexOf('-', item.range[0] - 1);
    const from = yamlText.lastIndexOf('\n', dash) + 1;
    const end = yamlText.slice(0, item.range[1]).trimEnd().length;
    const newline = yamlText.indexOf('\n', end);
    result = result.slice(0, from) + (newline < 0 ? '' : result.slice(newline + 1));
  }
  return result;
}

/** Replaces measures `start..end` (0-based, inclusive) with the ones of a YAML list. */
export function replaceMeasures(
  yamlText: string,
  start: number,
  end: number,
  measuresYaml: string,
): string {
  if (start < 0 || end < start) {
    throw new MeasureEditError(`Measures ${start + 1}-${end + 1} do not exist in this study.`);
  }
  const measures = readMeasureList(measuresYaml);
  const expected = end - start + 1;
  if (measures.length !== expected) {
    throw new MeasureEditError(`Expected exactly ${expected} measure(s), got ${measures.length}.`);
  }
  return updateMeasures(yamlText, new Map(measures.map((measure, i) => [start + i, () => measure])));
}
