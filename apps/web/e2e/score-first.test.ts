import type { Locator, Page } from 'playwright-core';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { openPage, startApp, type TestApp } from './app';
import { bassStudy, pauseButton, playButton } from './player';

const LONG = Array.from({ length: 40 }, () => 'D2/4@A5 E2@A7 D2@A5 A1@E5');

let app: TestApp;
let page: Page;
let crashes: string[];

beforeAll(async () => {
  app = await startApp({
    longo: bassStudy('Longo', 240, LONG),
    curto: bassStudy('Curto', 100, LONG.slice(0, 2)),
  });
});

afterAll(() => app?.stop());

const neck = () => page.getByRole('region', { name: 'Braço (Baixo 4 cordas)' });
const transport = () => page.locator('.transport-bar');
const measure = (number: number) => page.locator(`[data-measure="${number - 1}"]`);
const main = () => page.locator('.workspace-main');
const topOf = async (target: Locator) => (await target.boundingBox())!.y;
const bottomOf = async (target: Locator) => {
  const { y, height } = (await target.boundingBox())!;
  return y + height;
};
/** Between the bottom of the neck and the transport bar. */
const gapUnderNeck = async () => Math.round((await topOf(transport())) - (await bottomOf(neck())));

async function open(id: string, width: number, height: number): Promise<void> {
  await page.setViewportSize({ width, height });
  await page.goto(`${app.url}#/praticar/${id}`);
  await measure(1).waitFor();
}

beforeEach(async () => {
  crashes = [];
  page = await openPage(app, crashes);
  page.setDefaultTimeout(8000);
});

afterEach(async () => {
  await page.context().close();
  expect(crashes).toEqual([]);
});

describe('the neck under the score', () => {
  it('stays right above the transport bar, in a long study and in a short one', async () => {
    for (const id of ['curto', 'longo']) {
      await open(id, 1366, 768);
      expect(await topOf(neck()), id).toBeGreaterThan(await topOf(measure(1)));
      await expect.poll(gapUnderNeck, { message: id }).toBe(0);
    }
    await main().evaluate((el) => el.scrollTo(0, 900));
    await expect.poll(gapUnderNeck).toBe(0);
    await main().evaluate((el) => el.scrollTo(0, el.scrollHeight));
    await expect.poll(gapUnderNeck).toBe(0);
    // Nor does it cover the end of the music
    expect(await bottomOf(measure(40))).toBeLessThanOrEqual(await topOf(neck()));
  });

  it('never covers the line being played', async () => {
    await open('longo', 1366, 768);
    await page.getByLabel('Compasso inicial do loop').selectOption({ label: '21' });
    await playButton(page).click();
    await pauseButton(page).waitFor();
    for (const number of [21, 25]) {
      await expect
        .poll(() => measure(number).getAttribute('class'), { timeout: 15_000 })
        .toContain('is-current');
      await expect
        .poll(async () => (await bottomOf(measure(number))) <= (await topOf(neck())) + 1)
        .toBe(true);
      expect(await topOf(measure(number))).toBeGreaterThanOrEqual(await topOf(main()));
    }
  });

  it('is let go when the window is too low, and on a phone', async () => {
    for (const [width, height] of [[1366, 420], [375, 740]]) {
      await open('longo', width, height);
      // Far below, after the whole score
      await expect.poll(gapUnderNeck, { message: `${width}` }).toBeLessThan(-1000);
    }
  });

  it('opens its settings over the score', async () => {
    await open('longo', 1366, 768);
    await page.getByRole('button', { name: 'Ajustar braço' }).click();
    const panel = page.getByRole('dialog', { name: 'Ajustes do braço' });
    expect(await topOf(panel)).toBeGreaterThanOrEqual(await topOf(main()));
    await panel.getByLabel('Região').selectOption('Casas 0–5');
    expect(await panel.getByLabel('Região').inputValue()).toBe('0-5');
  });
});
