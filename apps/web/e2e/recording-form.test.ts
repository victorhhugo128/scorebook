import fs from 'node:fs';
import path from 'node:path';
import type { Page } from 'playwright-core';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { openPage, startApp, type TestApp } from './app';
import { bassStudy } from './player';

let app: TestApp;
let page: Page;
let crashes: string[];

beforeAll(async () => {
  app = await startApp({});
});

afterAll(() => app?.stop());

/** A recording with a steady tone. */
function wav(name: string, seconds: number) {
  const rate = 8000;
  const data = Buffer.alloc(rate * seconds * 2);
  for (let i = 0; i < rate * seconds; i++) data.writeInt16LE(Math.round(8000 * Math.sin(i / 20)), i * 2);
  const head = Buffer.alloc(44);
  head.write('RIFF', 0);
  head.writeUInt32LE(36 + data.length, 4);
  head.write('WAVEfmt ', 8);
  head.writeUInt32LE(16, 16);
  head.writeUInt16LE(1, 20);
  head.writeUInt16LE(1, 22);
  head.writeUInt32LE(rate, 24);
  head.writeUInt32LE(rate * 2, 28);
  head.writeUInt16LE(2, 32);
  head.writeUInt16LE(16, 34);
  head.write('data', 36);
  head.writeUInt32LE(data.length, 40);
  return { name: `${name}.wav`, mimeType: 'audio/wav', buffer: Buffer.concat([head, data]) };
}

const field = () => page.getByLabel('Gravação em WAV');
const title = () => page.getByLabel('Música', { exact: true });
const clock = () => page.locator('.recording-player-clock');

beforeEach(async () => {
  crashes = [];
  page = await openPage(app, crashes);
  page.setDefaultTimeout(8000);
  // Python is not needed to fill in the form
  await page.route('**/api/transcribe', (route) => route.fulfill({ json: { ready: true } }));
  await page.goto(`${app.url}#/repertorio`);
  await page.getByText('Transcrever gravação').first().click();
  await field().waitFor();
});

afterEach(async () => {
  await page.context().close();
  expect(crashes).toEqual([]);
});

describe('choosing a recording', () => {
  it('stays with the last one, even when the one before takes longer to read', async () => {
    await page.evaluate(() => {
      const decode = AudioContext.prototype.decodeAudioData;
      let calls = 0;
      AudioContext.prototype.decodeAudioData = async function (data: ArrayBuffer) {
        const isFirst = calls++ === 0;
        const audio = await decode.call(this, data);
        if (isFirst) await new Promise((resolve) => setTimeout(resolve, 1500));
        document.body.dataset.read = String(Number(document.body.dataset.read ?? 0) + 1);
        return audio;
      };
    });
    await field().setInputFiles(wav('longa', 9));
    await field().setInputFiles(wav('certa', 4));
    await expect.poll(() => clock().textContent()).toContain('0:04,0');
    await page.locator('body[data-read="2"]').waitFor();
    await page.waitForTimeout(300);
    expect(await clock().textContent()).toContain('0:04,0');
    expect(await title().inputValue()).toBe('certa');
    await page.getByText('certa.wav', { exact: true }).waitFor();
  });

  it('names the song after it, unless the player wrote a name', async () => {
    const choose = async (name: string, seconds: number) => {
      await field().setInputFiles(wav(name, seconds));
      await expect.poll(() => clock().textContent()).toContain(`0:0${seconds},0`);
    };
    await choose('fica', 4);
    expect(await title().inputValue()).toBe('fica');
    await choose('vento', 5);
    expect(await title().inputValue()).toBe('vento');
    await title().fill('O Vento');
    await choose('outra', 6);
    expect(await title().inputValue()).toBe('O Vento');
  });
});

describe('a song that was transcribed', () => {
  it('opens with the review alone, even if an assessment was left open', async () => {
    const write = (folder: string, id: string, title: string) =>
      fs.writeFileSync(
        path.join(app.dataDir, folder, `${id}.epart.yaml`),
        bassStudy(title, 100, ['E1/1@E0']),
      );
    const button = (name: string) => page.getByRole('button', { name, exact: true });
    const heading = (name: string) => page.getByRole('heading', { name, exact: true, level: 1 });
    write('studies', 'estudo', 'Estudo');
    await page.route('**/api/transcribe?*', (route) => {
      write('repertoire', 'vento', 'Vento');
      return route.fulfill({ json: { ok: true, id: 'repertorio/vento', tooLow: 0, tooHigh: 0 } });
    });
    await page.getByRole('link', { name: 'Praticar', exact: true }).click();
    await heading('Estudo').waitFor();
    await button('Avaliar').click();
    await page.getByRole('region', { name: 'Avaliação' }).waitFor();

    await page.getByRole('link', { name: 'Repertório', exact: true }).click();
    await field().setInputFiles(wav('vento', 4));
    await page.getByLabel('BPM', { exact: true }).fill('100');
    await button('Transcrever').click();
    await heading('Vento').waitFor();
    await page.getByRole('region', { name: 'Corrigir notas' }).waitFor();
    expect(await page.getByRole('region', { name: 'Avaliação' }).count()).toBe(0);
  });

  it('opens saying which notes were left out, until that is closed', async () => {
    const song = path.join(app.dataDir, 'repertoire', 'fica.epart.yaml');
    await page.route('**/api/transcribe?*', (route) => {
      fs.writeFileSync(song, bassStudy('Fica', 100, ['E1/1@E0']));
      return route.fulfill({ json: { ok: true, id: 'repertorio/fica', tooLow: 2, tooHigh: 0 } });
    });
    await field().setInputFiles(wav('fica', 4));
    await page.getByLabel('BPM', { exact: true }).fill('100');
    await page.getByRole('button', { name: 'Transcrever', exact: true }).click();
    await page.getByRole('heading', { name: 'Fica', exact: true, level: 1 }).waitFor();
    const notice = page.getByRole('alert').filter({ hasText: '2 notas ficaram de fora' });
    await notice.getByRole('button', { name: 'Fechar' }).click();
    await notice.waitFor({ state: 'detached' });
  });
});
