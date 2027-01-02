import fs from 'node:fs';
import path from 'node:path';
import type { Page } from 'playwright-core';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { openPage, startApp, type TestApp } from './app';
import { fakeAudio } from './fake-audio';
import { bpm, expectPosition, loopField, pauseButton, playButton } from './player';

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

let app: TestApp;
let page: Page;
let crashes: string[];

beforeAll(async () => {
  app = await startApp({ baixo: STUDY, guitarra: GUITAR });
});

afterAll(() => app?.stop());

afterEach(async () => {
  await page.context().close();
  expect(crashes).toEqual([]);
});

const button = (name: string) => page.getByRole('button', { name, exact: true });
const field = (label: string) => page.getByLabel(label, { exact: true });
const loopEnd = () => field('Compasso final do loop');
const score = () => page.locator('.assessment-score');
const progressFile = () => JSON.parse(fs.readFileSync(path.join(app.dataDir, 'progress.json'), 'utf-8'));

async function openStudy(id: string, { latency = 0.06 } = {}): Promise<void> {
  crashes = [];
  page = await openPage(app, crashes);
  await fakeAudio(page, id, latency);
  await page.goto(`${app.url}#/praticar/${id}`);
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

    await (await loopField(page, 'final')).selectOption({ value: '1' });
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
    // What is seen counts up to it
    const counted = () =>
      score().evaluate((el) => [getComputedStyle(el, '::after').animationName, el.style.cssText]);
    expect(await counted()).toEqual(['count', '--counted: 75;']);
    const heads = (verdict: string) =>
      page.locator(`.vf-stavenote[data-verdict="${verdict}"]`).count();
    expect([await heads('right'), await heads('wrong')]).toEqual([6, 2]);

    await button('Descartar').click();
    // The app gathers changes for a while before writing the file
    await expect.poll(() => Object.values(progressFile().takes), { timeout: 15_000 }).toMatchObject([
      { right: 6, wrong: 2, discarded: true, weak: [0, 1] },
    ]);
    await page.goto(`${app.url}#/progresso`);
    await page.getByText('Ver avaliações').click();
    await button('Voltar a contar').click();
    await page.locator('.tempo-card-best', { hasText: '75%' }).waitFor();
  });

  it('trains the weak measure up to its tempo and puts everything back', async () => {
    await openAssessment();
    await page.locator('#transport-bpm').fill('200');
    await (await loopField(page, 'final')).selectOption({ value: '0' });
    await playAfter('Começar avaliação', 'mistakes');
    await score().waitFor();
    // The training will use only the first measure
    await (await loopField(page, 'final')).selectOption({ value: '1' });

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

    // What comes next is a take like any other, and not one more pass
    await playAfter('Avaliar de novo', 'right');
    await page.getByText('Ouvindo: compassos 1 a 2').waitFor();
    await button('Parar').waitFor();
    await score().waitFor();
    expect(await score().textContent()).toBe('100%');
  });

  it('does not play between the passes of a training, but can be stopped in one', async () => {
    await openAssessment();
    await bpm(page).fill('160');
    await (await loopField(page, 'final')).selectOption({ value: '0' });
    await playAfter('Começar avaliação', 'mistakes');
    await score().waitFor();
    await playAfter('Treinar o que errei', 'right');
    expect(await bpm(page).inputValue()).toBe('112');

    // The keys would start the music without the count-in the next pass needs
    await playButton(page).waitFor();
    await page.keyboard.press('Space');
    await page.keyboard.press('Shift+Space');
    await page.waitForTimeout(300);
    expect(await pauseButton(page).count()).toBe(0);

    await pauseButton(page).waitFor();
    await expectPosition(page, /^Contagem/);
    expect(await bpm(page).inputValue()).toBe('124');
    await page.keyboard.press('Space');
    await page.getByText('Treino parado no meio do trecho').waitFor();
    await button('Continuar treino').waitFor();
    // Out of the passes, it plays as always
    await page.keyboard.press('Space');
    await pauseButton(page).waitFor();
  });

  it('waits with the training when the input is lost, and goes on once it is back', async () => {
    await openAssessment();
    await (await loopField(page, 'final')).selectOption({ value: '0' });
    await playAfter('Começar avaliação', 'mistakes');
    await score().waitFor();
    await playAfter('Treinar o que errei', 'right');
    await page.evaluate(() => window.e2e.unplug());
    await page.getByText('A entrada de áudio foi desconectada').waitFor();
    await page.getByText('Treino parado no meio do trecho').waitFor();
    expect(await button('Continuar treino').count()).toBe(0);
    await button('Ligar entrada').click();
    await button('Continuar treino').waitFor();
    await playAfter('Continuar treino', 'right');
    await expect.poll(() => bpm(page).inputValue(), { timeout: 10_000 }).toBe('124');
  });

  it('goes on with a paused training by the key of the assessment', async () => {
    await openAssessment();
    await bpm(page).fill('200');
    await (await loopField(page, 'final')).selectOption({ value: '0' });
    await playAfter('Começar avaliação', 'mistakes');
    await score().waitFor();
    await button('Treinar o que errei').click();
    await pauseButton(page).waitFor();
    await page.keyboard.press('Space');
    const paused = page.getByText('Treino parado no meio do trecho');
    await paused.waitFor();
    await page.keyboard.press('a');
    await pauseButton(page).waitFor();
    expect(await paused.count()).toBe(0);
    expect(await bpm(page).inputValue()).toBe('140');
    await button('Encerrar treino').click();
    expect(await bpm(page).inputValue()).toBe('200');
  });

  it('leaves the music playing when it closes after the result', async () => {
    await openAssessment();
    await (await loopField(page, 'final')).selectOption({ value: '0' });
    await playAfter('Começar avaliação', 'right');
    await score().waitFor();
    await playButton(page).click();
    await pauseButton(page).waitFor();
    await page.getByTitle('Fechar avaliação').click();
    await button('Avaliar').waitFor();
    await page.waitForTimeout(300);
    expect(await pauseButton(page).count()).toBe(1);
  });

  it('stops the clicks of a calibration that is left', async () => {
    await openAssessment();
    const loudness = (ms: number) => page.evaluate((time) => window.e2e.loudness(time), ms);
    await button('Calibrar').click();
    expect(await loudness(1500)).toBeGreaterThan(0.05);
    await page.keyboard.press('r');
    await button('Começar avaliação').waitFor();
    await button('Calibrar').click();
    expect(await loudness(1500)).toBeGreaterThan(0.05);
    await page.getByTitle('Fechar avaliação').click();
    await page.waitForTimeout(300);
    expect(await loudness(1500)).toBeLessThan(0.01);
  });

  it('gives its tips until the first take, and then only when asked', async () => {
    await openAssessment();
    const tips = page.getByText('O app não devolve o som do seu baixo');
    await tips.waitFor();
    await (await loopField(page, 'final')).selectOption({ value: '1' });
    await playAfter('Começar avaliação', 'right');
    await score().waitFor();
    await page.reload();
    await button('Avaliar').click();
    await button('Começar avaliação').waitFor();
    expect(await tips.count()).toBe(0);
    await button('Dicas para avaliar').click();
    await tips.waitFor();
  });

  it('stops listening when it closes', async () => {
    await openAssessment();
    const captured = () => page.evaluate(() => window.e2e.captured);
    await expect.poll(captured).toBeGreaterThan(0);
    await page.getByTitle('Fechar avaliação').click();
    await page.waitForTimeout(300);
    const before = await captured();
    await page.waitForTimeout(500);
    expect(await captured()).toBe(before);
  });

  it('discounts the delay of the output the take was played through', async () => {
    await openAssessment({ latency: 0.15 });
    await page.getByTitle('Entrada, atraso e tolerância').click();
    await field('Atraso do som em milissegundos').fill('80');
    await page.keyboard.press('Escape');
    await (await loopField(page, 'final')).selectOption({ value: '1' });
    await playAfter('Começar avaliação', 'right');
    await score().waitFor();
    expect(await score().textContent()).toBe('0%');
    await page.evaluate(() => {
      window.e2e.output = 'Alto-falantes';
    });
    const outputChanged = page.getByText('A saída de som mudou');
    await outputChanged.waitFor();
    await button('Descontar e corrigir a nota').click();
    await expect.poll(() => score().textContent()).toBe('100%');
    // Nothing was measured with this one
    expect(await outputChanged.count()).toBe(1);
    await page.evaluate(() => {
      window.e2e.output = 'Fones';
    });
    await outputChanged.waitFor({ state: 'detached' });
    await page.getByTitle('Entrada, atraso e tolerância').click();
    const delay = Number(await field('Atraso do som em milissegundos').inputValue());
    expect(delay).toBeGreaterThan(130);
    expect(delay).toBeLessThan(220);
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

  it('lets the delay be typed, also a negative one', async () => {
    await openAssessment();
    await page.getByTitle('Entrada, atraso e tolerância').click();
    const delay = field('Atraso do som em milissegundos');
    await delay.fill('80');
    await delay.press('End');
    for (const left of ['8', '']) {
      await delay.press('Backspace');
      expect(await delay.inputValue()).toBe(left);
    }
    await delay.pressSequentially('-20');
    expect(await delay.inputValue()).toBe('-20');
    await delay.press('Enter');
    expect(await delay.inputValue()).toBe('-20');
    const saved = await page.evaluate(() => window.localStorage.getItem('epart-assessment-v1'));
    expect(Object.values(JSON.parse(saved!).delays)).toContain(-0.02);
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
    await button('Mais ações').waitFor();
    expect(await button('Avaliar').count()).toBe(0);
  });
});
