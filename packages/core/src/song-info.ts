import { isMap, isScalar, parseDocument } from 'yaml';

/** What the player notes down about a song, apart from its music. */
export type SongField = 'artist' | 'status' | 'learned';

/**
 * Writes a field at the top of the file, or takes it out when the value is null. The rest of the
 * text, comments included, is kept exactly as it was.
 */
export function setSongField(yamlText: string, field: SongField, value: string | null): string {
  const root = parseDocument(yamlText).contents;
  if (!isMap(root) || root.flow) return yamlText;
  const eol = yamlText.includes('\r\n') ? '\r\n' : '\n';
  const line = value === null ? '' : `${field}: ${JSON.stringify(value)}${eol}`;
  const lineOf = (key: string): [start: number, end: number] | null => {
    const pair = root.items.find((item) => isScalar(item.key) && item.key.value === key);
    const start = isScalar(pair?.key) ? pair.key.range?.[0] : undefined;
    if (start === undefined) return null;
    const newline = yamlText.indexOf('\n', start);
    return [start, newline < 0 ? yamlText.length : newline + 1];
  };

  const current = lineOf(field);
  if (current) return yamlText.slice(0, current[0]) + line + yamlText.slice(current[1]);
  // Next to the title, which every file has
  const at = lineOf('title')?.[1] ?? 0;
  return yamlText.slice(0, at) + line + yamlText.slice(at);
}
