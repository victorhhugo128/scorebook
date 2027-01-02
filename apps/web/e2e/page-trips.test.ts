import fs from 'node:fs';
import path from 'node:path';
import type { Page } from 'playwright-core';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { openPage, startApp, type TestApp } from './app';
import { fakeAudio } from './fake-audio';
import {
  bassStudy,
  bpm,
  chooseAction,
  displaySwitch,
  expectPosition,
  expectStopped,
  pauseButton,
  playButton,
  position,
  toggleDisplay,
} from './player';

const NOTES = ['D2/4@A5 E2@A7 D2@A5 A1@E5', 'A1/1@E5', 'G2/1@D5', 'D2/1@A5'];
const STUDIES = {
  a: bassStudy('Primeiro', 120, NOTES),
  b: bassStudy('Segundo', 120, ['D2/1@A5', 'E2/1@A7']),
};

let app: TestApp;
let page: Page;
let crashes: string[];

beforeAll(async () => {
  app = await startApp(STUDIES);
});

afterAll(() => app?.stop());

const file = (id: string) => path.join(app.dataDir, 'studies', `${id}.epart.yaml`);
const button = (name: string | RegExp) => page.getByRole('button', { name, exact: true });
const link = (name: string) => page.getByRole('link', { name, exact: true });
const heading = (name: string) => page.getByRole('heading', { name, exact: true, level: 1 });
const measure = (number: number) => page.locator(`.score-card [data-measure="${number - 1}"]`);
const menuItem = (text: string) => page.getByRole('menuitem').filter({ hasText: text });
const review = () => page.getByRole('region', { name: 'Revisar notas' });
const next = () => page.getByRole('status').filter({ hasText: 'A seguir em' });

async function goTo(name: 'Biblioteca' | 'Toque Livre' | 'Praticar'): Promise<void> {
  await link(name).click();
  if (name === 'Biblioteca') await heading('Biblioteca').waitFor();
  else await measure(1).waitFor();
}

beforeEach(async () => {
  for (const [id, yaml] of Object.entries(STUDIES)) fs.writeFileSync(file(id), yaml);
  fs.rmSync(path.join(app.dataDir, 'progress.json'), { force: true });
  crashes = [];
  page = await openPage(app, crashes);
  page.setDefaultTimeout(8000);
  await fakeAudio(page, 'a', 0.06);
  await page.goto(`${app.url}#/praticar/a`);
  await measure(1).waitFor();
});

afterEach(async () => {
  await page.context().close();
  expect(crashes).toEqual([]);
});

