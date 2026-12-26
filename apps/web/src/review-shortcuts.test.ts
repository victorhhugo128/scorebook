import { describe, expect, it } from 'vitest';
import { shortcutEdit } from './review-shortcuts';

describe('shortcutEdit', () => {
  it('changes the pitch by a half step, or by an octave with Shift', () => {
    expect(shortcutEdit('ArrowUp', false, 'sixteenth')).toEqual({ type: 'pitch', semitones: 1 });
    expect(shortcutEdit('ArrowDown', false, 'sixteenth')).toEqual({ type: 'pitch', semitones: -1 });
    expect(shortcutEdit('ArrowUp', true, 'sixteenth')).toEqual({ type: 'pitch', semitones: 12 });
    expect(shortcutEdit('ArrowDown', true, 'sixteenth')).toEqual({ type: 'pitch', semitones: -12 });
  });

  it('moves the note by the chosen step', () => {
    expect(shortcutEdit('ArrowLeft', false, 'triplet')).toEqual({
      type: 'move',
      steps: -1,
      by: 'triplet',
    });
    expect(shortcutEdit('ArrowRight', false, 'eighth')).toEqual({
      type: 'move',
      steps: 1,
      by: 'eighth',
    });
  });

  it('confirms and removes', () => {
    expect(shortcutEdit('Enter', false, 'sixteenth')).toEqual({ type: 'confirm' });
    expect(shortcutEdit('Delete', false, 'sixteenth')).toEqual({ type: 'remove' });
    expect(shortcutEdit('Backspace', false, 'sixteenth')).toEqual({ type: 'remove' });
  });

  it('swaps hammered notes and slides, also with Caps Lock on', () => {
    expect(shortcutEdit('t', false, 'sixteenth')).toEqual({ type: 'swapLegato' });
    expect(shortcutEdit('T', false, 'sixteenth')).toEqual({ type: 'swapLegato' });
    expect(shortcutEdit('T', true, 'sixteenth')).toBeNull();
  });

  it('leaves other keys alone', () => {
    expect(shortcutEdit('a', false, 'sixteenth')).toBeNull();
    expect(shortcutEdit('Delete', true, 'sixteenth')).toBeNull();
    expect(shortcutEdit('ArrowLeft', true, 'sixteenth')).toBeNull();
  });
});
