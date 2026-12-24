import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, type Browser, type Page } from 'playwright-core';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { createServer, type ViteDevServer } from 'vite';
import { fakeAudio } from './fake-audio';

const STUDY = `title: "Teste"
mode: study
instrument: bass_4_eadg
time: 4/4
tempo: { default: 160, min: 60, max: 240 }
measures:
  - { notes: "E1/4 G1 A1 B1" }
  - { notes: "D2/4 B1 A1 G1" }
  - { notes: "E1/1" }
`;
const GUITAR = STUDY.replace('bass_4_eadg', 'electric_guitar_6').replace(/([A-G])[12]/g, '$13');

const web = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
let dataDir: string;
let server: ViteDevServer;
let browser: Browser;
let page: Page;
let crashes: string[];

beforeAll(async () => {
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'epart-e2e-'));
  fs.mkdirSync(path.join(dataDir, 'studies'));
  fs.mkdirSync(path.join(dataDir, 'repertoire'));
  fs.writeFileSync(path.join(dataDir, 'studies', 'baixo.epart.yaml'), STUDY);
  fs.writeFileSync(path.join(dataDir, 'studies', 'guitarra.epart.yaml'), GUITAR);
  // The player's own studies and progress stay out of this
  process.env.EPART_DATA_DIR = dataDir;
  server = await createServer({
    root: web,
    configFile: path.join(web, 'vite.config.ts'),
    // Apart from the one of `npm run dev`, which may be running
    cacheDir: path.join(web, 'node_modules/.vite-e2e'),
    server: { port: 5190, host: '127.0.0.1' },
    logLevel: 'error',
  });
  await server.listen();
  browser = await chromium.launch({
    channel: 'chrome',
    args: [
      '--autoplay-policy=no-user-gesture-required',
      '--mute-audio',
      ...(process.env.EPART_E2E_ARGS?.split(' ') ?? []),
    ],
  });
});

afterAll(async () => {
  await browser?.close();
  await server?.close();
  if (dataDir) fs.rmSync(dataDir, { recursive: true, force: true });
});

afterEach(async () => {
  await page.context().close();
  expect(crashes).toEqual([]);
});

const button = (name: string) => page.getByRole('button', { name, exact: true });
const field = (label: string) => page.getByLabel(label, { exact: true });
const loopEnd = () => field('Compasso final do loop');
const score = () => page.locator('.assessment-score');
const progressFile = () => JSON.parse(fs.readFileSync(path.join(dataDir, 'progress.json'), 'utf-8'));

async function openStudy(id: string, { latency = 0.06 } = {}): Promise<void> {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  page = await context.newPage();
  crashes = [];
  page.on('pageerror', (error) => crashes.push(String(error)));
  // The timbres come from the internet; without them the app uses its own
  await page.route(/^https?:\/\/(?!127\.0\.0\.1)/, (route) => route.abort());
  await fakeAudio(page, id, latency);
  await page.goto(`${server.resolvedUrls!.local[0]}#/praticar/${id}`);
  await page.locator('.score-measure-wrapper').first().waitFor();
}

async function openAssessment(options?: { latency: number }): Promise<void> {
  await openStudy('baixo', options);
  await button('Avaliar').click();
  await button('Começar avaliação').waitFor();
}

/** Clicks a button that starts the music, with the player ready for it. */
async function playAfter(name: string, how: 'right' | 'mistakes'): Promise<void> {
  const playing = page.evaluate((h) => window.e2e.playLoop(h), how);
  await button(name).click();
  await playing;
}

