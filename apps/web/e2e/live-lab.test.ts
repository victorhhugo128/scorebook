import fs from 'node:fs';
import path from 'node:path';
import type { Page } from 'playwright-core';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { openPage, startApp, type TestApp } from './app';
import {
  bassStudy,
  bpm,
  chordsField,
  expectPosition,
  expectStopped,
  openLabPart,
  pauseButton,
  position,
  toggleDisplay,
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
/** What comes after the progression being played. */
const next = () => page.getByRole('status').filter({ hasText: 'A seguir em' });

const expectChords = (wanted: string[]) =>
  expect.poll(chords, { timeout: 10_000 }).toEqual(wanted);

/** The first progression is drawn at random, so the tests that need to know it write their own. */
async function write(text: string): Promise<void> {
  await (await chordsField(page)).fill(text);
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
    await openLabPart(page, 'Tocadas nesta sessão');
    await page.getByTitle('Tocar de novo').first().click();
    await expectChords(first);

    // With the keyboard too, but not while the chords are being written
    await (await chordsField(page)).press('g');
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
    // Only the notes, until the rest is asked for
    await expect.poll(() => chart().locator('.backing-voicing').allTextContents()).toEqual([
      'Fá Lá Dó',
      'Sol Si Ré',
      'Sol Dó Mi',
      'Lá Dó Fá',
    ]);
    await toggleDisplay(page, 'Função, escala e inversão');
    await chart().getByText('F lídio').first().waitFor();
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
    await button(/^Prontas/).click();
    await button(/Campo Harmônico Menor/).click();
    await expect.poll(() => title().textContent()).toMatch(/em Cm$/);
    await write('| Cm7 | Fm7 | G7 |');
    await expectChords(['Cm7', 'Fm7', 'G7']);
    expect(await title().textContent()).toBe('Cifra livre em Cm');
    await page.getByText(/^Dó menor · /).waitFor();

    // The harmony picked afterwards is what counts
    await button('Gerador').click();
    await settings().getByLabel('Harmonia').selectOption('Maior');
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
    await settings().getByLabel('No fim do loop').selectOption('+1 semitom');
    await settings().getByLabel('Mudar a cada').selectOption('1 volta');
    await next().getByText('no fim desta volta').waitFor();
    await button('Tocar').click();
    await expectChords(['Ebm7', 'Ab7']);
    await expectChords(['Em7', 'A7']);
    expect(await pauseButton(page).count()).toBe(1);
    expect(await bpm(page).inputValue()).toBe('200');
  });

  describe('comparing chords', () => {
    const panel = () => page.getByRole('region', { name: 'Comparar acordes' });
    const pick = (name: string | RegExp) => panel().getByRole('button', { name, exact: true });
    const version = (letter: 'A' | 'B') =>
      panel()
        .getByRole('group', { name: 'Versão que toca' })
        .getByRole('button')
        .nth(letter === 'A' ? 0 : 1);
    const guideBass = () => settings().getByLabel('Baixo-Guia');
    const compare = async (measure: number, item: string) => {
      await chart().locator(`[data-measure="${measure - 1}"]`).click({ button: 'right' });
      await page.getByRole('menuitem', { name: item }).click();
      await panel().waitFor();
    };
    const original = ['F', 'G', 'C', 'F', 'Dm', 'G'];
    const swapped = ['F', 'G', 'Am', 'F', 'Dm', 'G'];

    beforeEach(async () => {
      await write('| F | G | C | F | Dm | G |');
      await expectChords(original);
      await settings().getByText('Som e instrumento').click();
    });

    it('plays one version and then the other, without stopping', async () => {
      await bpm(page).fill('200');
      await compare(3, 'Comparar C com…');
      // Nothing changes until there is something to compare with
      expect(await version('A').count()).toBe(0);
      expect(await guideBass().inputValue()).toBe('off');

      await pick(/^Am/).click();
      await pauseButton(page).waitFor();
      await button('Repetindo 2 a 4').waitFor();
      expect(await guideBass().inputValue()).toBe('roots');
      expect(await version('A').textContent()).toContain('CI2ª inversão');
      expect(await version('B').textContent()).toContain('AmVIm');
      await expectChords(swapped);
      await expectChords(original);
      await expectChords(swapped);
      expect(await pauseButton(page).count()).toBe(1);

      // Only one of them, in the whole progression
      await version('B').click();
      await panel().getByLabel('Só a passagem').click();
      await button('Repetindo 2 a 4').waitFor({ state: 'detached' });
      await expectPosition(page, /^1 \/ 6/);
      await expectPosition(page, /^6 \/ 6/);
      await expectPosition(page, /^2 \/ 6/);
      expect(await chords()).toEqual(swapped);

      await button('Fechar a comparação').click();
      await expectChords(original);
      // Given back right after the chords change
      await expect.poll(() => guideBass().inputValue()).toBe('off');
      expect(await pauseButton(page).count()).toBe(1);
    });

    it('keeps the other chord when asked, and puts the loop back', async () => {
      await compare(3, 'Comparar C com…');
      await panel().getByLabel('Outra cifra').fill('Xyz');
      await pick('Comparar').click();
      await panel().getByRole('alert').filter({ hasText: 'Cifra não reconhecida: Xyz' }).waitFor();
      await panel().getByLabel('Outra cifra').fill('Am');
      await pick('Comparar').click();
      await button('Repetindo 2 a 4').waitFor();

      await pick('Ficar com Am').click();
      await panel().waitFor({ state: 'detached' });
      await expectChords(swapped);
      await button('Repetindo 2 a 4').waitFor({ state: 'detached' });
      expect(await (await chordsField(page)).inputValue()).toBe('| F | G | Am | F |\n| Dm | G |');
      expect(await guideBass().inputValue()).toBe('off');
      await openLabPart(page, 'Tocadas nesta sessão');
      await page.getByTitle('Tocar de novo').filter({ hasText: '| F | G | C | F | Dm | G |' }).waitFor();
    });

    it('plays the whole progression again after the comparison', async () => {
      await bpm(page).fill('240');
      await compare(3, 'Comparar C com…');
      await pick(/^Am/).click();
      await version('B').click();
      await expectChords(swapped);
      // The chords change at the same time as the loop
      await button('Fechar a comparação').click();
      await expectChords(original);
      await expectPosition(page, /^6 \/ 6/);

      await compare(3, 'Comparar C com…');
      await pick(/^Am/).click();
      await expectPosition(page, /^2 \/ 6/);
      await pick('Ficar com Am').click();
      await expectChords(swapped);
      await expectPosition(page, /^6 \/ 6/);
    });

    it('hears another bass and another color, and tells what changes', async () => {
      const change = () => panel().locator('.compare-change').textContent();
      const played = chart().locator('[data-measure="2"] .backing-voicing');
      await compare(3, 'Comparar C com…');
      const before = await played.textContent();
      // One kind at a time
      expect(await pick('C/E 3ª no baixo').count()).toBe(0);
      await pick('Outro baixo').click();
      await pick('C/E 3ª no baixo').click();
      await version('B').click();
      await expectChords(['F', 'G', 'C/E', 'F', 'Dm', 'G']);
      expect(await change()).toBe('Nota do baixo: Dó → Mi. Cama: igual.');
      expect(await played.textContent()).toBe(before);
      expect(await guideBass().inputValue()).toBe('roots');

      await pick('Outra cor').click();
      await pick(/^Csus4/).click();
      await expect.poll(change).toBe('Nota do baixo: a mesma. Cama: Mi → Fá; ficam Sol e Dó.');
      await pick('Do tom').click();
      await pick(/^Am VIm/).click();
      await expect.poll(change).toBe('Nota do baixo: Dó → Lá. Cama: Sol → Lá; ficam Dó e Mi.');
    });

    it('gives back the guide bass, unless the player picked another', async () => {
      await compare(3, 'Comparar C com…');
      await pick(/^Am/).click();
      await expect.poll(() => guideBass().inputValue()).toBe('roots');
      await guideBass().selectOption('walking');
      await pick('Outra posição').click();
      await pick('1ª inversão').click();
      await expect.poll(() => version('B').textContent()).toContain('1ª inversão');
      expect(await guideBass().inputValue()).toBe('walking');
      // The position asked for in the whole progression leaves nothing to compare
      await settings().getByLabel('Posição dos acordes').selectOption('1ª inversão');
      await version('B').waitFor({ state: 'detached' });
      await button('Repetindo 2 a 4').waitFor({ state: 'detached' });
      await button('Fechar a comparação').click();
      expect(await guideBass().inputValue()).toBe('walking');
    });

    it('plays the same chord in another position, leaving the bass to the player', async () => {
      await compare(3, 'Comparar C com…');
      await pick('Outra posição').click();
      await pick('1ª inversão').click();
      await version('B').click();
      await expect.poll(() => version('B').textContent()).toContain('1ª inversão · Mi Sol Dó');
      const played = chart().locator('[data-measure="2"] .backing-voicing');
      await expect.poll(() => played.textContent()).toBe('Mi Sol Dó');
      expect(await guideBass().inputValue()).toBe('off');
      expect(await panel().getByRole('button', { name: /^Ficar com/ }).count()).toBe(0);
    });

    it('ends with another progression, and when the player leaves', async () => {
      await compare(6, 'Comparar G com…');
      await pick(/^Em IIIm/).click();
      await button('Repetindo 5 a 6').waitFor();
      await (await chordsField(page)).fill('| Dm7 | G7 | Cmaj7 |');
      await button('Tocar na próxima volta').click();
      await panel().waitFor({ state: 'detached' });
      await expectChords(['Dm7', 'G7', 'Cmaj7']);
      expect(await page.getByRole('button', { name: /^Repetindo/ }).count()).toBe(0);

      await compare(1, 'Comparar Dm7 com…');
      await pick(/^Fmaj7/).click();
      await version('B').waitFor();
      await link('Praticar').click();
      await page.getByRole('heading', { name: 'Meu estudo' }).waitFor();
      await expectPosition(page, '1 / 3');
      expect(await page.getByRole('button', { name: /^Repetindo/ }).count()).toBe(0);
      await link('Toque Livre').click();
      await expectChords(['Dm7', 'G7', 'Cmaj7']);
      expect(await panel().count()).toBe(0);
      expect(await guideBass().inputValue()).toBe('off');
      // The loop from before the comparison waits too, and not the one of the passage
      expect(await page.getByRole('button', { name: /^Repetindo/ }).count()).toBe(0);
    });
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

  it('tells that the study was saved, even when the list takes long to come', async () => {
    let late = true;
    await page.route('**/api/studies', async (route) => {
      const response = await route.fetch();
      // Only the list asked for by the save, so the one asked for by the watcher comes first
      if (route.request().method() === 'GET' && late) {
        late = false;
        await new Promise((resolve) => setTimeout(resolve, 600));
      }
      await route.fulfill({ response });
    });
    await button('Salvar').click();
    await page.getByLabel('Nome do estudo').fill('Outro estudo');
    await button('Salvar na biblioteca').click();
    await page.locator('.toast').waitFor();
    // After both lists came
    await page.waitForTimeout(1200);
    expect(await page.locator('.toast').textContent()).toBe('Salvo: outro-estudo.epart.yaml');
  });
});
