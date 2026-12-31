import fs from 'node:fs';
import path from 'node:path';
import type { Page } from 'playwright-core';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { openPage, startApp, type TestApp } from './app';
import { bassStudy, expectPosition, expectStopped, pauseButton } from './player';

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