describe('assessment', () => {
  it('measures the delay, finds the planted mistakes and lets the result be discarded', async () => {
    await openAssessment({ latency: 0.15 });
    const calibrating = page.evaluate(() => window.e2e.playClicks());
    await button('Calibrar').click();
    await calibrating;
    const measured = await page.getByText(/Atraso medido: \d+ ms/).textContent({ timeout: 15_000 });
    const delay = Number(/\d+/.exec(measured!)![0]);
    expect(delay).toBeGreaterThan(130);
    expect(delay).toBeLessThan(220);

    await loopEnd().selectOption({ value: '1' });
    await playAfter('Começar avaliação', 'mistakes');
    // Tempo and loop belong to the take while it is played
    expect(await loopEnd().isDisabled()).toBe(true);
    expect(await page.locator('#transport-bpm').isDisabled()).toBe(true);
    await page.keyboard.press('l');
    await page.keyboard.press(']');
    await score().waitFor();
    expect(await loopEnd().inputValue()).toBe('1');
    expect(await page.locator('#transport-bpm').inputValue()).toBe('160');

    expect(await score().textContent()).toBe('75%');
    const heads = (verdict: string) =>
      page.locator(`.vf-stavenote[data-verdict="${verdict}"]`).count();
    expect([await heads('right'), await heads('wrong')]).toEqual([6, 2]);

    await button('Descartar').click();
    // The app gathers changes for a while before writing the file
    await expect.poll(() => Object.values(progressFile().takes), { timeout: 15_000 }).toMatchObject([
      { right: 6, wrong: 2, discarded: true },
    ]);
    await page.goto(`${server.resolvedUrls!.local[0]}#/progresso`);
    await page.getByText('Ver avaliações').click();
    await button('Voltar a contar').click();
    await page.locator('.tempo-card-best', { hasText: '75%' }).waitFor();
  });

  it('trains the weak measure up to its tempo and puts everything back', async () => {
    await openAssessment();
    await page.locator('#transport-bpm').fill('200');
    await loopEnd().selectOption({ value: '0' });
    await playAfter('Começar avaliação', 'mistakes');
    await score().waitFor();
    // The training will use only the first measure
    await loopEnd().selectOption({ value: '1' });

    await playAfter('Treinar o que errei', 'right');
    const bpms: number[] = [];
    const finished = page.locator('.review-title strong', { hasText: 'Treino concluído' });
    while (!(await finished.isVisible()) && bpms.length < 8) {
      bpms.push(Number(await page.locator('#transport-bpm').inputValue()));
      const next = page.evaluate(() => window.e2e.playLoop('right')).catch(() => {});
      await Promise.race([next, finished.waitFor()]);
    }
    expect(bpms).toEqual([140, 155, 170, 185, 200]);
    expect(await loopEnd().inputValue()).toBe('1');
    expect(progressFile().settings.baixo.value.loop.range).toEqual([0, 1]);
  });

  it('asks for another calibration when the sound goes out through another place', async () => {
    await openAssessment();
    await page.getByTitle('Entrada, atraso e tolerância').click();
    await field('Atraso do som em milissegundos').fill('80');
    await page.getByText('Medido com a saída de som atual').waitFor();
    await page.evaluate(() => {
      window.e2e.output = 'Alto-falantes';
    });
    await page.getByText('A saída de som mudou').waitFor();
    await page.evaluate(() => {
      window.e2e.output = 'Fones';
    });
    await page.getByText('Medido com a saída de som atual').waitFor();
    expect(await field('Atraso do som em milissegundos').inputValue()).toBe('80');
  });

  it('tells how to allow the microphone, and works once it is allowed', async () => {
    await openStudy('baixo');
    await page.evaluate(() => {
      window.e2e.deny = 'NotAllowedError';
    });
    await button('Avaliar').click();
    await page.getByText('O navegador bloqueou o microfone').waitFor();
    await page.evaluate(() => {
      window.e2e.deny = null;
    });
    await button('Ligar entrada').click();
    await button('Começar avaliação').waitFor();
  });

  it('is not offered for other instruments', async () => {
    await openStudy('guitarra');
    await button('Exportar PDF').waitFor();
    expect(await button('Avaliar').count()).toBe(0);
  });
});
