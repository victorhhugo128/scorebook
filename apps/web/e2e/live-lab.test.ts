import fs from 'node:fs';
import path from 'node:path';
import type { Page } from 'playwright-core';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { openPage, startApp, type TestApp } from './app';
import {
  bassStudy,
  bpm,
  expectPosition,
  expectStopped,
  pauseButton,
  position,
} from './player';

let app: TestApp;
let page: Page;
let crashes: string[];

beforeAll(async () => {
  app = await startApp({ baixo: bassStudy('Meu estudo', 90, ['D2/1@A5', 'E2/1@A7', 'G2/1@D5']) });
});

afterAll(() => app?.stop());

beforeEach(async () => {
  crashes = [];
  page = await openPage(app, crashes);
  page.setDefaultTimeout(8000);
  await page.goto(`${app.url}#/praticar/baixo`);
  await link('Toque Livre').click();
  await chart().waitFor();
});

afterEach(async () => {
  await page.context().close();
  expect(crashes).toEqual([]);
});

const button = (name: string | RegExp) => page.getByRole('button', { name, exact: true });
const link = (name: string) => page.getByRole('link', { name, exact: true });
const chart = () => page.getByRole('region', { name: 'Grade harmônica' });
const settings = () => page.getByRole('complementary', { name: 'Ajustes do Toque Livre' });
const chords = () => chart().locator('.backing-chord-symbol').allTextContents();
const title = () => page.getByRole('heading', { level: 1 });
const chordsField = () => page.getByLabel('Cifras', { exact: true });
/** What comes after the progression being played. */
const next = () => page.getByRole('status').filter({ hasText: 'A seguir em' });

const expectChords = (wanted: string[]) =>
  expect.poll(chords, { timeout: 10_000 }).toEqual(wanted);

/** The first progression is drawn at random, so the tests that need to know it write their own. */
async function write(text: string): Promise<void> {
  await chordsField().fill(text);
  await button('Aplicar').click();
}

