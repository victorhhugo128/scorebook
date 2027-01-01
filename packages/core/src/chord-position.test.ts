import { describe, expect, it } from 'vitest';
import {
  buildBackingYamlFromChords,
  describeVoicing,
  validateEpartYaml,
  voiceInPosition,
  type ChordPosition,
  type CompVoicing,
} from './index.js';

const POSITIONS: ChordPosition[] = ['root', 'first', 'second', 'third'];
const names = (symbol: string, position: ChordPosition) =>
  voiceInPosition(symbol, position)
    .map(({ pitch }) => pitch.replace(/\d+$/, ''))
    .join(' ');

describe('position of the chords', () => {
  it('puts the tone of each position at the bottom and the others over it', () => {
    expect(POSITIONS.map((position) => names('C', position))).toEqual([
      'C E G',
      'E G C',
      'G C E',
      // A triad has no 7th
      'C E G',
    ]);
    expect(POSITIONS.map((position) => names('Dm7', position))).toEqual([
      'D F A C',
      'F A C D',
      'A C D F',
      'C D F A',
    ]);
    expect(names('C6', 'third')).toBe('A C E G');
    expect(names('Csus4', 'first')).toBe('F G C');
    expect(names('Bm7b5', 'second')).toBe('F A B D');
  });

  it('keeps the tone of the position when a chord has more than four notes', () => {
    // The position chosen by the app leaves the root of these to the bass
    expect(names('G13', 'root')).toBe('G B F E');
    expect(names('C7(b9)', 'root')).toBe('C E Bb Db');
    expect(names('C9', 'second')).toBe('G Bb D E');
    for (const symbol of ['G13', 'C9', 'C7(b9)', 'C11', 'Cmaj13#11', 'C7(#9)']) {
      for (const position of POSITIONS) {
        const voicing = voiceInPosition(symbol, position);
        expect(voicing, `${symbol} ${position}`).toHaveLength(4);
        expect(describeVoicing(symbol, voicing)?.position, `${symbol} ${position}`).toBe(position);
      }
    }
  });

  it('leaves a written bass to the bass', () => {
    expect(names('C/E', 'root')).toBe('C E G');
    expect(names('Dm7/G', 'first')).toBe('F A C D');
  });

  it('stays around the middle of the keyboard in every key', () => {
    for (const root of ['C', 'Db', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B']) {
      for (const quality of ['', 'm', '7', 'maj7', 'm7b5', 'dim7', '9', '13']) {
        for (const position of POSITIONS) {
          const midis = voiceInPosition(`${root}${quality}`, position).map(({ midi }) => midi);
          expect(midis[0]).toBeGreaterThanOrEqual(45);
          expect(midis.at(-1)).toBeLessThanOrEqual(77);
          const middle = midis.reduce((sum, midi) => sum + midi, 0) / midis.length;
          expect(Math.abs(middle - 57)).toBeLessThanOrEqual(8);
        }
      }
    }
  });

  it('tells the position of what is played, and when the root is left out', () => {
    const notes = (...midis: number[]) => midis.map((midi) => ({ midi, pitch: '' }));
    expect(describeVoicing('F', notes(57, 60, 65))).toEqual({ position: 'first', hasRoot: true });
    expect(describeVoicing('Am', notes(52, 57, 60))).toEqual({ position: 'second', hasRoot: true });
    expect(describeVoicing('G7', notes(53, 55, 59, 62))?.position).toBe('third');
    // E G Bb Db, and the written D under a C
    expect(describeVoicing('C7(b9)', notes(52, 55, 58, 61))).toEqual({
      position: 'first',
      hasRoot: false,
    });
    expect(describeVoicing('C/D', notes(50, 52, 55, 60))?.position).toBeNull();
    expect(describeVoicing('Xyz', notes(50))).toBeNull();
    expect(describeVoicing('C', [])).toBeNull();
  });

  it('is asked for in the file, which without it sounds as before', () => {
    const build = (voicing?: CompVoicing) =>
      buildBackingYamlFromChords('| F | G | C | F |', { key: 'C', voicing }).yaml;
    const positions = (yaml: string) => {
      const { document, errors } = validateEpartYaml(yaml);
      expect(errors).toEqual([]);
      return document!.measures.flatMap(({ chords }) =>
        chords.map((chord) => describeVoicing(chord.symbol, chord.voicing)?.position),
      );
    };

    expect(build('auto')).toBe(build());
    expect(build()).not.toContain('voicing');
    expect(positions(build())).toEqual(['root', 'root', 'second', 'first']);
    expect(positions(build('first'))).toEqual(['first', 'first', 'first', 'first']);
    expect(validateEpartYaml(build('first')).document?.backing.voicing).toBe('first');
    expect(validateEpartYaml(build('first').replace('first', 'fifth')).valid).toBe(false);
  });
});
