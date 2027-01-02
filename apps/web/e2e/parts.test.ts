import fs from 'node:fs';
import path from 'node:path';
import type { Page } from 'playwright-core';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { openPage, startApp, type TestApp } from './app';
import { loopRange } from './player';

const HEAD = `title: "Teste"
mode: study
instrument: bass_4_eadg
time: 4/4
tempo: { default: 100, min: 60, max: 180 }
measures:
`;
const NOTES = ['D2/1@A5', 'E2/1@A7', 'G2/1@D5', 'G2/1@D5', 'D2/1@A5', 'F2/1@A8', 'A1/1@E5', 'A1/1@E5'];
const STUDY = HEAD + NOTES.map((notes) => `  - notes: "${notes}"\n`).join('');

let app: TestApp;
let page: Page;
let crashes: string[];

beforeAll(async () => {
  app = await startApp({ baixo: STUDY });
});

afterAll(() => app?.stop());

const file = () => path.join(app.dataDir, 'studies', 'baixo.epart.yaml');
const button = (name: string | RegExp) => page.getByRole('button', { name, exact: true });
const measure = (number: number) => page.locator(`.score-card [data-measure="${number - 1}"]`);

/** The measures as saved: the mark of the part, if any, and the notes. */
const saved = () =>
  fs
    .readFileSync(file(), 'utf-8')
    .split('measures:')[1]
    .split(/^ {2}- /m)
    .slice(1)
    .map((text) => {
      const section = /section: "(.*?)"/.exec(text)?.[1];
      const notes = /notes: "(.*?)"/.exec(text)?.[1];
      return section === undefined ? notes : `${section}| ${notes}`;
    });
const expectSaved = (measures: string[]) =>
  expect.poll(saved, { timeout: 10_000 }).toEqual(measures);

async function markPart(from: number, to: number, name: string): Promise<void> {
  await measure(from).click();
  await measure(to).click();
  await button(`Marcar ${from} a ${to} como parte`).click();
  await button(name).click();
  await button(`Parte ${name}, compassos ${from} a ${to}`).waitFor();
}

/** Picks something from the menu of the chosen part. */
async function partAction(name: string): Promise<void> {
  await button('Ações da parte').click();
  await page.getByRole('dialog').getByRole('button', { name, exact: true }).click();
}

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

