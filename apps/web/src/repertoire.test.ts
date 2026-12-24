import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { validateEpartYaml } from '@epart/core';
import { readTranscribeRequest, uniqueSongName } from '../vite-plugin-recordings';
import { clickTimes, firstSound, peaksOf } from './recording-preview';
import { countByStatus, filePath, formatDay, isSong, today } from './repertoire';
import type { StudyEntry } from './types/studies';

describe('repertoire', () => {
  it('tells the songs from the studies and where their files are', () => {
    expect(isSong({ id: 'repertorio/fica' })).toBe(true);
    expect(isSong({ id: 'fica' })).toBe(false);
    expect(filePath('repertorio/fica.epart.yaml')).toBe('data/repertoire/fica.epart.yaml');
    expect(filePath('jazz/fica.epart.yaml')).toBe('data/studies/jazz/fica.epart.yaml');
  });

  it('counts a song without a status, or with errors, as being learned', () => {
    const song = (extra: string) =>
      ({
        validation: validateEpartYaml(
          `title: T\ninstrument: bass_4_eadg\ntime: 4/4\n${extra}measures:\n  - { notes: "C2/1" }\n`,
        ),
      }) as StudyEntry;
    const songs = [song('status: ready\n'), song('status: review\n'), song(''), song('status: x\n')];
    expect(countByStatus(songs)).toEqual({ learning: 2, ready: 1, review: 1 });
  });

  it('writes dates in the time zone of the player', () => {
    expect(today(new Date(2026, 0, 5, 23, 30))).toBe('2026-01-05');
    expect(formatDay('2026-01-05')).toBe('05/01/2026');
  });
});

describe('transcription request', () => {
  const valid = {
    title: ' Fica ',
    artist: '',
    instrument: 'bass_4_eadg',
    time: '4/4',
    bpm: '120',
    offset: '0',
  };
  const read = (changes: Record<string, string> = {}) =>
    readTranscribeRequest(new URLSearchParams({ ...valid, ...changes }));

  it('reads the form', () => {
    expect(read()).toEqual({
      title: 'Fica',
      artist: undefined,
      instrument: 'bass_4_eadg',
      time: '4/4',
      bpm: 120,
      offset: 0,
    });
  });

  it.each<Record<string, string>>([
    { title: ' ' },
    { instrument: 'piano_88' },
    { instrument: 'nenhum' },
    { time: '4/3' },
    { bpm: '' },
    { bpm: 'NaN' },
    { bpm: '900' },
    { offset: '' },
    { offset: '-1' },
  ])('refuses %o', (changes) => {
    expect(() => read(changes)).toThrow();
  });

  describe('file name', () => {
    let dir = '';
    beforeEach(() => {
      dir = fs.mkdtempSync(path.join(os.tmpdir(), 'epart-test-'));
    });
    afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

    it('never reuses the name of a song or of a recording left behind', () => {
      expect(uniqueSongName(dir, 'Fica')).toBe('fica');
      fs.writeFileSync(path.join(dir, 'fica.epart.yaml'), '');
      fs.writeFileSync(path.join(dir, 'fica-2.wav'), '');
      expect(uniqueSongName(dir, 'Fica')).toBe('fica-3');
      expect(uniqueSongName(dir, '../../fora')).not.toMatch(/[\\/.]/);
    });
  });
});

describe('recording preview', () => {
  it('finds the first note after the noise and after a short click', () => {
    const rate = 1000;
    const sound = Float32Array.from({ length: 3000 }, (_, i) => {
      if (i === 400) return 0.5;
      return i < 1200 ? 0.01 * Math.sin(i) : 0.8 * Math.sin(i / 2);
    });
    expect(firstSound(sound, rate)).toBeCloseTo(1.2, 1);
    expect(firstSound(new Float32Array(500), rate)).toBe(0);
  });

  it('does not skip a soft beginning because of a bump later on', () => {
    const rate = 1000;
    const sound = Float32Array.from({ length: 20000 }, (_, i) => {
      if (i > 9000 && i < 9060) return Math.sin(i);
      if (i < 3000) return 0.0005 * Math.sin(i);
      return (i < 5000 ? 0.03 : 0.08) * Math.sin(i / 2);
    });
    expect(firstSound(sound, rate)).toBeCloseTo(3, 1);
  });

  it('draws the loudest sample of each slice', () => {
    expect(peaksOf(Float32Array.of(0, -0.5, 0.25, 0), 2)).toEqual([0.5, 0.25]);
  });

  it('puts the clicks on the beats, with an accent on the first of each measure', () => {
    expect(clickTimes(120, 1, 3, 2.6)).toEqual([
      { time: 1, accent: true },
      { time: 1.5, accent: false },
      { time: 2, accent: false },
      { time: 2.5, accent: true },
    ]);
  });
});
