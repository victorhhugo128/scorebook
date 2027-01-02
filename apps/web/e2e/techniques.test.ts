import fs from 'node:fs';
import path from 'node:path';
import type { Page } from 'playwright-core';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { openPage, startApp, type TestApp } from './app';

const STUDY = `title: "Teste"
mode: study
instrument: bass_4_eadg
time: 4/4
tempo: { default: 100, min: 60, max: 180 }
measures:
  - { notes: "D2/4@A5 E2@A7 D2@A5 A1@E5" }
  - { notes: "A1/2@E5 D2/2@A5" }
`;

let app: TestApp;
let page: Page;
let crashes: string[];

beforeAll(async () => {
  app = await startApp({ baixo: STUDY });
});

afterAll(() => app?.stop());

const file = () => path.join(app.dataDir, 'studies', 'baixo.epart.yaml');
const button = (name: string | RegExp) => page.getByRole('button', { name, exact: true });
/** The notes of a measure, as saved. */
const saved = (measure: number) =>
  [...fs.readFileSync(file(), 'utf-8').matchAll(/notes: "?([^"}]*?)"?\s*[,}]/g)][measure]?.[1];
const expectSaved = (measure: number, notes: string) =>
  expect.poll(() => saved(measure), { timeout: 10_000 }).toBe(notes);

/** Keys do nothing while the last change is being saved, and the buttons are off until then. */
async function pressWhenFree(key: string, shown: string): Promise<void> {
  await button(shown).click({ trial: true });
  await page.keyboard.press(key);
}

async function selectNote(measure: number, index: number): Promise<void> {
  const place = page.locator(`[data-measure="${measure}"]`);
  // Read all at once: a measure is drawn again after each change
  const { x, y } = await place.evaluate((el, i) => {
    const head = el.querySelectorAll('.vf-stavenote')[i].querySelector('.vf-notehead')!;
    const [box, area] = [head.getBoundingClientRect(), el.getBoundingClientRect()];
    return { x: box.x + box.width / 2, y: area.y + area.height * 0.45 };
  }, index);
  await page.mouse.click(x, y);
}

beforeEach(async () => {
  fs.writeFileSync(file(), STUDY);
  crashes = [];
  page = await openPage(app, crashes);
  await page.goto(`${app.url}#/praticar/baixo`);
  await page.locator('.score-measure-wrapper').first().waitFor();
  await button('Corrigir notas').click();
});

afterEach(async () => {
  await page.context().close();
  expect(crashes).toEqual([]);
});

describe('note review', () => {
  it('marks a linked note, swaps it for a slide and back, and undoes it', async () => {
    await selectNote(0, 1);
    await button('Ligada').click();
    await expectSaved(0, 'D2/4@A5 E2@A7[h] D2@A5 A1@E5');
    await button('Slide').click();
    await expectSaved(0, 'D2/4@A5 E2@A7[/] D2@A5 A1@E5');
    await pressWhenFree('t', 'Ligada');
    await expectSaved(0, 'D2/4@A5 E2@A7[h] D2@A5 A1@E5');
    await pressWhenFree('Control+z', 'Slide');
    await expectSaved(0, 'D2/4@A5 E2@A7[/] D2@A5 A1@E5');

    // Going down, the same button writes the other direction
    await button('Ligada').click({ trial: true });
    await selectNote(0, 2);
    await button('Ligada').click();
    await expectSaved(0, 'D2/4@A5 E2@A7[/] D2@A5[p] A1@E5');
  });

  it('adds a note struck together with another, and takes it out', async () => {
    await selectNote(1, 0);
    await button('+ Nota').click();
    await button('Oitava acima da mais grave').click();
    await expectSaved(1, 'A1/2@E5+A2@D7 D2@A5');
    await page.keyboard.press('Escape');
    await button(/^Tirar /).last().click();
    await expectSaved(1, 'A1/2@E5 D2@A5');
  });

  it('swaps linked notes and slides together when several are selected', async () => {
    await selectNote(0, 1);
    await expect.poll(() => button('Trocar para slide').count()).toBe(0);
    await button('Ligada').click();
    await expectSaved(0, 'D2/4@A5 E2@A7[h] D2@A5 A1@E5');
    await button('Ligada').click({ trial: true });
    await page.keyboard.down('Shift');
    await selectNote(0, 2);
    await page.keyboard.up('Shift');
    await button('Trocar para slide').click();
    await expectSaved(0, 'D2/4@A5 E2@A7[/] D2@A5 A1@E5');
  });

  it('deletes a note or its whole measure from the same menu', async () => {
    await selectNote(0, 3);
    await button('Apagar').click();
    await page.getByRole('button', { name: /^Apagar nota/ }).click();
    await expectSaved(0, 'D2/4@A5 E2@A7 D2@A5 r');
    await button('Apagar').click();
    await page.getByRole('button', { name: /^Apagar compasso/ }).click();
    await expectSaved(0, 'A1/2@E5 D2/2@A5');
  });
});
