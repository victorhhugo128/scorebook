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
} from './player';

const STUDIES: Record<string, string> = {
  // The comment and the line endings must come back too
  a: `# Meu\r\n${bassStudy('Primeiro', 100, ['E1/1@E0', 'G1/1@E3']).replace(/\n/g, '\r\n')}`,
  b: bassStudy('Segundo', 100, ['D2/1@A5', 'E2/1@A7', 'F2/1@A8']),
  c: bassStudy('Terceiro', 100, ['A1/1@E5']),
};

let app: TestApp;
let page: Page;
let crashes: string[];

beforeAll(async () => {
  app = await startApp(STUDIES);
});

afterAll(() => app?.stop());

const folder = () => path.join(app.dataDir, 'studies');
const songFile = (id: string) => path.join(app.dataDir, 'repertoire', `${id}.epart.yaml`);
const fileOf = (id: string) => path.join(folder(), `${id}.epart.yaml`);
const files = () => fs.readdirSync(folder()).sort();
const ALL = Object.keys(STUDIES).map((id) => `${id}.epart.yaml`);

const button = (name: string | RegExp) => page.getByRole('button', { name, exact: true });
const link = (name: string) => page.getByRole('link', { name, exact: true });
const heading = (name: string) => page.getByRole('heading', { name, exact: true, level: 1 });
const cards = () => page.locator('.library-page:visible .study-card .study-card-title');
const notice = (text: string) => page.getByRole('status').filter({ hasText: text });
const expectCards = (titles: string[]) =>
  expect.poll(() => cards().allTextContents(), { timeout: 10_000 }).toEqual(titles);
const expectAddress = (hash: string) =>
  expect.poll(() => new URL(page.url()).hash, { timeout: 8000 }).toBe(hash);

/** Opens a study from the library, whose list is up to date with the folder. */
async function open(title: string): Promise<void> {
  await cards().filter({ hasText: title }).click();
  await heading(title).waitFor();
}

async function deleteOpenStudy(): Promise<void> {
  await button('Mais ações').click();
  await button('Deletar estudo').click();
  await button('Deletar').click();
}

beforeEach(async () => {
  // Never the player's own studies
  expect(path.basename(app.dataDir)).toMatch(/^epart-e2e-/);
  for (const [id, yaml] of Object.entries(STUDIES)) fs.writeFileSync(fileOf(id), yaml);
  for (const id of ['x', 'y']) fs.rmSync(songFile(id), { force: true });
  fs.rmSync(path.join(app.dataDir, 'progress.json'), { force: true });
  crashes = [];
  page = await openPage(app, crashes);
  page.setDefaultTimeout(8000);
  await page.goto(`${app.url}#/biblioteca`);
  await expectCards(['Primeiro', 'Segundo', 'Terceiro']);
});

afterEach(async () => {
  await page.context().close();
  expect(crashes).toEqual([]);
});