describe('going to another page and back', () => {
  it('keeps the note under review, and what can be undone', async () => {
    const saved = () => fs.readFileSync(file('a'), 'utf-8');
    await button('Revisar notas').click();
    await measure(3).locator('.vf-notehead').first().click({ force: true });
    await review().getByText('Sol · compasso 3').waitFor();
    await expectPosition(page, '3 / 4');
    await page.keyboard.press('ArrowUp');
    await expect.poll(saved, { timeout: 10_000 }).not.toBe(STUDIES.a);
    await review().getByText('compasso 3').waitFor();

    for (const other of ['Biblioteca', 'Toque Livre'] as const) {
      await goTo(other);
      expect(await review().count()).toBe(0);
      await goTo('Praticar');
      await review().getByText('compasso 3').waitFor();
      // The music waits at the note, and not where the study begins
      await expectPosition(page, '3 / 4');
    }
    await page.keyboard.press('Control+z');
    await expect.poll(saved, { timeout: 10_000 }).toBe(STUDIES.a);
  });

  it('keeps a copied part ready to be pasted', async () => {
    fs.writeFileSync(
      file('a'),
      STUDIES.a
        .replace('{ notes: "D2/4', '{ section: "A", notes: "D2/4')
        .replace('{ notes: "A1/1', '{ section: "", notes: "A1/1'),
    );
    const part = button('Parte A, compassos 1');
    await part.click();
    await button('Ações da parte').click();
    await button('Copiar parte').click();
    await page.getByText('Clique no compasso onde ela deve começar').waitFor();
    await goTo('Toque Livre');
    // The other page has no parts, nor anything to paste
    await measure(2).click({ button: 'right' });
    await menuItem('Tocar daqui').waitFor();
    expect(await menuItem('Colar').count()).toBe(0);
    await page.keyboard.press('Escape');
    await goTo('Praticar');
    await measure(4).click({ button: 'right' });
    await menuItem('Colar parte A em 4').waitFor();
    // The menu belongs to the page it was opened in
    await page.goBack();
    await page.locator('.lab-panel').waitFor();
    expect(await page.getByRole('menu').count()).toBe(0);
  });

  it('keeps the assessment open, with the microphone off', async () => {
    await button('Avaliar').click();
    await button('Começar avaliação').click();
    await pauseButton(page).waitFor();
    await goTo('Biblioteca');
    await goTo('Praticar');
    await button('Ligar entrada').waitFor();
    await expect.poll(() => playButton(page).isEnabled()).toBe(true);
    expect(await bpm(page).isEnabled()).toBe(true);
    await button('Ligar entrada').click();
    await button('Começar avaliação').waitFor();
  });

  it('leaves the tempo and the loop of a training in its study', async () => {
    const loopEnd = page.getByLabel('Compasso final do loop', { exact: true });
    const settings = async () => [await bpm(page).inputValue(), await loopEnd.inputValue()];
    await goTo('Toque Livre');
    const inLab = await settings();
    await goTo('Praticar');
    await loopEnd.selectOption({ value: '0' });
    await button('Avaliar').click();
    const playing = page.evaluate(() => window.e2e.playLoop('mistakes'));
    await button('Começar avaliação').click();
    await playing;
    await button('Treinar o que errei').click();
    await expect.poll(settings).toEqual(['84', '0']);
    await goTo('Toque Livre');
    expect(await settings()).toEqual(inLab);
    await goTo('Praticar');
    expect(await settings()).toEqual(['120', '0']);
  });

  it('keeps the conversation with the AI, which waits out of sight', async () => {
    await measure(2).click();
    await chooseAction(page, 'Editar com IA');
    const message = page.getByLabel('Mensagem para a IA');
    await message.fill('mais fácil');
    await page.getByText('Alterar só o compasso 2').waitFor();
    await goTo('Toque Livre');
    expect(await message.isVisible()).toBe(false);
    await goTo('Praticar');
    expect(await message.isVisible()).toBe(true);
    expect(await message.inputValue()).toBe('mais fácil');
  });

  it('closes the list of studies', async () => {
    await goTo('Toque Livre');
    await goTo('Praticar');
    const list = page.getByRole('dialog', { name: 'Trocar de estudo' });
    await button('Trocar de estudo').click();
    await list.waitFor();
    await page.goBack();
    await list.waitFor({ state: 'detached' });
    await page.goForward();
    await heading('Primeiro').waitFor();
    expect(await list.count()).toBe(0);
  });

  it('keeps what comes next and what was played in the Toque Livre', async () => {
    await goTo('Toque Livre');
    await page.getByLabel('Cifras', { exact: true }).fill('| Dm7 | G7 |');
    await button('Aplicar').click();
    await expectPosition(page, '1 / 2');
    const played = page.getByTitle('Tocar de novo');
    expect(await played.count()).toBe(1);
    await bpm(page).fill('77');
    await playButton(page).click();
    await pauseButton(page).waitFor();
    await button('F').click();
    await next().getByText('| Gm7 | C7 |').waitFor();
    await goTo('Biblioteca');
    await goTo('Toque Livre');
    await next().getByText('| Gm7 | C7 |').waitFor();
    expect(await played.count()).toBe(1);
    // Paused, not stopped: this page and the last one that played are the same
    await playButton(page).waitFor();
    expect(await bpm(page).inputValue()).toBe('77');

    // The study in between has a tempo of its own
    await goTo('Praticar');
    expect(await bpm(page).inputValue()).toBe('120');
    await goTo('Toque Livre');
    expect(await bpm(page).inputValue()).toBe('77');
  });

  it('keeps the mixer, the loop and the ramp of the Toque Livre', async () => {
    const loopEnd = page.getByLabel('Compasso final do loop', { exact: true });
    const settings = async () => [
      await loopEnd.inputValue(),
      await button(/^Mixer/).textContent(),
      await button(/^Treino/).textContent(),
    ];
    const inStudy = await settings();
    await goTo('Toque Livre');
    await loopEnd.selectOption({ value: '3' });
    await button(/^Mixer/).click();
    await page.getByTitle('Mutar Ritmo').click();
    await page.keyboard.press('Escape');
    await button(/^Treino/).click();
    await page.getByText('Rampa de BPM').click();
    await page.keyboard.press('Escape');
    const inLab = await settings();
    expect(inLab[0]).toBe('3');
    expect(inLab[1]).toContain('Ritmo');
    expect(inLab[2]).toContain('Rampa');

    await goTo('Praticar');
    await expect.poll(settings).toEqual(inStudy);
    await goTo('Toque Livre');
    await expect.poll(settings).toEqual(inLab);
    await goTo('Biblioteca');
    await goTo('Toque Livre');
    await expect.poll(settings).toEqual(inLab);
  });
});