describe('parts of a song', () => {
  it('are marked from the score, repeated from the map, renamed and taken out', async () => {
    await markPart(1, 2, 'A');
    const [first, second, third, ...rest] = NOTES;
    await expectSaved([`A| ${first}`, second, `| ${third}`, ...rest]);

    // It is the loop already, and another click goes back to the whole piece
    const part = button('Parte A, compassos 1 a 2');
    expect(await part.getAttribute('aria-pressed')).toBe('true');
    await part.click();
    await expect.poll(() => part.getAttribute('aria-pressed')).toBe('false');
    await part.click();
    await button('Repetindo 1 a 2').waitFor();

    await partAction('Renomear…');
    await page.getByLabel('Outro nome').fill('Riff');
    await page.keyboard.press('Enter');
    await expectSaved([`Riff| ${first}`, second, `| ${third}`, ...rest]);
    await partAction('Desmarcar');
    await expectSaved(NOTES);
    await button('Desfazer').click();
    await expectSaved([`Riff| ${first}`, second, `| ${third}`, ...rest]);
  });

  it('open their menus inside the window', async () => {
    const expectInside = async () => {
      const { x, width } = (await page.getByRole('dialog').boundingBox())!;
      expect(x).toBeGreaterThanOrEqual(0);
      expect(x + width).toBeLessThanOrEqual(page.viewportSize()!.width);
      await page.keyboard.press('Escape');
    };
    await markPart(1, 2, 'A');
    for (const width of [1366, 800]) {
      await page.setViewportSize({ width, height: 768 });
      await button('Ações da parte').click();
      await expectInside();
      await button('Ações da parte').click();
      await button('Renomear…').click();
      await expectInside();
    }
  });

  it('are copied to their repetitions, but for the measures left out', async () => {
    await markPart(1, 3, 'A');
    await markPart(5, 7, 'A');
    const before = saved();
    await button('Parte A, compassos 1 a 3').click();

    await partAction('Aplicar à outra parte A…');
    // The first measure is the same in both
    expect(await button('Compasso 5').count()).toBe(0);
    await button('Compasso 7').click();
    await button('Atualizar 1 compasso').click();
    await expectSaved(before.map((notes, i) => (i === 5 ? 'E2/1@A7' : notes!)));

    await button('Desfazer').click();
    await expectSaved(before as string[]);
  });

  it('are undone with the keyboard, with the review closed or open', async () => {
    const before = saved() as string[];
    const marked = [`A| ${before[0]}`, before[1], `| ${before[2]}`, ...before.slice(3)];
    await markPart(1, 2, 'A');
    await expectSaved(marked);
    await page.keyboard.press('Control+z');
    await expectSaved(before);
    await button('Parte A, compassos 1 a 2').waitFor({ state: 'detached' });

    await button('Corrigir notas').click();
    await markPart(1, 2, 'A');
    await expectSaved(marked);
    await page.keyboard.press('Control+z');
    await expectSaved(before);
  });

  it('stay in sight when the page is scrolled, without covering the music', async () => {
    const rows = Array.from({ length: 40 }, () => '  - notes: "D2/4@A5 E2@A7 D2@A5 A1@E5"\n');
    rows[0] = '  - { section: "A", notes: "D2/1@A5" }\n';
    rows[4] = '  - { section: "B", notes: "D2/1@A5" }\n';
    rows[36] = '  - { section: "A", notes: "D2/1@A5" }\n';
    fs.writeFileSync(file(), HEAD + rows.join(''));
    await page.reload();
    const bar = page.getByRole('region', { name: 'Partes da música' });
    await bar.waitFor();
    expect(await bar.textContent()).not.toContain('Clique em uma parte');

    const main = page.locator('.workspace-main');
    const topOf = async (target: typeof bar) => (await target.boundingBox())!.y;
    const bottomOf = async (target: typeof bar) => {
      const box = (await target.boundingBox())!;
      return box.y + box.height;
    };
    await measure(20).hover();
    await page.mouse.wheel(0, 600);
    await expect.poll(async () => Math.round((await topOf(bar)) - (await topOf(main)))).toBe(0);

    // It is still what it was, and the measure it goes to is not behind it
    await button('Parte A, compassos 37 a 40').click();
    await expect.poll(async () => (await topOf(measure(37))) < 900).toBe(true);
    await expect
      .poll(async () => (await topOf(measure(37))) >= (await bottomOf(bar)) - 1)
      .toBe(true);

    // Nor is the line being played
    await main.evaluate((el) => el.scrollTo(0, 0));
    await button('Tocar').click();
    await expect
      .poll(async () => {
        const top = await topOf(measure(37));
        return top >= (await bottomOf(bar)) - 1 && top < 700;
      })
      .toBe(true);
    await button('Pausar').click();

    // Under the review panel, and not over it
    await button('Corrigir notas').click();
    const panel = page.getByRole('region', { name: 'Corrigir notas' });
    await measure(20).hover();
    await page.mouse.wheel(0, 600);
    await expect
      .poll(async () => Math.abs((await topOf(bar)) - (await bottomOf(panel))) <= 1)
      .toBe(true);

    // With little room, the music comes first
    const covered = (await bottomOf(bar)) - (await topOf(main));
    const height = (await main.boundingBox())!.height;
    expect(covered).toBeLessThan(height / 2);
    await page.setViewportSize({ width: 1280, height: Math.round(900 - height + covered * 1.8) });
    await expect.poll(async () => (await bottomOf(bar)) < (await topOf(main))).toBe(true);
  });

  it('are pasted elsewhere as the same part', async () => {
    await markPart(1, 2, 'A');
    const before = saved() as string[];
    await partAction('Copiar parte');
    await page.getByText('Clique no compasso onde ela deve começar').waitFor();
    await measure(5).click();
    await button('Colar em 5 a 6').click();
    const pasted = [...before];
    pasted.splice(4, 3, 'A| D2/1@A5', 'E2/1@A7', '| A1/1@E5');
    await expectSaved(pasted);
    const copy = button('Parte A, compassos 5 a 6');
    await expect.poll(() => copy.getAttribute('aria-pressed')).toBe('true');
    // Ready for the next place
    await page.getByText('Clique no compasso onde ela deve começar').waitFor();
    // They are the same part from then on
    await button('Ações da parte').click();
    await button('Aplicar à outra parte A…').waitFor();
    await page.keyboard.press('Escape');
    // Notes and name are undone together
    await button('Desfazer').click();
    await expectSaved(before);

    const item = (text: string) => page.getByRole('menuitem').filter({ hasText: text });
    await measure(8).click({ button: 'right' });
    expect(await item('Colar parte A').isDisabled()).toBe(true);
    await page.keyboard.press('Escape');
    await measure(7).click({ button: 'right' });
    await item('Colar parte A em 7 a 8').click();
    await expectSaved([...before.slice(0, 6), 'A| D2/1@A5', 'E2/1@A7']);
  });

  it('are reviewed without going to the rest of the music', async () => {
    fs.writeFileSync(
      file(),
      `${HEAD}${[
        'section: "A", notes: "D2/1@A5"',
        'notes: "E2/2@A7 G2@D5", review: [0, 2]',
        'section: "", notes: "G2/1@D5", review: [0]',
      ]
        .map((text) => `  - { ${text} }\n`)
        .join('')}`,
    );
    await page.reload();
    await button('Parte A, compassos 1 a 2').click();
    await partAction('Corrigir só esta parte');
    const panel = page.getByRole('region', { name: 'Corrigir notas' });
    await panel.getByText('Mi · compasso 2').waitFor();
    await panel.getByText('2 dúvidas na parte A').waitFor();
    await button('Está certa').click();
    await panel.getByText('Sol · compasso 2').waitFor();
    await button('Está certa').click();
    await panel.getByText('Nenhuma dúvida na parte A').waitFor();
    // The next one is out of the part, so it stays here
    await panel.getByText('Sol · compasso 2').waitFor();
    await partAction('Selecionar notas');
    await panel.getByText('3 notas · compassos 1 a 2').waitFor();

    await button('Só a parte A').click();
    await panel.getByText('1 dúvida', { exact: true }).waitFor();
    await button('Ir para a dúvida').click();
    await panel.getByText('Sol · compasso 3').waitFor();
  });

  it('are followed by the loop, the review and the copy when measures are taken out', async () => {
    const rows = NOTES.map((notes) => `notes: "${notes}"`);
    rows[0] = `section: "A", ${rows[0]}`;
    rows[4] = `section: "B", ${rows[4]}, review: [0]`;
    rows[7] = `section: "", ${rows[7]}`;
    fs.writeFileSync(file(), HEAD + rows.map((text) => `  - { ${text} }\n`).join(''));
    await page.reload();
    const panel = page.getByRole('region', { name: 'Corrigir notas' });
    const expectLoop = (first: number, last: number) =>
      expect.poll(() => loopRange(page), { timeout: 8000 }).toEqual([`${first - 1}`, `${last - 1}`]);

    await button('Parte B, compassos 5 a 7').click();
    await partAction('Copiar parte');
    await page.getByText('Parte B copiada').waitFor();
    await partAction('Corrigir só esta parte');
    await panel.getByText('Ré · compasso 5').waitFor();
    await expectLoop(5, 7);

    // One before it, and what is selected stays so
    await measure(2).locator('.score-measure-num').click({ button: 'right' });
    await page.getByRole('menuitem').filter({ hasText: 'Apagar compasso' }).click();
    await button('Parte B, compassos 4 a 6').waitFor();
    await expectLoop(4, 6);
    await panel.getByText('1 dúvida na parte B').waitFor();
    await panel.getByText('Ré · compasso 4').waitFor();
    await page.getByText('Parte B copiada').waitFor();

    // One of its own
    await page.keyboard.press('Shift+Delete');
    await button('Parte B, compassos 4 a 5').waitFor();
    await expectLoop(4, 5);
    await panel.getByText('na parte B').waitFor();
    await page.getByText('Parte B copiada').waitFor();

    await page.keyboard.press('Control+z');
    await expectLoop(4, 6);
    await panel.getByText('Ré · compasso 4').waitFor();
    await page.keyboard.press('Control+z');
    await button('Parte B, compassos 5 a 7').waitFor();
    await expectLoop(5, 7);
    await panel.getByText('1 dúvida na parte B').waitFor();
    await page.getByText('Parte B copiada').waitFor();
    // It is kept for the next visit
    await page.reload();
    await expectLoop(5, 7);
  });

  it('can be marked and updated with the review open', async () => {
    await markPart(1, 2, 'A');
    await markPart(5, 6, 'A');
    await button('Corrigir notas').click();
    const click = async (number: number, shift = false) => {
      const head = await measure(number).locator('.vf-notehead').first().boundingBox();
      if (shift) await page.keyboard.down('Shift');
      await page.mouse.click(head!.x + head!.width / 2, head!.y + head!.height / 2);
      if (shift) await page.keyboard.up('Shift');
    };
    await measure(7).scrollIntoViewIfNeeded();
    await click(7);
    await click(8, true);
    await button('Marcar 7 a 8 como parte').click();
    await button('B').click();
    await button('Parte B, compassos 7 a 8').waitFor();

    // A single note is enough to say which part
    await measure(2).scrollIntoViewIfNeeded();
    await click(2);
    await partAction('Aplicar à outra parte A…');
    await button('Atualizar 1 compasso').click();
    await expect.poll(() => saved()[5], { timeout: 10_000 }).toBe('E2/1@A7');
  });
});
