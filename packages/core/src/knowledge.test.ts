import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { inferProgressionScales } from './chord-scales.js';
import { resolveChord } from './harmony.js';
import type { InstrumentId } from './types.js';
import { validateEpartYaml } from './validator.js';

const KNOWLEDGE = path.resolve(__dirname, '../../../knowledge');
const read = (file: string) => fs.readFileSync(path.join(KNOWLEDGE, file), 'utf-8');

function check(instrument: InstrumentId, voices: string): string[] {
  const { errors, warnings } = validateEpartYaml(
    `title: T\nmode: study\ninstrument: ${instrument}\nmeasures:\n  - ${voices}\n`,
  );
  return [...errors, ...warnings].map((issue) => issue.message);
}

// The guides teach the model by example, so every example has to be playable
describe('knowledge base examples', () => {
  it('has only valid whole-measure guitar tokens', () => {
    const text = read('guitar/chords-and-techniques.md');
    const examples = [...text.matchAll(/`([A-G][#b]?\d\/[18]@[^`]+)`/g)].map((m) => m[1]);
    expect(examples.length).toBeGreaterThan(15);
    for (const notes of examples) {
      expect({ notes, issues: check('acoustic_guitar_6', `notes: "${notes}"`) }).toEqual({
        notes,
        issues: [],
      });
    }
  });

  it('has only valid piano examples', () => {
    const examples = [
      ...read('piano/harmony-and-patterns.md').matchAll(/`([A-G][#b]?\d\/[^`]*)`/g),
    ].map((m) => m[1]);
    expect(examples.length).toBeGreaterThan(10);
    for (const notes of examples) {
      expect({ notes, issues: check('piano_88', `{ notes: "r/1", left: "${notes}" }`) }).toEqual({
        notes,
        issues: [],
      });
    }
    const sample = /```yaml\n([\s\S]*?)```/.exec(
      read('piano/instrument.md').replace(/\r\n/g, '\n'),
    )![1];
    expect(validateEpartYaml(sample)).toMatchObject({ valid: true, warnings: [] });
  });

  it('has only valid chords in the harmony guide, and tensions that match the engine', () => {
    const text = read('harmony.md');
    const examples = [...text.matchAll(/`([A-G][^`]*)`/g)].map((m) => m[1]);
    expect(examples.length).toBeGreaterThan(20);
    for (const example of examples) {
      for (const chord of example.split(' ')) {
        expect(resolveChord(chord).valid, `${chord} in "${example}"`).toBe(true);
      }
    }
    const scaleOf = (progression: string, key: string) => {
      expect(text).toContain(`\`${progression}\``);
      return inferProgressionScales(progression.split(' '), key)[0];
    };
    expect(scaleOf('G7(13) Cmaj7', 'C')).toBe('G mixolydian');
    expect(scaleOf('G7(b9/b13) Cm7', 'Cm')).toBe('G phrygian dominant');
    expect(scaleOf('G7(#5) Cmaj7', 'C')).toBe('G whole tone');
    expect(scaleOf('Db7(#11) Cmaj7', 'C')).toBe('Db lydian dominant');
  });
});
