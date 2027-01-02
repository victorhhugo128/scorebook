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
  loopField,
  loopRange,
  pauseButton,
  playButton,
  position,
  stopButton,
} from './player';

const STUDIES = {
  a: bassStudy('Primeiro', 100, ['E1/1@E0', 'G1/1@E3', 'A1/1@E5']),
  b: bassStudy('Segundo', 120, ['D2/1@A5', 'E2/1@A7']),
};
const SONGS = {
  x: bassStudy('Canção', 90, ['G2/1@D5', 'F2/1@A8', 'G2/1@D5', 'F2/1@A8']),
  y: bassStudy('Outra canção', 80, ['C2/1@A3']),
};

let app: TestApp;
let page: Page;
let crashes: string[];

beforeAll(async () => {
  app = await startApp(STUDIES);
  for (const [id, yaml] of Object.entries(SONGS)) {
    fs.writeFileSync(path.join(app.dataDir, 'repertoire', `${id}.epart.yaml`), yaml);
  }
});

afterAll(() => app?.stop());

const studyFile = (id: string) => path.join(app.dataDir, 'studies', `${id}.epart.yaml`);
const button = (name: string | RegExp) => page.getByRole('button', { name, exact: true });
const link = (name: string) => page.getByRole('link', { name, exact: true });
const frets = () => page.locator('.score-card .vf-tabnote text').allTextContents();

/** The title, the score and the player all have to be of the same study. */
async function expectOpen(title: string, tab: string[], tempo: string): Promise<void> {
  await page.getByRole('heading', { name: title, exact: true, level: 1 }).waitFor();
  await expect.poll(frets, { timeout: 8000 }).toEqual(tab);
  await expect.poll(() => bpm(page).inputValue(), { timeout: 8000 }).toBe(tempo);
  await expectPosition(page, new RegExp(` / ${tab.length}$`));
}
const expectFirst = (tempo = '100') => expectOpen('Primeiro', ['0', '3', '5'], tempo);
const expectSecond = () => expectOpen('Segundo', ['5', '7'], '120');

beforeEach(async () => {
  // The settings, the practice and the studies that the last test left
  fs.rmSync(path.join(app.dataDir, 'progress.json'), { force: true });
  for (const id of ['curto', 'longo', 'editado']) fs.rmSync(studyFile(id), { force: true });
  crashes = [];
  page = await openPage(app, crashes);
  page.setDefaultTimeout(8000);
  await page.goto(`${app.url}#/praticar/a`);
  await expectFirst();
});

afterEach(async () => {
  await page.context().close();
  expect(crashes).toEqual([]);
});

