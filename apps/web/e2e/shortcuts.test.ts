import fs from 'node:fs';
import path from 'node:path';
import type { Page } from 'playwright-core';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { openPage, startApp, type TestApp } from './app';
import { fakeAudio } from './fake-audio';
import {
  bassStudy,
  bpm,
  expectPosition,
  expectStopped,
  pauseButton,
  playButton,
  position,
  positionsUntil,
  stopButton,
} from './player';

const NOTES = ['D2/4@A5 E2@A7 D2@A5 A1@E5', 'A1/1@E5', 'G2/1@D5', 'D2/1@A5'];
const STUDY = bassStudy('Teste', 120, NOTES);

let app: TestApp;
let page: Page;
let crashes: string[];

beforeAll(async () => {
  app = await startApp({ baixo: STUDY });
});

afterAll(() => app?.stop());

const file = () => path.join(app.dataDir, 'studies', 'baixo.epart.yaml');
const button = (name: string | RegExp) => page.getByRole('button', { name, exact: true });
const press = (key: string) => page.keyboard.press(key);

/** What the shortcuts change, as shown in the bar at the bottom. */
const settings = async () => ({
  bpm: await bpm(page).inputValue(),
  loop: await button('Loop').getAttribute('aria-pressed'),
  training: await page.getByTitle('Contagem, subdivisão, rampa de BPM e ritmo').textContent(),
  mixer: await page.getByTitle('Volume de cada instrumento').textContent(),
});
const INITIAL = { bpm: '120', loop: 'true', training: 'TreinoContagem', mixer: 'Mixer' };
const expectSettings = (changed: Partial<typeof INITIAL>) =>
  expect.poll(settings, { timeout: 8000 }).toEqual({ ...INITIAL, ...changed });

beforeEach(async () => {
  fs.writeFileSync(file(), STUDY);
  // The settings of the study that the last test left
  fs.rmSync(path.join(app.dataDir, 'progress.json'), { force: true });
  crashes = [];
  page = await openPage(app, crashes);
  page.setDefaultTimeout(8000);
  await fakeAudio(page, 'baixo', 0.06);
  await page.goto(`${app.url}#/praticar/baixo`);
  await page.locator('.score-measure-wrapper').first().waitFor();
});

afterEach(async () => {
  await page.context().close();
  expect(crashes).toEqual([]);
});

