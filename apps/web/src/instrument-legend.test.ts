import { validateEpartYaml } from '@epart/core';
import { describe, expect, it } from 'vitest';
import { rolesInPiece } from './instrument-legend';

const read = (measures: string) =>
  validateEpartYaml(`title: "Teste"
mode: study
instrument: bass_4_eadg
time: 4/4
tempo: { default: 100, min: 40, max: 240 }
measures:
${measures}`).document!;

const onNeck = (measures: string) =>
  rolesInPiece(read(measures), (chord) => chord.fretboardMap.map(({ role }) => role));

describe('roles in the legend of the instrument', () => {
  it('are none when the piece has no chords', () => {
    expect(onNeck('  - { notes: "D2/1@A5" }\n')).toEqual([]);
  });

  it('are the ones of any chord of the piece, always in the same order', () => {
    const triad = '  - { chord: "C", notes: "C2/1@A3" }\n';
    const seventh = '  - { chord: "G7", notes: "G1/1@E3" }\n';
    expect(onNeck(triad)).not.toContain('seventh');
    expect(onNeck(triad + seventh)).toEqual(['root', 'third', 'fifth', 'seventh', 'scale']);
  });

  it('follow what the instrument was asked to show', () => {
    const roots = rolesInPiece(read('  - { chord: "G7", notes: "G1/1@E3" }\n'), (chord) =>
      chord.fretboardMap.map(({ role }) => role).filter((role) => role === 'root'),
    );
    expect(roots).toEqual(['root']);
  });
});