describe('the menu of the score in the Toque Livre', () => {
  it('plays from a measure and repeats it', async () => {
    await goTo('Toque Livre');
    await measure(3).click({ button: 'right' });
    await menuItem('Repetir este compasso').click();
    await page.getByLabel('Compasso inicial do loop').waitFor();
    await expect
      .poll(() => page.getByLabel('Compasso final do loop').inputValue(), { timeout: 8000 })
      .toBe('2');
    await expectPosition(page, '3 / 8');
    // Out of the loop, which gives way to it
    await measure(5).click({ button: 'right' });
    await menuItem('Tocar daqui').click();
    await pauseButton(page).waitFor();
    expect(await position(page).textContent()).toMatch(/^5 \/ 8/);
    expect(await page.getByLabel('Compasso inicial do loop').inputValue()).toBe('0');
  });

  it('has its first choice in the number of the measure', async () => {
    await goTo('Toque Livre');
    await button('Tocar do compasso 5').click();
    await pauseButton(page).waitFor();
    expect(await position(page).textContent()).toMatch(/^5 \/ 8/);
  });
});

describe('what the browser keeps', () => {
  it('opens the last study, and shows it as it was shown', async () => {
    await page.evaluate(() => {
      localStorage.setItem('epart-last-study-v1', 'b');
      // As an older version saved it, without the choices that did not exist yet
      localStorage.setItem('epart-scaffolding-v1', '{"showTab":false}');
    });
    await goTo('Biblioteca');
    await page.reload();
    await page.goto(`${app.url}#/praticar`);
    await heading('Segundo').waitFor();
    expect(new URL(page.url()).hash).toBe('#/praticar/b');
    await button('Exibir').click();
    const isOn = (name: string) => displaySwitch(page, name).isChecked();
    expect([await isOn('Partitura'), await isOn('Tablatura')]).toEqual([true, false]);
    await page.keyboard.press('Escape');
    await toggleDisplay(page, 'Partitura');
    await page.getByTitle('Estudo anterior: Primeiro').click();
    await heading('Primeiro').waitFor();
    const kept = await page.evaluate(() => ({
      study: localStorage.getItem('epart-last-study-v1'),
      shown: JSON.parse(localStorage.getItem('epart-scaffolding-v1')!),
    }));
    expect(kept.study).toBe('a');
    expect(kept.shown).toMatchObject({ showScore: false, showTab: false, showFretboard: true });
  });
});

describe('printing', () => {
  it('pauses the music, which the dialog would freeze, and puts the page back', async () => {
    await page.evaluate(() => {
      window.print = () => {
        document.documentElement.dataset.printed = document.title;
      };
    });
    await page.keyboard.press('Shift+Space');
    await pauseButton(page).waitFor();
    await chooseAction(page, 'Exportar PDF');
    await expect
      .poll(() => page.evaluate(() => document.documentElement.dataset.printed), { timeout: 8000 })
      .toBe('Primeiro');
    await playButton(page).waitFor();
    expect(await page.locator('.print-sheet').count()).toBe(1);
    await page.evaluate(() => window.dispatchEvent(new Event('afterprint')));
    await page.locator('.print-sheet').waitFor({ state: 'detached' });
    await page.keyboard.press('r');
    await expectStopped(page);
  });
});