describe('changing studies', () => {
  it('shows the right score by the arrows, the list, the address and the back button', async () => {
    expect(await button('Estudo anterior').isDisabled()).toBe(true);
    await link('Próximo estudo: Segundo').click();
    await expectSecond();
    expect(await button('Próximo estudo').isDisabled()).toBe(true);
    await page.goBack();
    await expectFirst();

    await page.getByTitle('Trocar de estudo ou música').click();
    const list = page.getByRole('dialog', { name: 'Trocar de estudo ou música' });
    expect(await list.locator('.study-card-title').allTextContents()).toEqual([
      'Primeiro',
      'Segundo',
      'Canção',
      'Outra canção',
    ]);
    await list.getByRole('link', { name: /^Segundo/ }).click();
    await expectSecond();
    expect(await list.count()).toBe(0);

    await page.evaluate(() => {
      window.location.hash = '#/praticar/a';
    });
    await expectFirst();
  });

  it('says so when the address leads to no study, and keeps the last one', async () => {
    await page.keyboard.press('Shift+Space');
    await pauseButton(page).waitFor();
    await page.evaluate(() => {
      window.location.hash = '#/praticar/nenhum';
    });
    await page.getByRole('heading', { name: 'Estudo não encontrado' }).waitFor();
    expect(await page.title()).toBe('Não encontrado · e-partitura');
    expect(await page.locator('.transport-bar').count()).toBe(0);
    await page.evaluate(() => {
      window.location.hash = '#/praticar/repertorio%2Fnenhuma';
    });
    await page.getByRole('heading', { name: 'Música não encontrada' }).waitFor();
    await link('Praticar').click();
    await expectFirst();
    await playButton(page).waitFor();

    await page.goto(`${app.url}#/praticar/nenhum`);
    await link('Abrir a Biblioteca').click();
    await page.getByRole('heading', { name: 'Biblioteca' }).waitFor();
  });

  it('names the tab of the browser after the page, or after what is open', async () => {
    const expectTitle = (name: string) =>
      expect.poll(() => page.title(), { timeout: 8000 }).toBe(`${name} · e-partitura`);
    await expectTitle('Primeiro');
    await link('Próximo estudo: Segundo').click();
    await expectTitle('Segundo');
    for (const name of ['Hoje', 'Repertório', 'Toque Livre']) {
      await link(name).click();
      await expectTitle(name);
    }
    await link('Praticar').click();
    await expectTitle('Segundo');
  });

  it('goes through the songs apart from the studies', async () => {
    await link('Repertório').click();
    await page.getByRole('link', { name: /^Canção/ }).click();
    await expectOpen('Canção', ['5', '8', '5', '8'], '90');
    // In the list, what is open comes first
    await page.getByTitle('Trocar de estudo ou música').click();
    const list = page.getByRole('dialog', { name: 'Trocar de estudo ou música' });
    expect(await list.getByRole('heading').allTextContents()).toEqual(['Músicas', 'Estudos']);
    await page.keyboard.press('Escape');
    await list.waitFor({ state: 'detached' });
    expect(await button('Música anterior').isDisabled()).toBe(true);
    await link('Próxima música: Outra canção').click();
    await expectOpen('Outra canção', ['3'], '80');
    expect(await button('Próxima música').isDisabled()).toBe(true);
  });

  it('stops the music, and plays the new study from its beginning', async () => {
    await page.keyboard.press('Shift+Space');
    await expectPosition(page, /^2 \/ 3/);
    await link('Próximo estudo: Segundo').click();
    await expectSecond();
    await expectStopped(page);
    await expectPosition(page, '1 / 2');

    await page.keyboard.press('Shift+Space');
    await pauseButton(page).waitFor();
    // The neck follows the notes of this one
    await expect
      .poll(() => page.locator('.fretboard-status').textContent(), { timeout: 8000 })
      .toMatch(/^D2, casa 5 da corda A/);
  });

  it('begins the new study with its count-in after the last one was only paused', async () => {
    await page.keyboard.press('Shift+Space');
    await expectPosition(page, /^2 \/ 3/);
    // Without a player there, the library pauses the music
    await link('Biblioteca').click();
    await page.getByRole('link', { name: /^Segundo/ }).click();
    await expectSecond();
    await expectStopped(page);
    await playButton(page).click();
    await expectPosition(page, /^Contagem/);
  });

  it('keeps the tempo, the loop and the mixer of each one', async () => {
    await bpm(page).fill('85');
    await (await loopField(page, 'inicial')).selectOption({ label: '2' });
    await button('Mixer').click();
    const mixer = page.getByRole('dialog', { name: 'Mixer' });
    // It has neither a harmony nor anything to put back yet
    expect(await mixer.getByRole('slider').count()).toBe(2);
    expect(await mixer.getByText('Voltar ao padrão').count()).toBe(0);
    await page.getByTitle('Mutar Ritmo').click();
    await mixer.getByText('Voltar ao padrão').waitFor();
    await page.keyboard.press('Escape');
    await link('Próximo estudo: Segundo').click();
    await expectSecond();
    expect(await loopRange(page)).toBe('música toda');
    await button('Mixer').waitFor();

    await link('Estudo anterior: Primeiro').click();
    await expectFirst('85');
    expect(await loopRange(page)).toEqual(['1', '2']);
    await button('Mixer Mudo: Ritmo').waitFor();
    // It waits where its loop begins
    await expectPosition(page, '2 / 3');
  });

  it('keeps the review and the subdivision, which are not of one study', async () => {
    await button('Corrigir notas').click();
    const review = page.getByRole('region', { name: 'Corrigir notas' });
    await review.waitFor();
    await page.keyboard.press('h');
    await page.getByText('soa a 50').waitFor();
    await link('Próximo estudo: Segundo').click();
    await expectSecond();
    await review.waitFor();
    await page.getByText('soa a 60').waitFor();
  });

  it('does not take the note under review to the other one, nor let go of its loop', async () => {
    const long = bassStudy('Longo', 100, Array.from({ length: 6 }, () => 'A1/1@E5'));
    const short = bassStudy('Curto', 90, Array.from({ length: 8 }, () => 'D2/2.@A5'));
    fs.writeFileSync(studyFile('longo'), long);
    fs.writeFileSync(studyFile('curto'), short.replace('4/4', '3/4'));
    const open = async (id: string, title: string) => {
      await page.evaluate((hash) => (window.location.hash = hash), `#/praticar/${id}`);
      await page.getByRole('heading', { name: title, exact: true, level: 1 }).waitFor();
    };
    await link('Biblioteca').click();
    for (const title of [/^Curto/, /^Longo/]) await page.getByRole('link', { name: title }).waitFor();
    await open('curto', 'Curto');
    await (await loopField(page, 'inicial')).selectOption({ label: '2' });
    await (await loopField(page, 'final')).selectOption({ label: '3' });

    /** Opens the long one and selects its last note. */
    const pickLast = async () => {
      await open('longo', 'Longo');
      await expectPosition(page, '1 / 6');
      await expect.poll(frets, { timeout: 8000 }).toEqual(Array.from({ length: 6 }, () => '5'));
      const review = page.getByRole('region', { name: 'Corrigir notas' });
      if (!(await review.isVisible())) await button('Corrigir notas').click();
      const head = page.locator('.score-card [data-measure="5"] .vf-notehead');
      // In the middle, as the neck covers the bottom of the page
      await head.evaluate((el) => el.scrollIntoView({ block: 'center' }));
      const box = (await head.boundingBox())!;
      await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
      await review.getByText('Lá · compasso 6').waitFor();
      await expectPosition(page, '6 / 6');
    };

    await pickLast();
    await link('Estudo anterior: Curto').click();
    await expectPosition(page, '2 / 8');
    await open('a', 'Primeiro');
    await expectPosition(page, '1 / 3');

    // This place, in the time signature of the other one, is out of both loops
    await pickLast();
    await button('Ouvir trecho').click();
    await pauseButton(page).click();
    await open('curto', 'Curto');
    await expectPosition(page, '2 / 8');
    expect(await loopRange(page)).toEqual(['1', '2']);
    // It is what was saved too
    await page.reload();
    await expectPosition(page, '2 / 8');
    expect(await loopRange(page)).toEqual(['1', '2']);
  });

  it('pauses in the other pages, and comes back to the same place', async () => {
    await button('Corrigir notas').click();
    await button('Tocar').click();
    await expectPosition(page, /^2 \/ 3/);
    await link('Biblioteca').click();
    await page.getByText('Continuar de onde parou').waitFor();
    await page.getByRole('link', { name: /^Continuar de onde parou.*Primeiro/ }).click();
    await playButton(page).waitFor();
    expect(await stopButton(page).isDisabled()).toBe(false);
    expect(await position(page).textContent()).toMatch(/^[23] \/ 3/);
    await page.getByRole('region', { name: 'Corrigir notas' }).waitFor();
    // What was played counts as practice
    await page.locator('.workspace-main').getByText(/^Praticado hoje/).waitFor();
  });
});

