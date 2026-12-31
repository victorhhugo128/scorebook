import { isMap, isNode, isScalar, parseDocument } from 'yaml';
import type { RecordingInfo } from './types.js';

/** What the player notes down about a song, apart from its music. */
export type SongField = 'artist' | 'status' | 'learned';

/** Where what is written in a node ends, without the line breaks that come after a block. */
function endOf(yamlText: string, node: unknown): number | undefined {
  const range = isNode(node) ? node.range : undefined;
  return range ? range[0] + yamlText.slice(range[0], range[1]).trimEnd().length : undefined;
}

/**
 * Writes a field at the top of the file, or takes it out when the value is null. The rest of the
 * text, comments included, is kept exactly as it was.
 */
export function setSongField(yamlText: string, field: SongField, value: string | null): string {
  const root = parseDocument(yamlText).contents;
  if (!isMap(root) || root.flow) return yamlText;
  const eol = yamlText.includes('\r\n') ? '\r\n' : '\n';
  const line = value === null ? '' : `${field}: ${JSON.stringify(value)}${eol}`;
  const linesOf = (key: string): [start: number, end: number] | null => {
    const pair = root.items.find((item) => isScalar(item.key) && item.key.value === key);
    const start = isScalar(pair?.key) ? pair.key.range?.[0] : undefined;
    if (start === undefined) return null;
    const newline = yamlText.indexOf('\n', endOf(yamlText, pair?.value) ?? start);
    return [start, newline < 0 ? yamlText.length : newline + 1];
  };

  const current = linesOf(field);
  if (current) return yamlText.slice(0, current[0]) + line + yamlText.slice(current[1]);
  // Next to the title, which every file has
  const at = linesOf('title')?.[1] ?? 0;
  const before = yamlText.slice(0, at);
  // The last line of the file may not have an end
  const gap = line && before && !before.endsWith('\n') ? eol : '';
  return before + gap + line + yamlText.slice(at);
}

/** Which measure of the recording a measure of the tab was played in, both 0-based. */
export function recordedMeasure(recording: Pick<RecordingInfo, 'skip'>, index: number): number {
  let recorded = index;
  for (const skipped of [...new Set(recording.skip)].sort((a, b) => a - b)) {
    if (skipped - 1 > recorded) break;
    recorded++;
  }
  return recorded;
}

/** Writes which measures of the recording, from 1, are not in the tab. */
export function setRecordingSkip(yamlText: string, skip: readonly number[]): string {
  const root = parseDocument(yamlText).contents;
  const recording = isMap(root) ? root.get('recording', true) : undefined;
  if (!isMap(recording)) return yamlText;
  const list = `[${skip.join(', ')}]`;
  const current = recording.items.find((item) => isScalar(item.key) && item.key.value === 'skip');
  const to = endOf(yamlText, current?.value);
  if (isScalar(current?.key) && current.key.range && to !== undefined) {
    // On the line of the name, as a list with a line for each one may have no indent to keep
    return `${yamlText.slice(0, current.key.range[1])}: ${list}${yamlText.slice(to)}`;
  }
  // Next to the file name, which every recording has
  const file = recording.items.find((item) => isScalar(item.key) && item.key.value === 'file');
  if (!isScalar(file?.key) || !isScalar(file.value) || !file.key.range || !file.value.range) {
    return yamlText;
  }
  const [from] = file.key.range;
  if (recording.flow) {
    const [, to] = file.value.range;
    return `${yamlText.slice(0, to)}, skip: ${list}${yamlText.slice(to)}`;
  }
  const indent = ' '.repeat(from - (yamlText.lastIndexOf('\n', from - 1) + 1));
  const eol = yamlText.includes('\r\n') ? '\r\n' : '\n';
  return `${yamlText.slice(0, from)}skip: ${list}${eol}${indent}${yamlText.slice(from)}`;
}
