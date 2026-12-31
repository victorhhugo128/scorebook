import { describe, expect, it } from 'vitest';
import { clampBpm } from './tempo';

describe('BPM of the player', () => {
  it('keeps the fraction of a recording, without what the sums leave behind', () => {
    expect(clampBpm(138.09)).toBe(138.09);
    expect(clampBpm(260.98 - 5)).toBe(255.98);
  });

  it('stays within the limits', () => {
    expect([10, 25, 280, 999].map(clampBpm)).toEqual([25, 25, 280, 280]);
  });
});
