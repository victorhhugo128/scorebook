import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { validateEpartYaml, type InstrumentId } from '@epart/core';
import { readTranscribeRequest, uniqueSongName } from '../vite-plugin-recordings';
import {
  beatsBetween,
  boostFor,
  firstSound,
  formatClock,
  mixDown,
  moveView,
  peaksOf,
  zoomView,
} from './recording-preview';
import { detectTempo, findAttacks } from './recording-tempo';
import { countByStatus, filePath, formatDay, isSong, leftOutNotice, today } from './repertoire';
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

  it('tells what was left out of a transcription, and what to do about it', () => {
    const notice = (tooLow: number, tooHigh: number, instrument: InstrumentId = 'bass_4_eadg') =>
      leftOutNotice({ title: 'Fica', instrument, tooLow, tooHigh });
    expect(notice(0, 0)).toBeNull();
    expect(notice(12, 0)).toBe(
      '“Fica”: 12 notas ficaram de fora, graves demais para Baixo 4 cordas. ' +
        'Se você tocou com 5 cordas, transcreva de novo e escolha esse baixo.',
    );
    expect(notice(0, 1)).toBe('“Fica”: 1 nota ficou de fora, aguda demais para Baixo 4 cordas.');
    expect(notice(2, 1)).toContain('3 notas ficaram de fora, graves ou agudas demais');
    expect(notice(1, 0, 'bass_5_beadg')).not.toContain('transcreva de novo');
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
    expect(read({ frets: '4-9' }).frets).toEqual([4, 9]);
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
    { frets: '9-4' },
    { frets: 'todas' },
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

  it('brings recordings to one level, but not the noise of an empty one', () => {
    expect(boostFor(0.0177) * 0.0177).toBeCloseTo(0.6);
    expect(boostFor(0.9) * 0.9).toBeCloseTo(0.6);
    expect(boostFor(0.0001)).toBe(40);
    expect(boostFor(0)).toBe(1);
  });

  it('joins the channels, as the bass may be on only one', () => {
    const joined = mixDown([Float32Array.of(0, 0), Float32Array.of(1, -0.5)]);
    expect([...joined]).toEqual([0.5, -0.25]);
  });

  it('zooms around a spot and moves, always within the recording', () => {
    const view = { from: 40, length: 8 };
    // A quarter of the way, at 42 s, stays a quarter of the way
    expect(zoomView(view, 0.5, 0.25, 100)).toEqual({ from: 41, length: 4 });
    expect(zoomView(view, 2, 0.25, 100)).toEqual({ from: 38, length: 16 });
    expect(zoomView(view, 100, 0.25, 100)).toEqual({ from: 0, length: 100 });
    expect(zoomView(view, 0.01, 0.5, 100)).toEqual({ from: 43, length: 2 });
    expect(zoomView({ from: 0, length: 1.5 }, 0.5, 0.5, 1.5)).toEqual({ from: 0, length: 1.5 });
    expect(moveView(view, 97, 100)).toEqual({ from: 92, length: 8 });
    expect(moveView(view, -5, 100)).toEqual({ from: 0, length: 8 });
  });

  it('writes the time as a player does', () => {
    expect([0, 4.79, 64.8, 599.99].map(formatClock)).toEqual(['0:00,0', '0:04,7', '1:04,8', '9:59,9']);
  });

  it('draws the loudest sample of each slice', () => {
    expect(peaksOf(Float32Array.of(0, -0.5, 0.25, 0), 2)).toEqual([0.5, 0.25]);
  });

  it('puts the clicks on the beats, with an accent on the first of each measure', () => {
    const grid = { bpm: 120, offset: 1, beatsPerMeasure: 3 };
    expect(beatsBetween(grid, 0, 2.6)).toEqual([
      { index: 0, time: 1, accent: true },
      { index: 1, time: 1.5, accent: false },
      { index: 2, time: 2, accent: false },
      { index: 3, time: 2.5, accent: true },
    ]);
    // Stretches that touch neither repeat nor lose a beat
    const parts = [0, 1, 1.5, 1.7, 2.5, 4].map((from, i, all) => beatsBetween(grid, from, all[i + 1] ?? from));
    expect(parts.flat()).toEqual(beatsBetween(grid, 0, 4));
  });
});

describe('tempo of a recording', () => {
  const RATE = 8000;
  const FUNK = [0, 0.75, 1, 1.75, 2.5, 2.75, 3.25, 3.75];
  /** Uneven as a hand is, but the same every time. */
  const sway = (i: number) => 0.01 * Math.sin(i * 2.4);

  /** Plucks at these quarters of each 4/4 measure: a bright instant over a low note that rings. */
  function pluck(quarters: number[], bpm: number, seconds: number): Float32Array {
    const sound = new Float32Array(seconds * RATE);
    const quarter = 60 / bpm;
    let index = 0;
    for (let measure = 0; (measure + 1) * 4 * quarter < seconds - 1; measure++) {
      for (const at of quarters) {
        const begin = Math.round((0.7 + (measure * 4 + at) * quarter + sway(index++)) * RATE);
        for (let i = 0; i < 0.3 * RATE && begin + i < sound.length; i++) {
          const t = i / RATE;
          sound[begin + i] +=
            0.5 * Math.sin(2 * Math.PI * 60 * t) * Math.exp(-6 * t) +
            0.3 * Math.sin(2 * Math.PI * 2100 * t) * Math.exp(-80 * t);
        }
      }
    }
    return sound;
  }
  const tempoOf = (sound: Float32Array) => detectTempo(findAttacks(sound, RATE));

  it('finds when each note is plucked', () => {
    const attacks = findAttacks(pluck([0, 1.5, 3], 120, 6), RATE);
    const expected = [0.7, 1.45, 2.2, 2.7, 3.45, 4.2];
    expect(attacks).toHaveLength(expected.length);
    attacks.forEach(({ time }, i) => expect(Math.abs(time - expected[i])).toBeLessThan(0.02));
  });

  it.each([92, 104, 120, 137])('hears %i BPM', (bpm) => {
    expect(tempoOf(pluck(FUNK, bpm, 40))).toBe(bpm);
  });

  it('hears a quiet recording with a loud bump in it', () => {
    const sound = pluck(FUNK, 104, 40).map((v) => v * 0.02);
    for (let i = 0; i < 100; i++) sound[20 * RATE + i] = i % 2 ? 0.9 : -0.9;
    expect(tempoOf(sound)).toBe(104);
  });

  it('keeps a tempo that is not a whole number', () => {
    expect(tempoOf(pluck(FUNK, 110.5, 60))).toBeCloseTo(110.5, 1);
  });

  it('keeps a small difference that adds up along the recording', () => {
    const bpm = tempoOf(pluck(FUNK, 138.1, 170))!;
    expect(Math.abs(bpm - 138.1)).toBeLessThan(0.02);
    expect(tempoOf(pluck(FUNK, 138, 170))).toBe(138);
  });

  it('does not guess without a steady beat, or with too little sound', () => {
    const loose = Array.from({ length: 80 }, (_, i) => ({
      time: i * 0.5 + 0.24 * Math.sin(i * i),
      strength: 10,
    }));
    expect(detectTempo(loose)).toBeNull();
    expect(tempoOf(pluck(FUNK, 120, 5))).toBeNull();
    expect(tempoOf(new Float32Array(20 * RATE))).toBeNull();
  });
});
