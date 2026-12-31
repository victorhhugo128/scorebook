import type { Page } from 'playwright-core';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { openPage, startApp, type TestApp } from './app';
import { fakeAudio } from './fake-audio';
import { bassStudy, expectPosition, expectStopped, playButton, stopButton } from './player';

/** One sample for every note, as loud at the end as at the start, in the format of the sound bank. */
function soundBank(): string {
  const rate = 8000;
  const samples = Buffer.alloc(rate * 15);
  for (let i = 0; i < samples.length; i++) {
    samples[i] = 128 + Math.round(100 * Math.sin((2 * Math.PI * 220 * i) / rate));
  }
  const header = Buffer.alloc(44);
  header.write('RIFF', 0);
  header.writeUInt32LE(36 + samples.length, 4);
  header.write('WAVEfmt ', 8);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(rate, 24);
  header.writeUInt32LE(rate, 28);
  header.writeUInt16LE(1, 32);
  header.writeUInt16LE(8, 34);
  header.write('data', 36);
  header.writeUInt32LE(samples.length, 40);
  const wav = Buffer.concat([header, samples]).toString('base64');
  return `MIDI.Soundfont.fake = {\n"A3": "data:audio/wav;base64,${wav}",\n}`;
}

let app: TestApp;
let page: Page;
let crashes: string[];

beforeAll(async () => {
  app = await startApp({ longo: bassStudy('Longo', 40, ['A1/1@E5_', 'A1/1@E5', 'r/1']) });
});

afterAll(() => app?.stop());

beforeEach(async () => {
  crashes = [];
  page = await openPage(app, crashes);
  page.setDefaultTimeout(8000);
  const bank = soundBank();
  await page.route(/midi-js-soundfonts/, (route) =>
    route.fulfill({ body: bank, headers: { 'Access-Control-Allow-Origin': '*' } }),
  );
  await fakeAudio(page, 'longo', 0.06);
});

afterEach(async () => {
  await page.context().close();
  expect(crashes).toEqual([]);
});

const loudness = (ms: number) => page.evaluate((time) => window.e2e.loudness(time), ms);

/** The cut takes a moment to get to the output, longer in a slow computer; the note, many seconds. */
async function expectSilence(): Promise<void> {
  await expect.poll(() => loudness(50), { timeout: 1500 }).toBeLessThan(0.01);
  expect(await loudness(800)).toBeLessThan(0.01);
}

describe('sampled instruments', () => {
  /** Plays the study from its beginning, with the timbres already there. */
  async function playLongNote(): Promise<void> {
    await page.goto(`${app.url}#/praticar/longo`);
    await page.locator('.score-measure-wrapper').first().waitFor();
    await page.keyboard.press('c');
    // The timbres are only asked for once there is something to play
    await playButton(page).click();
    await page.getByRole('button', { name: 'Mixer' }).click();
    await page.getByTitle('Mutar Ritmo').click();
    await page.getByText('Timbres carregados').waitFor();
    await page.keyboard.press('Escape');
    await stopButton(page).click();
    await expectStopped(page);
    await playButton(page).click();
    await page.waitForTimeout(700);
    expect(await loudness(300)).toBeGreaterThan(0.05);
  }

  it('go quiet as soon as the music stops, in the middle of a long note', async () => {
    await playLongNote();
    await stopButton(page).click();
    await expectSilence();
  });

  it('do not go on over the place the music jumps to', async () => {
    await playLongNote();
    const rest = page.locator('.score-card [data-measure="2"]');
    await rest.click();
    await expectPosition(page, /^3 \/ 3/);
    await expectSilence();
  });

  it('go quiet when a question of the ear training is stopped', async () => {
    await page.goto(`${app.url}#/ouvido`);
    await page.getByRole('heading', { name: 'Ouvido' }).first().waitFor();
    await page.evaluate(async () => {
      const load = new Function('path', 'return import(path)') as (path: string) => Promise<any>;
      const { earPlayer } = await load('/src/audio/ear-player.ts');
      const note = { midi: 57, start: 0, duration: 6, part: 'melody' };
      await earPlayer().play([note], 'piano', 6);
    });
    await page.waitForTimeout(500);
    expect(await loudness(300)).toBeGreaterThan(0.05);
    await page.evaluate(async () => {
      const load = new Function('path', 'return import(path)') as (path: string) => Promise<any>;
      (await load('/src/audio/ear-player.ts')).earPlayer().stop();
    });
    await expectSilence();
  });
});