describe('Toque Livre', () => {
  it('opens with a progression ready to play and draws others', async () => {
    expect(await link('Toque Livre').getAttribute('aria-current')).toBe('page');
    await expect.poll(() => title().textContent()).toMatch(/^Progressão Maior em C/);
    // A measure may have two chords
    expect(await chart().locator('[data-measure]').count()).toBe(8);
    await expectPosition(page, '1 / 8');

    const first = await chords();
    await button('Gerar progressão').click();
    await expect.poll(chords, { timeout: 8000 }).not.toEqual(first);
    // The one before can be played again
    await page.getByTitle('Tocar de novo').first().click();
    await expectChords(first);

    // With the keyboard too, but not while the chords are being written
    await chordsField().press('g');
    await button('Descartar').click();
    expect(await chords()).toEqual(first);
    await title().click();
    await page.keyboard.press('g');
    await expect.poll(chords, { timeout: 8000 }).not.toEqual(first);
    await button('Atalhos de teclado').click();
    await page.getByText('Gerar outra progressão', { exact: true }).waitFor();
  });

  it('plays the chords written by the player, in the key and with the sound asked for', async () => {
    const before = await chords();
    await write('| Xyz | G7 |');
    await page.getByRole('alert').filter({ hasText: 'Cifra(s) não reconhecida(s): Xyz' }).waitFor();
    expect(await chords()).toEqual(before);

    await write('| Dm7 | G7 | Cmaj7 |');
    await expectChords(['Dm7', 'G7', 'Cmaj7']);
    expect(await title().textContent()).toBe('Cifra livre em C');
    await expectPosition(page, '1 / 3');

    await button('D').click();
    await expectChords(['Em7', 'A7', 'Dmaj7']);
    expect(await title().textContent()).toBe('Cifra livre em D');
    expect(await button('D').getAttribute('aria-pressed')).toBe('true');

    await settings().getByText('Som e instrumento').click();
    await settings().getByLabel('Instrumento', { exact: true }).selectOption('bass_4_eadg');
    await page.getByRole('region', { name: 'Braço (Baixo 4 cordas)' }).waitFor();
    await expectChords(['Em7', 'A7', 'Dmaj7']);
  });

  it('tells in which position each chord is played', async () => {
    const positions = () => chart().locator('.backing-voicing span:first-child').allTextContents();
    const notes = () => chart().locator('.backing-voicing span:last-child').allTextContents();
    await write('| F | G | C | F |');
    await expect.poll(positions).toEqual(['Fundamental', 'Fundamental', '2ª inversão', '1ª inversão']);
    expect(await notes()).toEqual(['Fá Lá Dó', 'Sol Si Ré', 'Sol Dó Mi', 'Lá Dó Fá']);

    await settings().getByText('Som e instrumento').click();
    await settings().getByLabel('Posição dos acordes').selectOption('1ª inversão');
    await expect.poll(notes).toEqual(['Lá Dó Fá', 'Si Ré Sol', 'Mi Sol Dó', 'Lá Dó Fá']);
    expect(new Set(await positions())).toEqual(new Set(['1ª inversão']));
    await settings().getByText('A posição é a da cama').waitFor();
    // It is of the sound, and not of the progression
    await write('| Dm7 |');
    await expect.poll(notes).toEqual(['Fá Lá Dó Ré']);
    // Without the comping there is no position to tell
    await settings().getByLabel('Cama Harmônica').selectOption('Sem harmonia');
    await expect.poll(positions).toEqual([]);
  });

  it('keeps the minor key of a preset when its chords are edited', async () => {
    await button(/^Presets/).click();
    await button(/Campo Harmônico Menor/).click();
    await expect.poll(() => title().textContent()).toMatch(/em Cm$/);
    await write('| Cm7 | Fm7 | G7 |');
    await expectChords(['Cm7', 'Fm7', 'G7']);
    expect(await title().textContent()).toBe('Cifra livre em Cm');
    await page.getByText(/^Dó menor · /).waitFor();

    // The harmony picked afterwards is what counts
    await button('Gerador').click();
    await button('Maior').click();
    await write('| C | F | G7 |');
    await expectChords(['C', 'F', 'G7']);
    await page.getByText(/^Dó maior · /).waitFor();
  });

  it('keeps the next progression waiting while the music plays', async () => {
    await write('| Dm7 | G7 |');
    await button('Tocar').click();
    await pauseButton(page).waitFor();

    await button('F').click();
    await next().getByText('| Gm7 | C7 |').waitFor();
    expect(await chords()).toEqual(['Dm7', 'G7']);
    await button('Cancelar').click();
    await next().waitFor({ state: 'detached' });

    await button('F').click();
    await button('Entrar agora').click();
    await expectChords(['Gm7', 'C7']);
    expect(await next().count()).toBe(0);
    // It goes on from the first measure, without another count-in
    await pauseButton(page).waitFor();
    await expectPosition(page, /^1 \/ 2/);
  });

  it('changes the progression when the loop closes, without stopping', async () => {
    await write('| Dm7 | G7 |');
    await bpm(page).fill('200');
    await button('+1 semitom').click();
    await button('1 volta').click();
    await next().getByText('no fim desta volta').waitFor();
    await button('Tocar').click();
    await expectChords(['Ebm7', 'Ab7']);
    await expectChords(['Em7', 'A7']);
    expect(await pauseButton(page).count()).toBe(1);
    expect(await bpm(page).inputValue()).toBe('200');
  });

  it('goes quiet when the player leaves, and keeps the progression for when they come back', async () => {
    await write('| Dm7 | G7 |');
    await button('Tocar').click();
    await expect.poll(() => position(page).textContent(), { timeout: 10_000 }).toBe('2 / 2');
    await link('Biblioteca').click();
    await page.getByRole('heading', { name: 'Biblioteca' }).waitFor();
    // Without the bar there would be nothing to stop it with
    expect(await page.getByRole('contentinfo').count()).toBe(0);
    await link('Toque Livre').click();
    await expectChords(['Dm7', 'G7']);
    await expectStopped(page);
    await expectPosition(page, '1 / 2');

    // The study has a tempo and a place of its own
    await button('Tocar').click();
    await pauseButton(page).waitFor();
    await link('Praticar').click();
    await page.getByRole('heading', { name: 'Meu estudo' }).waitFor();
    await page.locator('.score-measure-wrapper').first().waitFor();
    await expectStopped(page);
    await expectPosition(page, '1 / 3');
    expect(await bpm(page).inputValue()).toBe('90');
  });

  it('saves what is playing as a study, with the tempo of the moment', async () => {
    const studies = () => fs.readdirSync(path.join(app.dataDir, 'studies')).sort();
    expect(studies()).toEqual(['baixo.epart.yaml']);
    await write('| Dm7 | G7 |');
    await bpm(page).fill('77');
    await button('Salvar').click();
    await page.getByLabel('Nome do estudo').fill('Meu estudo');
    await button('Salvar na biblioteca').click();
    await page.getByText('Salvo: meu-estudo-2.epart.yaml').waitFor();
    expect(studies()).toEqual(['baixo.epart.yaml', 'meu-estudo-2.epart.yaml']);

    // The name was taken by another study
    await link('Biblioteca').click();
    await page.getByRole('link', { name: /^Meu estudo 2/ }).click();
    await page.getByRole('heading', { name: 'Meu estudo 2' }).waitFor();
    await expectChords(['Dm7', 'G7']);
    await expect.poll(() => bpm(page).inputValue()).toBe('77');
  });
});
