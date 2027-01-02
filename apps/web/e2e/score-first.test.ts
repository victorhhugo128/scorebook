import fs from 'node:fs';
import path from 'node:path';
import type { Locator, Page } from 'playwright-core';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { openPage, startApp, type TestApp } from './app';
import { bassStudy, loopField, pauseButton, playButton } from './player';

const LONG = Array.from({ length: 40 }, () => 'D2/4@A5 E2@A7 D2@A5 A1@E5');
/** The hand has to go five frets away and back. */
const HARD = 'A1/16@E5 D2@E10 A1@E5 D2@E10 r/4 r/2';

let app: TestApp;
let page: Page;
let crashes: string[];

beforeAll(async () => {
  app = await startApp({
    longo: bassStudy('Longo', 240, LONG),
    curto: bassStudy('Curto', 100, LONG.slice(0, 2)),
    acordes: bassStudy('Acordes', 100, ['C2/1@A3']).replace('{ notes', '{ chord: "C7", notes'),
    folha: bassStudy('Folha', 100, ['C2/1@A3', 'C2/1@A3']).replaceAll('{ notes', '{ chord: "C7", notes'),
    dificil: bassStudy('Difícil', 100, [...LONG.slice(0, 29), HARD, ...LONG.slice(0, 9)]),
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

  it('leaves the controls large enough to be reached for', async () => {
    await open('longo', 1366, 768);
    for (const name of ['Avaliar', 'Exibir', 'Tocar', 'Loop']) {
      const button = page.getByRole('button', { name, exact: true });
      expect((await button.boundingBox())!.height, name).toBeGreaterThanOrEqual(36);
    }
    expect((await page.getByLabel('Controle de BPM').boundingBox())!.height).toBe(24);
  });

  it('never covers the line being played', async () => {
    await open('longo', 1366, 768);
    await (await loopField(page, 'inicial')).selectOption({ label: '21' });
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

  it('is adjusted in the menu of the page', async () => {
    await open('longo', 1366, 768);
    await page.getByRole('button', { name: 'Exibir' }).click();
    const panel = page.getByRole('dialog', { name: 'Exibir' });
    // All of it over the neck, without scrolling
    expect(await panel.evaluate((el) => el.scrollHeight - el.clientHeight)).toBe(0);
    expect(await bottomOf(panel)).toBeLessThan(768);
    await panel.getByLabel('Região').selectOption('Casas 0–5');
    expect(await panel.getByLabel('Região').inputValue()).toBe('0-5');
  });
});

describe('the notes marked on the neck', () => {
  const layer = async () => {
    await page.getByRole('button', { name: 'Exibir' }).click();
    const value = await page.getByLabel('Notas marcadas').inputValue();
    await page.keyboard.press('Escape');
    return value;
  };

  it('are the ones of the chord, until the whole scale is asked for', async () => {
    await open('acordes', 1366, 768);
    expect(await layer()).toBe('tetrad');
    await neck().getByText('7ª', { exact: true }).waitFor();
    expect(await neck().getByText('Escala', { exact: true }).count()).toBe(0);

    await page.getByRole('button', { name: 'Exibir' }).click();
    await page.getByLabel('Notas marcadas').selectOption('Escala completa');
    await neck().getByText('Escala', { exact: true }).waitFor();
    await page.reload();
    await neck().getByText('Escala', { exact: true }).waitFor();
    expect(await layer()).toBe('all');
  });

  it('stay as they were saved before the tetrad was the start', async () => {
    await page.goto(app.url);
    await page.evaluate(() =>
      localStorage.setItem(
        'epart-fretboard-v1',
        JSON.stringify({ region: '0-5', labels: 'auto', layer: 'all' }),
      ),
    );
    await page.reload();
    await open('acordes', 1366, 768);
    expect(await layer()).toBe('all');
  });
});

describe('the theme with a sheet of paper', () => {
  it('is dark around the score, which keeps the colors of the paper', async () => {
    await open('folha', 1366, 768);
    await page.getByRole('button', { name: 'Tema de cores' }).click();
    await page.getByRole('radio', { name: 'Estante' }).click();
    await page.keyboard.press('Escape');
    const lightness = (selector: string, property: 'color' | 'backgroundColor') =>
      page
        .locator(selector)
        .first()
        .evaluate((el, name) => {
          const [r, g, b] = getComputedStyle(el)[name].match(/[\d.]+/g)!.map(Number);
          return (r + g + b) / 3;
        }, property);
    await expect.poll(() => lightness('.score-card', 'backgroundColor')).toBeGreaterThan(230);
    expect(await lightness('.score-chord-symbol:not(.active-chord)', 'color')).toBeLessThan(60);
    expect(await lightness('.score-hint', 'color')).toBeLessThan(110);
    expect(await lightness('.page-title', 'color')).toBeGreaterThan(200);
    expect(await lightness('.chord-headline-symbol', 'color')).toBeGreaterThan(200);
  });
});

describe('the warnings of a study', () => {
  const button = (name: string | RegExp) => page.getByRole('button', { name });

  it('wait in a button, and lead to their measures', async () => {
    await open('dificil', 1366, 768);
    expect(await page.getByText('Troca de posição').count()).toBe(0);
    await button(/^\d+ avisos?$/).click();
    const list = page.getByRole('dialog', { name: 'Avisos de digitação' });
    await list.getByText('Troca de posição').first().waitFor();
    await list.getByRole('button', { name: 'Compasso 30' }).first().click();
    await list.waitFor({ state: 'detached' });
    await expect
      .poll(async () => {
        const [top, bottom] = [await topOf(measure(30)), await bottomOf(measure(30))];
        return top >= (await topOf(main())) && bottom <= (await topOf(neck()));
      })
      .toBe(true);
  });

  it('are not offered when there are none', async () => {
    await open('curto', 1366, 768);
    await button('Mais ações').waitFor();
    expect(await button(/avisos?$/).count()).toBe(0);
  });
});

describe('opening a song', () => {
  it('shows its first measure whole on a laptop, also with a stretch chosen', async () => {
    const parts = LONG.map((notes, i) => {
      const section = i % 4 === 0 && i < 12 ? 'section: "Intro", ' : i === 12 ? 'section: "", ' : '';
      return `  - { ${section}notes: "${i === 29 ? HARD : notes}" }\n`;
    });
    const head = bassStudy('Canção', 100, []);
    fs.writeFileSync(
      path.join(app.dataDir, 'repertoire', 'cancao.epart.yaml'),
      `${head}${parts.join('')}`,
    );
    for (const [width, height] of [[1366, 768], [1440, 900]]) {
      await open('repertorio%2Fcancao', width, height);
      await page.getByRole('button', { name: /avisos?$/ }).waitFor();
      const isWhole = async () =>
        (await topOf(measure(1))) >= (await topOf(main())) &&
        (await bottomOf(measure(1))) <= (await topOf(neck()));
      await expect.poll(isWhole, { message: `${width}` }).toBe(true);
      const top = await topOf(measure(1));
      await measure(2).click();
      await page.getByRole('button', { name: 'Marcar 2 como parte' }).waitFor();
      expect(await isWhole(), `${width}, with a stretch`).toBe(true);
      expect(await topOf(measure(1))).toBe(top);
      await page.getByTitle('Voltar a repetir a música toda').click();
    }
  });
});
