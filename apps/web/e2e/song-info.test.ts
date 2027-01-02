import fs from 'node:fs';
import path from 'node:path';
import type { Page } from 'playwright-core';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { openPage, startApp, type TestApp } from './app';
import { bassStudy } from './player';

const SONG = bassStudy('Canção', 90, ['G2/1@D5', 'F2/1@A8']);

let app: TestApp;
let page: Page;
let crashes: string[];

beforeAll(async () => {
  app = await startApp({});
});

afterAll(() => app?.stop());

const file = () => path.join(app.dataDir, 'repertoire', 'x.epart.yaml');
const learned = () => /^learned: "(.*)"$/m.exec(fs.readFileSync(file(), 'utf-8'))?.[1];
const field = () => page.getByLabel('Aprendida em');
/** The button tells the status of the song. */
const openInfo = async () => {
  await page.getByRole('button', { name: /^(Aprendendo|Pronta|Relembrar)$/ }).click();
  await field().waitFor();
};
const expectLearned = (day: string | undefined) =>
  expect.poll(learned, { timeout: 8000 }).toBe(day);

/** Whether the first thing the browser asks for is the day, which follows the system's language. */
async function startsWithDay(): Promise<boolean> {
  const probe = await page.evaluateHandle(() => {
    const input = window.document.createElement('input');
    input.type = 'date';
    input.value = '2020-01-01';
    window.document.body.append(input);
    return input;
  });
  await probe.press('ArrowUp');
  return probe.evaluate((input) => {
    input.remove();
    return input.value === '2020-01-02';
  });
}

/** Types a day as a person would, one key after another. */
async function type(day: string): Promise<void> {
  const [year, month, date] = day.split('-');
  const digits = (await startsWithDay()) ? date + month + year : month + date + year;
  await field().focus();
  await page.keyboard.type(digits, { delay: 60 });
}

beforeEach(async () => {
  fs.writeFileSync(file(), SONG);
  crashes = [];
  page = await openPage(app, crashes);
  page.setDefaultTimeout(8000);
  await page.goto(`${app.url}#/praticar/repertorio%2Fx`);
  await openInfo();
});

afterEach(async () => {
  await page.context().close();
  expect(crashes).toEqual([]);
});

describe('the day a song was learned', () => {
  it('is saved whole, when the player is done typing it', async () => {
    await type('2025-06-15');
    expect(await field().inputValue()).toBe('2025-06-15');
    expect(learned()).toBeUndefined();
    await page.keyboard.press('Enter');
    await expectLearned('2025-06-15');

    // Only the day, which goes through another valid one
    await expect.poll(() => field().isEnabled()).toBe(true);
    const dayFirst = await startsWithDay();
    await field().focus();
    if (!dayFirst) await page.keyboard.press('ArrowRight');
    await page.keyboard.type('27', { delay: 60 });
    // Also when the click outside closes the panel
    await page.getByRole('heading', { name: 'Canção', level: 1 }).click();
    await field().waitFor({ state: 'detached' });
    await expectLearned('2025-06-27');
  });

  it('stays as it was with one that cannot be, and can be taken out', async () => {
    fs.writeFileSync(file(), `learned: "2025-06-15"\n${SONG}`);
    await expect.poll(() => field().inputValue(), { timeout: 8000 }).toBe('2025-06-15');
    const alert = page.getByRole('alert').filter({ hasText: 'Data inválida' });
    for (const wrong of ['0202-06-15', '2999-01-01']) {
      await type(wrong);
      await page.keyboard.press('Enter');
      await alert.waitFor();
      expect(await field().inputValue()).toBe('2025-06-15');
      expect(learned()).toBe('2025-06-15');
    }
    // The panel stays to tell it, even after a click outside
    await page.keyboard.press('Escape');
    await field().waitFor({ state: 'detached' });
    await openInfo();
    await type('2999-01-01');
    await page.getByRole('heading', { name: 'Canção', level: 1 }).click();
    await alert.waitFor();

    // A day left half typed is not a day taken out
    await field().focus();
    await page.keyboard.press('Backspace');
    await page.keyboard.press('Enter');
    await expect.poll(() => field().inputValue()).toBe('2025-06-15');
    expect(learned()).toBe('2025-06-15');

    await field().fill('');
    await page.keyboard.press('Enter');
    await expectLearned(undefined);
    await alert.waitFor({ state: 'detached' });
  });
});

describe('the status of a song', () => {
  it('shows in the button, and being ready is the day it was learned', async () => {
    const info = page.getByRole('dialog', { name: 'Dados da música' });
    await info.getByRole('button', { name: 'Pronta' }).click();
    await expect.poll(learned, { timeout: 8000 }).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: 'Pronta', exact: true }).waitFor();
    expect(await info.count()).toBe(0);
  });

  it('keeps the artist that was typed', async () => {
    await page.getByLabel('Artista').fill('O Cinza');
    await page.getByRole('heading', { name: 'Canção', level: 1 }).click();
    await expect
      .poll(() => fs.readFileSync(file(), 'utf-8'), { timeout: 8000 })
      .toMatch(/^artist: "?O Cinza"?$/m);
  });
});
