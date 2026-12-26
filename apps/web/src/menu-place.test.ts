import { describe, expect, it } from 'vitest';
import { menuPlace } from './menu-place';

describe('menuPlace', () => {
  const menu = { width: 200, height: 300 };
  const view = { width: 1000, height: 800 };

  it('opens from the pointer to the right and down', () => {
    expect(menuPlace({ x: 100, y: 50 }, menu, view)).toEqual({ left: 100, top: 50 });
  });

  it('goes to the other side near the edges', () => {
    expect(menuPlace({ x: 900, y: 700 }, menu, view)).toEqual({ left: 700, top: 400 });
  });

  it('stays inside a window with little room', () => {
    expect(menuPlace({ x: 150, y: 250 }, menu, { width: 320, height: 400 })).toEqual({ left: 8, top: 8 });
    expect(menuPlace({ x: 1200, y: -50 }, menu, view)).toEqual({ left: 792, top: 8 });
  });
});
