import fs from 'node:fs';
import path from 'node:path';
import type { Locator, Page } from 'playwright-core';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { openPage, startApp, type TestApp } from './app';
import { bassStudy, bpm, expectPosition } from './player';

let app: TestApp;
let page: Page;
let crashes: string[];

beforeAll(async () => {
  app = await startApp({ baixo: bassStudy('Teste', 100, ['A1/1@E5', 'D2/1@A5']) });
});

afterAll(() => app?.stop());

beforeEach(async () => {
  fs.rmSync(path.join(app.dataDir, 'progress.json'), { force: true });
  crashes = [];
  page = await openPage(app, crashes);
  page.setDefaultTimeout(8000);
  await page.goto(`${app.url}#/praticar/baixo`);
  await page.locator('.score-measure-wrapper').first().waitFor();
});

afterEach(async () => {
  await page.context().close();
  expect(crashes).toEqual([]);
});

/** Key by key, over what was there, as `fill` would not. */
async function type(field: Locator, text: string): Promise<void> {
  await field.selectText();
  await field.pressSequentially(text);
}
const slider = () => page.getByLabel('Controle de BPM');
const leaveField = () => page.getByRole('heading', { name: 'Teste' }).click();

describe('field of the BPM', () => {
  it('takes what is typed, also when the first digits are not a tempo yet', async () => {
    for (const tempo of ['90', '120', '75']) {
      await type(bpm(page), tempo);
      expect(await bpm(page).inputValue()).toBe(tempo);
      expect(await slider().inputValue()).toBe(tempo);
    }
    for (const left of ['7', '']) {
      await bpm(page).press('Backspace');
      expect(await bpm(page).inputValue()).toBe(left);
    }
    // Nothing of that was a tempo
    expect(await slider().inputValue()).toBe('75');
    await leaveField();
    expect(await bpm(page).inputValue()).toBe('75');
  });

  it('brings what is out of the limits into them, on Enter or when left', async () => {
    await type(bpm(page), '999');
    await bpm(page).press('Enter');
    expect(await bpm(page).inputValue()).toBe('300');
    await type(bpm(page), '3');
    await leaveField();
    expect(await bpm(page).inputValue()).toBe('20');
    await page.keyboard.press(']');
    expect(await bpm(page).inputValue()).toBe('25');
  });

  it('tells the tempo that is heard at half or double, which has limits too', async () => {
    const expectHeard = (tempo: string) => page.getByText(tempo, { exact: true }).waitFor();
    await type(bpm(page), '200');
    await leaveField();
    await page.keyboard.press('d');
    await expectHeard('soa a 360');
    await type(bpm(page), '30');
    await leaveField();
    await page.keyboard.press('h');
    await expectHeard('soa a 20');
    await page.getByRole('button', { name: /^Andamento/ }).click();
    const speed = page.getByRole('group', { name: 'Velocidade' });
    expect(await speed.getByText('½×').getAttribute('aria-pressed')).toBe('true');
  });

  it('follows the changes made elsewhere, even while in focus', async () => {
    await type(bpm(page), '110');
    await page.getByTitle('Voltar para 100 BPM').click();
    expect(await bpm(page).inputValue()).toBe('100');
    await slider().fill('130');
    expect(await bpm(page).inputValue()).toBe('130');

    await page.getByRole('button', { name: /^Andamento/ }).click();
    await page.getByText('Rampa de BPM').click();
    await page.keyboard.press('Escape');
    await type(bpm(page), '140');
    await page.getByRole('button', { name: 'Tocar', exact: true }).click();
    await bpm(page).focus();
    await expectPosition(page, /volta 2$/);
    expect(await bpm(page).inputValue()).toBe('145');
    // Leaving it does not bring back what had been typed
    await leaveField();
    expect(await bpm(page).inputValue()).toMatch(/^1(45|50)$/);
  });
});

describe('fields of the BPM ramp', () => {
  const step = () => page.getByLabel('Incremento de BPM por volta');
  const target = () => page.getByLabel('BPM alvo da rampa');
  const summary = () => page.getByTitle('Contagem, metade ou dobro do tempo, rampa de BPM e ritmo').textContent();

  beforeEach(async () => {
    await page.getByRole('button', { name: /^Andamento/ }).click();
    await page.getByText('Rampa de BPM').click();
  });

  it('take what is typed', async () => {
    for (const tempo of ['120', '90']) {
      await type(target(), tempo);
      expect(await target().inputValue()).toBe(tempo);
    }
    await step().press('End');
    await step().press('Backspace');
    expect(await step().inputValue()).toBe('');
    await step().pressSequentially('8');
    expect(await step().inputValue()).toBe('8');
    expect(await summary()).toContain('Rampa +8');
  });

  it('bring what is out of the limits into them when left', async () => {
    await type(target(), '4020');
    await step().focus();
    expect(await target().inputValue()).toBe('300');
    await type(step(), '0');
    await target().focus();
    expect(await step().inputValue()).toBe('1');
    // The engine counts whole beats here
    await type(step(), '2.6');
    await target().focus();
    expect(await step().inputValue()).toBe('3');
  });

  it('keep what was typed when a click outside closes the panel', async () => {
    await type(target(), '4020');
    await leaveField();
    await target().waitFor({ state: 'detached' });
    await page.getByRole('button', { name: /^Andamento/ }).click();
    expect(await target().inputValue()).toBe('300');
  });
});
