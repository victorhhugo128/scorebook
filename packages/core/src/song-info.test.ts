import { describe, expect, it } from 'vitest';
import { recordedMeasure, setRecordingSkip, setSongField } from './song-info.js';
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

  it('knows where each measure was recorded when some were taken out', () => {
    const at = (skip?: number[]) => [0, 1, 2, 3].map((index) => recordedMeasure({ skip }, index));
    expect(at()).toEqual([0, 1, 2, 3]);
    expect(at([1])).toEqual([1, 2, 3, 4]);
    expect(at([4, 3])).toEqual([0, 1, 4, 5]);
    expect(at([2, 4])).toEqual([0, 2, 4, 5]);
  });

  it('writes the measures that were taken out of a recording', () => {
    const block = 'recording:\n  file: a.wav # baixo\n  bpm: 90\n  offset: 0\n';
    const flow = 'recording: { file: a.wav, bpm: 90, offset: 0 }\n';
    for (const recording of [block, flow, block.replace(/\n/g, '\r\n')]) {
      const once = setRecordingSkip(recording + SONG, [3]);
      const twice = setRecordingSkip(once, [3, 4]);
      expect(validateEpartYaml(once).document?.recording).toEqual({ file: 'a.wav', bpm: 90, offset: 0, skip: [3] });
      expect(validateEpartYaml(twice).document?.recording?.skip).toEqual([3, 4]);
      expect(twice.replace(/(, )?skip: \[3, 4\](\r?\n  )?/, '')).toBe(recording + SONG);
    }
    expect(setRecordingSkip(SONG, [1])).toBe(SONG);
  });

  it('rejects unknown statuses, dates and recordings outside the folder', () => {
    for (const extra of ['status: done', 'learned: ontem', 'recording: { file: ../x.wav, bpm: 90, offset: 0 }']) {
      expect(validateEpartYaml(`${extra}\n${SONG.replace('status: learning\n', '')}`).valid).toBe(false);
    }
  });
});
