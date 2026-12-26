import { describe, expect, it } from 'vitest';
import { stretch } from './time-stretch';

const RATE = 8000;
const tone = (hz: number, seconds: number) =>
  Float32Array.from({ length: seconds * RATE }, (_, i) => Math.sin((2 * Math.PI * hz * i) / RATE));

/** Frequency by the number of times the wave goes up through zero. */
function frequency(wave: Float32Array): number {
  let rises = 0;
  for (let i = 1; i < wave.length; i++) if (wave[i - 1] < 0 && wave[i] >= 0) rises += 1;
  return (rises * RATE) / wave.length;
}

describe('stretch', () => {
  it.each([0.6, 1.25, 2])('changes the length by %s and keeps the pitch and the level', (factor) => {
    const input = tone(98, 2);
    const output = stretch(input, Math.round(input.length * factor), RATE);
    expect(output.length).toBe(Math.round(input.length * factor));
    expect(Math.abs(frequency(output) - 98)).toBeLessThan(2);
    const middle = output.subarray(RATE * 0.2, output.length - RATE * 0.2);
    const loudness = Math.sqrt(middle.reduce((sum, v) => sum + v * v, 0) / middle.length);
    expect(loudness).toBeGreaterThan(0.62);
    expect(loudness).toBeLessThan(0.78);
  });

  it('copies what is too short to be cut', () => {
    expect([...stretch(Float32Array.of(1, 2, 3), 5, RATE)]).toEqual([1, 2, 3, 0, 0]);
  });
});
