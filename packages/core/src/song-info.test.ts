import { describe, expect, it } from 'vitest';
import { setSongField } from './song-info.js';
import { validateEpartYaml } from './validator.js';

const SONG = [
  '# minha música',
  'title: "Fica" # nome',
  'status: learning',
  'tempo: { default: 100 }',
  'measures:',
  '  - notes: "r/1"',
  '',
].join('\n');

describe('song info', () => {
  it('changes, adds and removes fields without touching the rest', () => {
    const ready = setSongField(SONG, 'status', 'ready');
    expect(ready).toBe(SONG.replace('status: learning', 'status: "ready"'));
    const full = setSongField(setSongField(ready, 'learned', '2026-12-22'), 'artist', 'A "Banda"');
    expect(validateEpartYaml(full).document).toMatchObject({
      status: 'ready',
      learned: '2026-12-22',
      artist: 'A "Banda"',
    });
    expect(setSongField(setSongField(full, 'learned', null), 'artist', null)).toBe(ready);
  });

  it('keeps Windows line endings', () => {
    const windows = setSongField(SONG.replace(/\n/g, '\r\n'), 'artist', 'X');
    expect(windows.replace(/\r\n/g, '')).not.toContain('\n');
  });

  it('rejects unknown statuses, dates and recordings outside the folder', () => {
    for (const extra of ['status: done', 'learned: ontem', 'recording: { file: ../x.wav, bpm: 90, offset: 0 }']) {
      expect(validateEpartYaml(`${extra}\n${SONG.replace('status: learning\n', '')}`).valid).toBe(false);
    }
  });
});