describe('keyboard shortcuts', () => {
  it('play, pause where the music is and go on, with a count-in only from the start', async () => {
    await expectStopped(page);
    await press('Space');
    await pauseButton(page).waitFor();
    const fromStart = await positionsUntil(page, /^2 \/ 4/);
    expect(fromStart.filter((text) => text.startsWith('Contagem'))).not.toEqual([]);
    expect(fromStart.slice(-2)).toEqual(['1 / 4', '2 / 4']);

    await press('Space');
    await playButton(page).waitFor();
    const paused = (await position(page).textContent())!;
    expect(paused).toMatch(/^[234] \/ 4/);
    expect(await stopButton(page).isDisabled()).toBe(false);

    await press('Space');
    await pauseButton(page).waitFor();
    const resumed = await positionsUntil(page, paused.startsWith('4') ? /^1 \/ 4/ : /^4 \/ 4/);
    expect(resumed[0]).toBe(paused);
    expect(resumed.filter((text) => text.startsWith('Contagem'))).toEqual([]);

    await press('r');
    await expectStopped(page);
    await expectPosition(page, '1 / 4');
  });

  it('play without the count-in, and go around the loop', async () => {
    await press('Shift+Space');
    await pauseButton(page).waitFor();
    const seen = await positionsUntil(page, /volta 2$/);
    expect(seen).toEqual(['1 / 4', '2 / 4', '3 / 4', '4 / 4', '1 / 4 · volta 2']);
    // The measure in the score and the note on the neck go along
    await page.locator('.score-card [data-measure="1"].is-current').waitFor();
    await expect
      .poll(() => page.locator('.fretboard-status').textContent(), { timeout: 10_000 })
      .toMatch(/^A1, casa 5 da corda E → G2/);
    // While it plays, it only pauses
    await press('Shift+Space');
    await playButton(page).waitFor();
    expect(await stopButton(page).isDisabled()).toBe(false);
  });

  it('change the tempo, the subdivision, the loop, the count-in and the mixer', async () => {
    await expectSettings({});
    await press('[');
    await expectSettings({ bpm: '115' });
    await press(']');
    await press(']');
    await expectSettings({ bpm: '125' });
    await press('[');

    await press('h');
    await expectSettings({ training: 'TreinoContagem · ½×' });
    await page.getByText('soa a 60').waitFor();
    await press('H');
    await expectSettings({});
    await press('d');
    await expectSettings({ training: 'TreinoContagem · 2×' });
    await page.getByText('soa a 240').waitFor();
    // From one straight to the other
    await press('h');
    await expectSettings({ training: 'TreinoContagem · ½×' });
    await press('d');
    await press('D');
    await expectSettings({});

    await press('l');
    await expectSettings({ loop: 'false' });
    await press('L');
    await press('c');
    await expectSettings({ training: 'Treino' });
    await press('C');
    await press('m');
    await expectSettings({ mixer: 'MixerMudo: Baixo' });
    await press('M');
    await expectSettings({});
    // None of them starts the music
    await expectStopped(page);
  });

  it('keep the tempo within its limits', async () => {
    const leaveField = () => page.getByRole('heading', { name: 'Teste' }).click();
    await bpm(page).fill('28');
    await leaveField();
    await press('[');
    await expectSettings({ bpm: '25' });
    await press('[');
    await expectSettings({ bpm: '25' });
    await bpm(page).fill('277');
    await leaveField();
    await press(']');
    await expectSettings({ bpm: '280' });
    await press(']');
    await expectSettings({ bpm: '280' });
  });

  it('are not heard while typing, in lists or with Ctrl and Alt', async () => {
    const typed = 'r h d c l m [ ] a g';
    await button('Trocar de estudo').click();
    const search = page.getByLabel('Buscar estudo', { exact: true });
    await search.pressSequentially(typed);
    expect(await search.inputValue()).toBe(typed);
    await press('Escape');
    await search.waitFor({ state: 'detached' });

    await button('Editar com IA').click();
    const request = page.getByRole('complementary', { name: 'Editar com IA' }).getByRole('textbox');
    await request.pressSequentially(typed);
    expect(await request.inputValue()).toBe(typed);
    await button('Editar com IA').click();
    await request.waitFor({ state: 'hidden' });

    await bpm(page).focus();
    for (const key of ['m', 'l', 'Space']) await press(key);
    await page.getByLabel('Compasso inicial do loop').focus();
    for (const key of ['m', 'l', 'c']) await press(key);
    await page.getByRole('heading', { name: 'Teste' }).click();
    for (const key of ['Control+m', 'Alt+m', 'Control+Space', 'Alt+Space']) await press(key);
    await expectSettings({});
    await expectStopped(page);

    // Out of the fields, the same key works again
    await press('m');
    await expectSettings({ mixer: 'MixerMudo: Baixo' });
  });

  it('leave Space to the button in focus, but not the letters', async () => {
    await button('Loop').focus();
    await press('Space');
    await expectSettings({ loop: 'false' });
    await expectStopped(page);
    await press('l');
    await expectSettings({});
  });

  it('do nothing in the pages without a player', async () => {
    await page.getByRole('link', { name: 'Biblioteca' }).click();
    await page.getByRole('heading', { name: 'Biblioteca' }).waitFor();
    for (const key of ['Space', 'm', 'l', ']', 'h']) await press(key);
    await page.getByRole('link', { name: 'Praticar' }).click();
    await expectSettings({});
    await expectStopped(page);
  });

  it('start and stop an assessment, which keeps tempo and loop as they are', async () => {
    await press('a');
    await expectStopped(page);
    await button('Avaliar').click();
    await button('Começar avaliação').waitFor();
    await button('Atalhos de teclado').click();
    const list = page.getByRole('dialog', { name: 'Atalhos de teclado' });
    await list.getByText('Começar ou parar a avaliação').waitFor();
    await press('Escape');

    await press('a');
    await button('Parar').waitFor();
    await pauseButton(page).waitFor();
    for (const key of ['h', 'd', 'l', '[', ']']) await press(key);
    await expectSettings({});
    // Stopped in the count-in, so there is nothing to tell
    await press('a');
    await expectStopped(page);
    await button('Começar avaliação').waitFor();
    expect(await page.locator('.assessment-score').count()).toBe(0);
    await press(']');
    await expectSettings({ bpm: '125' });
  });

  it('change the notes under review', async () => {
    const saved = () =>
      [...fs.readFileSync(file(), 'utf-8').matchAll(/notes: "([^"]*)"/g)].map((match) => match[1]);
    /** Each key waits for the last change to be saved, as the keys do nothing until then. */
    const pressAndExpect = async (key: string, first: string) => {
      await button('Apagar').click({ trial: true });
      await press(key);
      await expect.poll(saved, { timeout: 10_000 }).toEqual([first, ...NOTES.slice(1)]);
    };
    await button('Revisar notas').click();
    const { x, y } = await page.locator('.score-card [data-measure="0"]').evaluate((el) => {
      const head = el.querySelectorAll('.vf-notehead')[1].getBoundingClientRect();
      const area = el.getBoundingClientRect();
      return { x: head.x + head.width / 2, y: area.y + area.height * 0.45 };
    });
    await page.mouse.click(x, y);
    await page.getByText('Mi · compasso 1').waitFor();

    await pressAndExpect('ArrowUp', 'D2/4@A5 F2@A8 D2@A5 A1@E5');
    await pressAndExpect('ArrowDown', NOTES[0]);
    await pressAndExpect('Delete', 'D2/4@A5 r D2@A5 A1@E5');
    await button('Desfazer').click({ trial: true });
    await press('Control+z');
    await expect.poll(saved, { timeout: 10_000 }).toEqual(NOTES);
    // Not even with the review open do the others stop working
    await press('m');
    await expectSettings({ mixer: 'MixerMudo: Baixo' });
  });
});
