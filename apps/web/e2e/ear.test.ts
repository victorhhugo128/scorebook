import fs from 'node:fs';
import path from 'node:path';
import type { Page } from 'playwright-core';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { openPage, startApp, type TestApp } from './app';

let app: TestApp;
let page: Page;
let crashes: string[];

beforeAll(async () => {
  app = await startApp({});
});

afterAll(() => app?.stop());

beforeEach(async () => {
  crashes = [];
  page = await openPage(app, crashes);
  page.setDefaultTimeout(8000);
  await page.goto(`${app.url}#/ouvido`);
});

afterEach(async () => {
  await page.context().close();
  expect(crashes).toEqual([]);
});

const button = (name: string | RegExp) => page.getByRole('button', { name });
const slots = () => page.locator('.ear-slot');

describe('rhythm exercise', () => {
  it('writes a measure beat by beat, judges it and keeps the answer', async () => {
    await page.getByLabel('Nível de Ritmo').selectOption('9');
    await button('Treinar Ritmo, nível 9').click();
    // Every figure is drawn, and has a key of its own
    await expect.poll(() => page.locator('.ear-option .rhythm-figure svg').count()).toBe(12);
    expect(await page.locator('.ear-option kbd').allTextContents()).not.toContain('');
    expect(await button('Responder').isDisabled()).toBe(true);

    await button('Tercina suingada').click();
    await page.keyboard.press('1');
    await page.keyboard.press('3');
    expect(await slots().allTextContents()).toEqual([
      'Tempo 1: Tercina suingada',
      'Tempo 2: Semínima',
      'Tempo 3: Pausa',
      'Tempo 4: ?',
    ]);
    await page.keyboard.press('Backspace');
    await page.keyboard.press('3');
    // Two silent beats are never asked, so this is wrong
    await page.keyboard.press('3');
    await button('Ouvir o que montei').click();
    await button('Responder').click();

    await page.getByText('Não foi desta vez').waitFor();
    expect(await page.locator('.ear-slot.is-wrong').count()).toBeGreaterThan(0);
    const file = path.join(app.dataDir, 'ear.json');
    await expect.poll(() => fs.existsSync(file), { timeout: 10_000 }).toBe(true);
    const [round] = Object.values(JSON.parse(fs.readFileSync(file, 'utf-8')).rounds);
    expect(round).toMatchObject({ skill: 'rhythm', level: 9, questions: 1, right: 0 });
  });

  it('undoes the last beat chosen, wherever it is', async () => {
    await button(/^Treinar Ritmo/).click();
    const filled = () =>
      slots().evaluateAll((all) => all.flatMap((slot, i) => (slot.textContent!.includes('?') ? [] : [i + 1])));
    await slots().nth(3).click();
    await page.keyboard.press('1');
    await slots().nth(1).click();
    await page.keyboard.press('1');
    expect(await filled()).toEqual([2, 4]);
    await button('Desfazer').click();
    expect(await filled()).toEqual([4]);
    await slots().nth(0).click();
    await page.keyboard.press('Backspace');
    expect(await filled()).toEqual([]);
    expect(await button('Desfazer').isDisabled()).toBe(true);
  });
});

describe('holding Enter down', () => {
  /** The second time the key goes down without having gone up, as the keyboard repeats it. */
  const hold = async () => {
    await page.keyboard.down('Enter');
    await page.keyboard.down('Enter');
    await page.waitForTimeout(200);
    await page.keyboard.up('Enter');
  };
  const number = (n: number) => page.getByText(`Pergunta ${n} de 10`);

  it('neither skips the correction nor begins another round', async () => {
    await button(/^Treinar Ritmo/).click();
    for (let n = 1; n <= 10; n++) {
      await number(n).waitFor();
      for (let beat = 0; beat < 4; beat++) await page.keyboard.press('1');
      await hold();
      expect(await number(n).count()).toBe(1);
      expect(await page.locator('.ear-feedback').count()).toBe(1);
      if (n < 10) await page.keyboard.press('Enter');
    }
    await hold();
    expect(await page.getByRole('heading', { name: 'de 10 certas' }).count()).toBe(1);
  });

  it('plays a single note on the neck', async () => {
    await page.getByLabel('Nível de Tirar de ouvido').selectOption('8');
    await button(/^Treinar Tirar de ouvido/).click();
    await page.locator('.ear-pick-area').focus();
    await hold();
    await page.getByText(/^1 de \d notas$/).waitFor();
  });
});

describe('a page left open', () => {
  it('tells what there is to review once the day turns', async () => {
    await page.clock.install({ time: new Date().setHours(22, 0, 0, 0) });
    await page.reload();
    await button(/^Treinar Intervalos/).click();
    await page.keyboard.press('1');
    await page.locator('.ear-feedback').waitFor();
    await button('Sair da rodada').click();
    await button(/^Treinar Intervalos/).waitFor();
    const toReview = page.getByText(/para rever/);
    expect(await toReview.count()).toBe(0);
    await page.clock.fastForward('11:00:00');
    await toReview.first().waitFor();
  });
});

describe('an exercise with a single answer', () => {
  it('compares the answers even after a double click', async () => {
    await button(/^Treinar Intervalos/).click();
    const isWrong = page.getByText('Não foi desta vez');
    // The first option is the right one now and then
    for (let n = 1; n < 10; n++) {
      await page.locator('.ear-option').first().dblclick();
      await page.locator('.ear-feedback').waitFor();
      if (await isWrong.isVisible()) break;
      await button('Próxima').click();
    }
    const hearing = () => page.locator('.ear-hearing').textContent();
    await expect.poll(hearing).toBe('Tocando a sua resposta');
    await expect.poll(hearing, { timeout: 8000 }).toBe('Tocando a certa');
  });
});