describe('editing the open study', () => {
  const NOTES = ['E1/1@E0', 'G1/1@E3', 'A1/1@E5', 'G1/1@E3'];
  const edited = (notes: string[]) => bassStudy('Editado', 100, notes);

  beforeEach(async () => {
    fs.writeFileSync(studyFile('editado'), edited(NOTES));
    await link('Biblioteca').click();
    await page.getByRole('link', { name: /^Editado/ }).click();
    await expectOpen('Editado', ['0', '3', '5', '3'], '100');
  });

  it('pauses the music, which goes on from the same place', async () => {
    await page.keyboard.press('Shift+Space');
    await expectPosition(page, /^2 \/ 4/);
    fs.writeFileSync(studyFile('editado'), edited([...NOTES.slice(0, 3), 'D2/1@A5']));
    await expect.poll(frets, { timeout: 8000 }).toEqual(['0', '3', '5', '5']);
    await playButton(page).waitFor();
    const place = (await position(page).textContent())!;
    expect(place).toMatch(/^[23] \/ 4$/);
    await playButton(page).click();
    await pauseButton(page).waitFor();
    expect(await position(page).textContent()).toBe(place);
  });

  it('begins from the start again after the file could not be read', async () => {
    await page.keyboard.press('Shift+Space');
    await expectPosition(page, /^2 \/ 4/);
    await page.keyboard.press('Space');
    fs.writeFileSync(studyFile('editado'), edited(['E1/3@E0']));
    await expect.poll(() => playButton(page).isDisabled(), { timeout: 8000 }).toBe(true);
    fs.writeFileSync(studyFile('editado'), edited(NOTES));
    await expectOpen('Editado', ['0', '3', '5', '3'], '100');
    await expectStopped(page);
    await expectPosition(page, '1 / 4');
  });
});
