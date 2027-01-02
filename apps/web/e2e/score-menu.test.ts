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
  - { notes: "A1/2@E5 r/2" }
  - { notes: "G2/1@D5" }
`;

let app: TestApp;
let page: Page;
let crashes: string[];

beforeAll(async () => {
  app = await startApp({ baixo: STUDY });
});

afterAll(() => app?.stop());

const file = () => path.join(app.dataDir, 'studies', 'baixo.epart.yaml');
const saved = () =>
  [...fs.readFileSync(file(), 'utf-8').matchAll(/notes: "([^"]*)"/g)].map((match) => match[1]);
const expectSaved = (notes: string[]) => expect.poll(saved, { timeout: 10_000 }).toEqual(notes);

const menu = () => page.getByRole('menu');
const item = (name: string | RegExp) => menu().locator('button').filter({ hasText: name });
const measure = (number: number) => page.locator(`.score-card [data-measure="${number - 1}"]`);

/** Where a note or rest is drawn, a little away from its head. */
async function placeOf(number: number, index: number): Promise<{ x: number; y: number }> {
  return measure(number).evaluate((el, i) => {
    const head = el.querySelectorAll('.vf-stavenote')[i].querySelector('.vf-notehead')!;
    const [box, area] = [head.getBoundingClientRect(), el.getBoundingClientRect()];
    return { x: box.x + box.width / 2, y: area.y + area.height * 0.45 };
  }, index);
}

async function rightClick(number: number, index: number): Promise<void> {
  const { x, y } = await placeOf(number, index);
  await page.mouse.click(x, y, { button: 'right' });
  await menu().waitFor();
}

const openReview = () => page.getByRole('button', { name: 'Corrigir notas', exact: true }).click();

beforeEach(async () => {
  fs.writeFileSync(file(), STUDY);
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

/** The top of a measure, away from the menu opened over another one. */
const besideNumber = (number: number) => measure(number).locator('.score-measure-header');

describe('menu of the score', () => {
  it('repeats a measure and names the stretch being repeated', async () => {
    await measure(2).click({ button: 'right' });
    expect(await menu().getAttribute('aria-label')).toBe('Compasso 2');
    // Without the review there is nothing to change in the notes
    expect(await item('Apagar').count()).toBe(0);
    await item('Repetir este compasso').click();
    await page.getByRole('button', { name: 'Repetindo o compasso 2', exact: true }).waitFor();

    await measure(3).click();
    await measure(3).click({ button: 'right' });
    await item('Marcar 2 a 3 como parte').click();
    await item(/^A$/).click();
    await page.getByRole('button', { name: 'Parte A, compassos 2 a 3', exact: true }).waitFor();
    expect(await menu().count()).toBe(0);
  });

  it('closes without doing anything else', async () => {
    await measure(2).click({ button: 'right' });
    await page.keyboard.press('Escape');
    await expect.poll(() => menu().count()).toBe(0);

    await measure(2).click({ button: 'right' });
    await besideNumber(1).click({ position: { x: 90, y: 12 } });
    await expect.poll(() => menu().count()).toBe(0);
    // That click was only to close it, and the next one works again
    const loop = page.getByRole('button', { name: /^Repetindo/ });
    expect(await loop.count()).toBe(0);
    await besideNumber(1).click({ position: { x: 90, y: 12 } });
    await loop.waitFor();
  });

  it('changes the note under it, or all the selected ones', async () => {
    await openReview();
    await rightClick(1, 1);
    expect(await menu().getAttribute('aria-label')).toBe('Mi · compasso 1');
    await item('Ligada').click();
    await expectSaved(['D2/4@A5 E2@A7[h] D2@A5 A1@E5', 'A1/2@E5 r/2', 'G2/1@D5']);

    const last = await placeOf(1, 3);
    await page.keyboard.down('Shift');
    await page.mouse.click(last.x, last.y);
    await page.keyboard.up('Shift');
    await rightClick(1, 2);
    await item('Apagar 3 notas').click();
    await expectSaved(['D2/4@A5 r/2.', 'A1/2@E5 r/2', 'G2/1@D5']);
  });

  it('adds a note to a rest and takes a measure out', async () => {
    await openReview();
    const { x, y } = await measure(2).evaluate((el) => {
      const rest = el.querySelectorAll('.vf-stavenote')[1].getBoundingClientRect();
      const area = el.getBoundingClientRect();
      return { x: rest.x + rest.width / 2, y: area.y + area.height * 0.45 };
    });
    await page.mouse.click(x, y, { button: 'right' });
    await item('Adicionar nota').click();
    await expectSaved(['D2/4@A5 E2@A7 D2@A5 A1@E5', 'A1/2@E5 A1/16@E5 r/8. r/4', 'G2/1@D5']);

    await measure(1).locator('.score-measure-num').click({ button: 'right' });
    await item('Apagar compasso').click();
    await expect.poll(() => saved().length).toBe(2);
  });

  it('does with a part of the map what the bar does', async () => {
    const rows = ['section: "A", notes: "D2/1@A5"', 'section: "", notes: "E2/1@A7"', 'notes: "G2/1@D5"', 'section: "A", notes: "F2/1@A8"'];
    fs.writeFileSync(file(), STUDY.split('  - ')[0] + rows.map((r) => `  - { ${r} }\n`).join(''));
    await page.reload();
    const part = (label: string) =>
      page.getByRole('button', { name: `Parte ${label}`, exact: true });
    const open = async (target: ReturnType<typeof part>) => {
      await target.click({ button: 'right' });
      await menu().waitFor();
    };

    // Pasted on the stretch without a name, with no click on the map before
    await open(part('A, compassos 1'));
    expect(await menu().getAttribute('aria-label')).toBe('A · compasso 1');
    await item('Copiar parte').click();
    await open(page.locator('.parts-gap'));
    expect(await menu().getAttribute('aria-label')).toBe('Sem nome · compassos 2 a 3');
    await item('Colar parte A em 2').click();
    await expectSaved(['D2/1@A5', 'D2/1@A5', 'G2/1@D5', 'F2/1@A8']);
    await part('A, compassos 2').waitFor();

    // What would change is shown before, for the part of the menu and not the one being repeated
    await open(part('A, compassos 4'));
    await item('Aplicar às outras 2 partes…').click();
    const form = page.getByRole('dialog', { name: 'Aplicar às outras partes de mesmo nome' });
    await form.getByText('Copiar as notas dos compassos 4.').waitFor();
    await form.getByRole('button', { name: 'Atualizar 2 compassos' }).click();
    await expectSaved(['F2/1@A8', 'F2/1@A8', 'G2/1@D5', 'F2/1@A8']);

    await part('A, compassos 1').focus();
    await page.keyboard.press('Shift+F10');
    await item('Renomear…').click();
    await item(/^Intro$/).click();
    await part('Intro, compassos 1').waitFor();
    await open(part('Intro, compassos 1'));
    await item('Desmarcar').click();
    await expect.poll(() => part('Intro, compassos 1').count()).toBe(0);
  });

  it('works with the keyboard, which the review does not hear meanwhile', async () => {
    await openReview();
    const { x, y } = await placeOf(1, 1);
    await page.mouse.click(x, y);
    await page.keyboard.press('Shift+F10');
    await menu().waitFor();
    // From "Está certa" to the first technique
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Enter');
    await expectSaved(['D2/4@A5 E2@A7[h] D2@A5 A1@E5', 'A1/2@E5 r/2', 'G2/1@D5']);
    expect(await menu().count()).toBe(0);
  });
});