describe('deleting a study', () => {
  it('goes on to the next one, and undoing brings it back as it was', async () => {
    await open('Primeiro');
    await deleteOpenStudy();
    await heading('Segundo').waitFor();
    await expectAddress('#/praticar/b');
    await expectPosition(page, '1 / 3');
    expect(files()).toEqual(ALL.slice(1));
    await notice('Removido: a.epart.yaml').waitFor();

    await button('Desfazer').click();
    await heading('Primeiro').waitFor();
    await expectAddress('#/praticar/a');
    await expectPosition(page, '1 / 2');
    expect(files()).toEqual(ALL);
    expect(fs.readFileSync(fileOf('a'), 'utf-8')).toBe(STUDIES.a);
    expect(await button('Desfazer').count()).toBe(0);
  });

  it('stops the music, and goes back to the one before when it was the last', async () => {
    await open('Terceiro');
    await button('Tocar').click();
    await pauseButton(page).waitFor();
    await deleteOpenStudy();
    await heading('Segundo').waitFor();
    await expectStopped(page);
    expect(files()).toEqual(ALL.slice(0, 2));
  });

  it('asks first, and gives up without touching the file', async () => {
    await open('Primeiro');
    await button('Mais ações').click();
    await page.getByText('data/studies/a.epart.yaml').waitFor();
    await button('Deletar estudo').click();
    await page.getByText('Deletar este arquivo?').waitFor();
    await button('Cancelar').click();
    await button('Deletar estudo').waitFor();
    await heading('Primeiro').waitFor();
    expect(files()).toEqual(ALL);
  });

  it('from the library stays in it, and does not change the open study', async () => {
    await open('Segundo');
    await link('Biblioteca').click();
    await button('Deletar Primeiro').click();
    await button('Deletar').click();
    await expectCards(['Segundo', 'Terceiro']);
    expect(files()).toEqual(ALL.slice(1));
    await button('Desfazer').click();
    await expectCards(['Primeiro', 'Segundo', 'Terceiro']);
    expect(fs.readFileSync(fileOf('a'), 'utf-8')).toBe(STUDIES.a);
    await expectAddress('#/biblioteca');
    await link('Praticar').click();
    await heading('Segundo').waitFor();
  });

  it('leaves no filter on that the library no longer shows', async () => {
    fs.writeFileSync(fileOf('a'), `key: Am\nlevel: advanced\n${STUDIES.a}`);
    const level = page.getByLabel('Nível', { exact: true });
    await level.selectOption('advanced');
    await page.getByLabel('Tom', { exact: true }).selectOption('Am');
    await expectCards(['Primeiro']);
    await button('Deletar Primeiro').click();
    await button('Deletar').click();
    await expectCards(['Segundo', 'Terceiro']);
    await level.waitFor({ state: 'detached' });
    await button('Limpar').waitFor({ state: 'detached' });
    // The filter comes back with what it was for
    await button('Desfazer').click();
    await expectCards(['Primeiro']);
    expect(await level.inputValue()).toBe('advanced');
  });

  it('is not undone over another file with the same name', async () => {
    await open('Primeiro');
    await deleteOpenStudy();
    await heading('Segundo').waitFor();
    const other = bassStudy('Outro', 100, ['G2/1@D5']);
    fs.writeFileSync(fileOf('a'), other);
    await button('Desfazer').click();
    const alert = page.getByRole('alert').filter({ hasText: 'Já existe outro estudo' });
    await alert.waitFor();
    expect(fs.readFileSync(fileOf('a'), 'utf-8')).toBe(other);
    await heading('Segundo').waitFor();
    await alert.getByRole('button', { name: 'Fechar' }).click();
    await alert.waitFor({ state: 'detached' });
  });

  it('can only be undone for a while', async () => {
    await open('Primeiro');
    await deleteOpenStudy();
    await button('Desfazer').waitFor();
    const since = Date.now();
    await button('Desfazer').waitFor({ state: 'detached', timeout: 15_000 });
    expect(Date.now() - since).toBeGreaterThan(8000);
    await heading('Segundo').waitFor();
    expect(files()).toEqual(ALL.slice(1));
  });

  it('lists the songs like the studies: favorites, the last ones played and deleting', async () => {
    fs.writeFileSync(songFile('x'), bassStudy('Canção', 90, ['G2/1@D5']));
    fs.writeFileSync(songFile('y'), bassStudy('Outra canção', 80, ['C2/1@A3']));
    const played = { studyId: 'repertorio/y', startedAt: 1, endedAt: 2, seconds: 60 };
    const practice = { version: 1, sessions: { s: played }, takes: {}, favorites: {}, settings: {} };
    fs.writeFileSync(path.join(app.dataDir, 'progress.json'), JSON.stringify(practice));
    await page.goto(`${app.url}#/repertorio`);
    await page.reload();
    const expectSongs = (titles: string[]) =>
      expect
        .poll(() => page.locator('.study-card:visible .study-card-title').allTextContents(), {
          timeout: 8000,
        })
        .toEqual(titles);
    await expectSongs(['Canção', 'Outra canção']);
    await page.getByLabel('Ordem').locator('visible=true').selectOption('recent');
    await expectSongs(['Outra canção', 'Canção']);

    await button('Favorito: Canção').click();
    await button('Favoritas').click();
    await expectSongs(['Canção']);
    await page.getByText('1 de 2 músicas').waitFor();
    await button('Favoritas').click();

    await button('Deletar Outra canção').click();
    await button('Deletar').click();
    await expectSongs(['Canção']);
    expect(fs.existsSync(songFile('y'))).toBe(false);
    await expectAddress('#/repertorio');
  });

  it('works for songs, which go on to another song while there is one', async () => {
    fs.writeFileSync(songFile('x'), bassStudy('Canção', 90, ['G2/1@D5', 'F2/1@A8']));
    fs.writeFileSync(songFile('y'), bassStudy('Outra canção', 80, ['C2/1@A3']));
    await link('Repertório').click();
    const songs = page.getByRole('link', { name: /^Canção/ });
    await songs.click();
    await heading('Canção').waitFor();
    const deleteSong = async () => {
      await button('Mais ações').click();
      await button('Deletar música').click();
      await button('Deletar').click();
    };
    await deleteSong();
    await heading('Outra canção').waitFor();
    await expectAddress('#/praticar/repertorio%2Fy');
    expect([fs.existsSync(songFile('x')), fs.existsSync(songFile('y'))]).toEqual([false, true]);
    await button('Desfazer').click();
    await heading('Canção').waitFor();
    expect(fs.existsSync(songFile('x'))).toBe(true);

    fs.rmSync(songFile('y'));
    await button('Próxima música').waitFor();
    await deleteSong();
    await heading('Primeiro').waitFor();
    await expectAddress('#/praticar/a');
    expect(files()).toEqual(ALL);
  });

  it('leaves nothing of its settings to a new one with the same name', async () => {
    for (const id of ['b', 'c']) fs.rmSync(fileOf(id));
    await expectCards(['Primeiro']);
    await open('Primeiro');
    const favorite = () => page.locator('.workspace-main .favorite-button');
    await bpm(page).fill('150');
    await (await loopField(page, 'inicial')).selectOption({ label: '2' });
    await favorite().click();
    await expect.poll(() => favorite().getAttribute('aria-pressed')).toBe('true');
    const progress = () => fs.readFileSync(path.join(app.dataDir, 'progress.json'), 'utf-8');
    await expect.poll(progress, { timeout: 8000 }).toContain('"bpm": 150');
    await deleteOpenStudy();
    await page.getByText('Nenhum estudo ainda').waitFor();

    const yaml = bassStudy('A', 80, ['G2/1@D5', 'F2/1@A8']);
    await page.route('**/api/generate', (route) =>
      route.fulfill({ json: { ok: true, title: 'A', yaml } }),
    );
    await link('Biblioteca').click();
    await button('Gerar estudo com IA').click();
    await page.getByLabel('Descreva o estudo').fill('Outro');
    await button('Gerar e abrir').click();
    await heading('A').waitFor();
    expect(files()).toEqual(ALL.slice(0, 1));
    const expectNew = async () => {
      await expect.poll(() => bpm(page).inputValue(), { timeout: 8000 }).toBe('80');
      expect(await loopRange(page)).toBe('música toda');
      expect(await favorite().getAttribute('aria-pressed')).toBe('false');
    };
    await expectNew();
    await expect.poll(progress, { timeout: 8000 }).not.toContain('"bpm": 150');
    await page.reload();
    await heading('A').waitFor();
    await expectNew();
  });

  it('leaves the page empty when it was the only one, until it is undone', async () => {
    for (const id of ['b', 'c']) fs.rmSync(fileOf(id));
    await expectCards(['Primeiro']);
    await open('Primeiro');
    await deleteOpenStudy();
    await page.getByText('Nenhum estudo ainda').waitFor();
    expect(files()).toEqual([]);
    await button('Desfazer').click();
    await heading('Primeiro').waitFor();
    await expectPosition(page, '1 / 2');
    expect(files()).toEqual(ALL.slice(0, 1));
  });
});
