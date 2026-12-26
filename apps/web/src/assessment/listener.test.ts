import { describe, expect, it } from 'vitest';
import { simulateBass, type SimulatedNote } from './bass-simulator';
import { NoteListener, type HeardNote } from './listener';

const RANGE = { low: 23, high: 67 };

function listen(samples: Float32Array, rate: number, { block = 1024, gain = 1, startTime = 0 } = {}) {
  const heard: HeardNote[] = [];
  const listener = new NoteListener(rate, { range: RANGE, onNote: (note) => heard.push(note) });
  const loud = samples.map((v) => v * gain);
  for (let i = 0; i < loud.length; i += block) {
    listener.push(loud.subarray(i, i + block), startTime + i / rate);
  }
  listener.flush();
  return { heard: heard.filter((n) => !n.doubtful).sort((a, b) => a.time - b.time), listener };
}

const line = (midis: Array<number | null>, spacing: number, start = 0.5): SimulatedNote[] =>
  midis.map((midi, i) => ({ midi, time: start + i * spacing }));

function expectLine(heard: HeardNote[], notes: SimulatedNote[], withinMs = 15) {
  expect(heard.map((n) => n.midi)).toEqual(notes.map((n) => n.midi));
  heard.forEach((n, i) => {
    expect(Math.abs(n.time - notes[i].time) * 1000).toBeLessThan(withinMs);
  });
}

describe('NoteListener', () => {
  it.each([44100, 48000, 96000])('hears a line from the lowest string to the highest at %s Hz', (rate) => {
    const notes = line([23, 28, 33, 38, 43, 47, 52, 55, 60, 35, 26], 0.4);
    expectLine(listen(simulateBass(notes, rate, 5.2), rate).heard, notes);
  });

  it('hears fast notes, also when the same one is struck again', () => {
    const notes = line([33, 33, 35, 36, 38, 38, 40, 43, 45, 43, 40, 38, 36, 35, 33, 33], 0.125);
    expectLine(listen(simulateBass(notes, 48000, 3), 48000).heard, notes);
  });

  it('gives the same answer whatever the size of the pieces and the volume', () => {
    const notes = line([28, 31, 33, 40, 45], 0.3);
    const sound = simulateBass(notes, 48000, 2.5, { hiss: 0.0001 });
    const reference = listen(sound, 48000).heard;
    expectLine(reference, notes);
    expect(listen(sound, 48000, { block: 128 }).heard).toEqual(reference);
    expectLine(listen(sound, 48000, { gain: 0.05 }).heard, notes);
  });

  it('tells the time on the clock it is given', () => {
    const notes = line([40, 43], 0.5);
    const { heard } = listen(simulateBass(notes, 44100, 2), 44100, { startTime: 100 });
    expect(heard.map((n) => Math.round((n.time - 100) * 10) / 10)).toEqual([0.5, 1]);
  });

  it.each([0.4, 7])('keeps the time after the browser loses %s s of the sound', (lost) => {
    const notes = line([40, 43, 45, 47], 0.5);
    const rate = 48000;
    const sound = simulateBass(notes, rate, 2.6);
    const heard: HeardNote[] = [];
    const listener = new NoteListener(rate, { range: RANGE, onNote: (n) => heard.push(n) });
    // The hole comes after the first two notes, and moves the others
    const cut = rate * 1.4;
    for (let i = 0; i < sound.length; i += 1024) {
      listener.push(sound.subarray(i, i + 1024), i / rate + (i > cut ? lost : 0));
    }
    listener.flush();
    const expected = notes.map((n, i) => ({ ...n, time: n.time + (i > 1 ? lost : 0) }));
    // The third one rings on across the hole
    const after = expected[2].time + 0.05;
    expectLine(heard.filter((n) => !n.doubtful && (n.time < 1.3 || n.time > after)), [
      expected[0],
      expected[1],
      expected[3],
    ]);
  });

  it('hears nothing in silence and in hiss', () => {
    expect(listen(new Float32Array(48000), 48000).heard).toEqual([]);
    expect(listen(simulateBass([], 48000, 2), 48000).heard).toEqual([]);
  });

  it('does not take a long note for several', () => {
    const notes: SimulatedNote[] = [{ time: 0.5, midi: 28, end: 3.5 }, { time: 4, midi: 43 }];
    expectLine(listen(simulateBass(notes, 48000, 5), 48000).heard, notes);
  });

  it('finds no pitch in a dead note', () => {
    const heard: HeardNote[] = [];
    const listener = new NoteListener(48000, { range: RANGE, onNote: (n) => heard.push(n) });
    const notes = line([40, null, 43], 0.4);
    listener.push(simulateBass(notes, 48000, 2), 0);
    listener.flush();
    const dead = heard.find((n) => Math.abs(n.time - 0.9) < 0.03);
    expect(dead).toMatchObject({ midi: null, kind: 'attack' });
  });

  it('hears a hammer-on as a new note without an attack', () => {
    // The string goes on vibrating and only its length changes
    const rate = 48000;
    const sound = new Float32Array(rate * 2);
    let phase = 0;
    for (let i = rate * 0.5; i < sound.length; i++) {
      const age = i / rate - 0.5;
      phase += (2 * Math.PI * 440 * 2 ** (((age < 0.5 ? 38 : 40) - 69) / 12)) / rate;
      const body = Math.sin(phase) + 0.5 * Math.sin(2 * phase) + 0.25 * Math.sin(3 * phase);
      sound[i] = 0.3 * Math.exp(-age) * Math.min(1, age * 400) * body;
    }
    const heard: HeardNote[] = [];
    const listener = new NoteListener(rate, { range: RANGE, onNote: (n) => heard.push(n) });
    listener.push(sound, 0);
    listener.flush();
    expect(heard.map((n) => [n.midi, n.kind])).toEqual([[38, 'attack'], [40, 'legato']]);
    expect(Math.abs(heard[1].time - 1)).toBeLessThan(0.06);
  });

  it.each(['legato', 'slide'] as const)('tells a %s from the same note struck again', (link) => {
    const kinds = (played: SimulatedNote[]) => {
      const heard: HeardNote[] = [];
      const listener = new NoteListener(48000, { range: RANGE, onNote: (n) => heard.push(n) });
      listener.push(simulateBass(played, 48000, 3), 0);
      listener.flush();
      return heard.map((n) => [n.midi, n.kind]);
    };
    const notes = line([33, 35, 33, 38, 43], 0.4);
    expect(kinds(notes)).toEqual(notes.map((n) => [n.midi, 'attack']));
    expect(kinds(notes.map((n, i) => (i % 2 ? { ...n, link } : n)))).toEqual(
      notes.map((n, i) => [n.midi, i % 2 ? 'legato' : 'attack']),
    );
  });
});
