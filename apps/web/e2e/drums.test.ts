import type { Page } from 'playwright-core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { openPage, startApp, type TestApp } from './app';

let app: TestApp;
let page: Page;
const crashes: string[] = [];

beforeAll(async () => {
  app = await startApp({});
  page = await openPage(app, crashes);
  await page.goto(app.url);
});

afterAll(async () => {
  await app?.stop();
  expect(crashes).toEqual([]);
});

interface Hit {
  voice: string;
  at: number;
  /** When the engine asks for it, a little ahead. */
  asked: number;
}

/** How loud the drums are in each 10 ms, in a browser that renders them without playing. */
const levels = (hits: Hit[]) =>
  page.evaluate(async (all) => {
    const load = new Function('path', 'return import(path)') as (path: string) => Promise<any>;
    const { DrumSynth } = await load('/src/audio/DrumSynth.ts');
    const RATE = 44100;
    const ctx = new OfflineAudioContext(1, RATE / 2, RATE);
    const drums = new DrumSynth(ctx, ctx.destination);
    for (const { voice, at, asked } of all) {
      void ctx.suspend(asked).then(() => {
        drums.trigger(voice, at, 0.8);
        return ctx.resume();
      });
    }
    const sound = (await ctx.startRendering()).getChannelData(0);
    return Array.from({ length: 50 }, (_, i) => {
      const slice = sound.subarray(i * (RATE / 100), (i + 1) * (RATE / 100));
      return Math.sqrt(slice.reduce((sum, v) => sum + v * v, 0) / slice.length);
    });
  }, hits);

describe('hi-hat', () => {
  const open: Hit = { voice: 'hihat_open', at: 0.05, asked: 0.01 };

  it('goes on fading until the closed one cuts it', async () => {
    const alone = await levels([open]);
    const cut = await levels([open, { voice: 'hihat_closed', at: 0.3, asked: 0.16 }]);
    // From when the closed one is asked for until it sounds, in the time of the open one
    for (let i = 17; i < 30; i++) expect(cut[i]).toBeLessThan(alone[i] * 2 + 0.001);
    expect(Math.max(...cut.slice(30, 32))).toBeGreaterThan(0.02);
  });

  it('is cut by the closed one', async () => {
    const alone = await levels([open]);
    const cut = await levels([open, { voice: 'hihat_closed', at: 0.1, asked: 0.02 }]);
    expect(alone[18]).toBeGreaterThan(0.003);
    expect(cut[18]).toBeLessThan(alone[18] / 2);
  });
});
