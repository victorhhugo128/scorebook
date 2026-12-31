import fs from 'node:fs';
import path from 'node:path';
import type { Page } from 'playwright-core';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { PracticeData } from '../src/practice-data';
import { openPage, startApp, type TestApp } from './app';
import {
  bassStudy,
  bpm,
  expectPosition,
  expectStopped,
  pauseButton,
  playButton,
  position,
  stopButton,
} from './player';

const NOTES = ['D2/1@A5', 'A1/1@E5', 'G2/1@D5', 'D2/1@A5'];

let app: TestApp;
let page: Page;
let crashes: string[];

beforeAll(async () => {
  app = await startApp({
    um: bassStudy('Um', 240, NOTES),
    dois: bassStudy('Dois', 200, NOTES),
    valsa: bassStudy('Valsa', 120, NOTES.slice(0, 3)),
  });
});

afterAll(() => app?.stop());

beforeEach(async () => {
  crashes = [];
  page = await openPage(app, crashes);
  page.setDefaultTimeout(8000);
  await page.goto(`${app.url}#/praticar/um`);
  await page.locator('.score-measure-wrapper').first().waitFor();
});

afterEach(async () => {
  await page.context().close();
  expect(crashes).toEqual([]);
});

/** The sessions in the file of the player, by study. */
function sessions(): Record<string, { seconds: number; maxBpm?: number }> {
  const file = path.join(app.dataDir, 'progress.json');
  if (!fs.existsSync(file)) return {};
  const data = JSON.parse(fs.readFileSync(file, 'utf-8')) as PracticeData;
  return Object.fromEntries(
    Object.values(data.sessions).map(({ studyId, seconds, maxBpm }) => [studyId, { seconds, maxBpm }]),
  );
}

describe('what is played', () => {
  it('is logged with its time and tempo, in the study it belongs to', async () => {
    await page.keyboard.press('Shift+Space');
    await expectPosition(page, /volta 2$/);
    // Changing studies stops the music and saves what was played until then
    await page.getByTitle('Estudo anterior: Dois').click();
    await page.getByRole('heading', { name: 'Dois' }).waitFor();
    await playButton(page).waitFor();
    await expect.poll(() => sessions().um?.seconds, { timeout: 10_000 }).toBeGreaterThan(3);
    expect(sessions().um.maxBpm).toBe(240);
    expect(sessions().um.seconds).toBeLessThan(12);
    expect(sessions().dois).toBeUndefined();
  });

  it('credits a tempo only once its measures were played to the end', async () => {
    await page.goto(`${app.url}#/praticar/valsa`);
    await page.getByRole('heading', { name: 'Valsa' }).waitFor();
    await playButton(page).click();
    await expectPosition(page, /^3 \/ 3/);
    // Leaves the last measure halfway
    await page.waitForTimeout(300);
    expect(await position(page).textContent()).toMatch(/^3 \/ 3/);
    await pauseButton(page).click();
    // The count-in and two measures and a bit: all of it is in the file, not just the first save
    await expect.poll(() => sessions().valsa?.seconds, { timeout: 10_000 }).toBeGreaterThan(6);
    expect(sessions().valsa.maxBpm).toBeUndefined();

    // Without the loop, what ends the last measure is the music itself
    await stopButton(page).click();
    await page.keyboard.press('l');
    await playButton(page).click();
    await expectPosition(page, /^3 \/ 3/);
    await expectStopped(page);
    await expect.poll(() => sessions().valsa.maxBpm, { timeout: 10_000 }).toBe(120);
  });

  it('is not logged in the Toque Livre, which has no study', async () => {
    const before = sessions();
    await page.getByRole('link', { name: 'Toque Livre', exact: true }).click();
    await page.getByLabel('Cifras', { exact: true }).fill('| Dm7 | G7 |');
    await page.getByRole('button', { name: 'Aplicar', exact: true }).click();
    await bpm(page).fill('240');
    await playButton(page).click();
    await expectPosition(page, /volta 3$/);
    await page.keyboard.press('r');
    // The time a change takes to be sent to the file, and then some
    await page.waitForTimeout(2000);
    expect(sessions()).toEqual(before);
  });
});
