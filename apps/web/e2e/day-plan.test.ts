import fs from 'node:fs';
import path from 'node:path';
import type { Page } from 'playwright-core';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { PracticeData, PracticeSession, PracticeTake } from '../src/practice-data';
import { openPage, startApp, type TestApp } from './app';
import { bassStudy, bpm, expectPosition, loopRange, pauseButton, playButton } from './player';

const NOTES = Array.from({ length: 6 }, () => 'D2/2@A5 E2@A7');
const DAY = 86_400_000;

let app: TestApp;
let page: Page;
let crashes: string[];

const today = () => new Date().setHours(0, 0, 0, 0);
const progressFile = () => path.join(app.dataDir, 'progress.json');
const readProgress = () => JSON.parse(fs.readFileSync(progressFile(), 'utf-8')) as PracticeData;

const session = (studyId: string, daysAgo: number, seconds: number): PracticeSession => {
  const startedAt = today() - daysAgo * DAY;
  return { studyId, startedAt, endedAt: startedAt + 1000, seconds };
};

const take: PracticeTake = {
  ...{ studyId: 'escala', at: today() - 3 * DAY, bpm: 95, from: 0, to: 5, weak: [3, 2] },
  ...{ notes: 12, right: 8, early: 0, late: 0, wrong: 4, missed: 0, extras: 0 },
};

/** What was practiced before the page is opened. */
function practiced(...ofToday: PracticeSession[]): void {
  const sessions = [
    session('escala', 20, 60),
    session('repertorio/velha', 3, 60),
    session('repertorio/nova', 1, 60),
    ...ofToday,
  ];
  const data: PracticeData = {
    version: 1,
    sessions: Object.fromEntries(sessions.map((s, i) => [`s${i}`, s])),
    takes: { t: take },
    favorites: {},
    settings: { escala: { value: { bpm: 95, loop: { enabled: true, range: [0, 1] } }, at: 1 } },
  };
  fs.writeFileSync(progressFile(), JSON.stringify(data));
}

beforeAll(async () => {
  app = await startApp({
    escala: bassStudy('Escala', 240, NOTES),
    livre: bassStudy('Livre', 240, NOTES),
  });
  for (const [id, status] of Object.entries({ nova: 'learning', velha: 'review' })) {
    const song = bassStudy(id === 'nova' ? 'Nova' : 'Velha', 240, NOTES);
    fs.writeFileSync(
      path.join(app.dataDir, 'repertoire', `${id}.epart.yaml`),
      song.replace('mode: study', `mode: study\nstatus: ${status}`),
    );
  }
});

afterAll(() => app?.stop());

beforeEach(async () => {
  practiced();
  crashes = [];
  page = await openPage(app, crashes);
  page.setDefaultTimeout(8000);
});

afterEach(async () => {
  await page.context().close();
  expect(crashes).toEqual([]);
});

const button = (name: string | RegExp) => page.getByRole('button', { name, exact: true });
const link = (name: string) => page.getByRole('link', { name, exact: true });
const cards = () => page.locator('.plan-card');
const card = (part: string) => cards().filter({ hasText: part });
/** "Part, study" of each item. */
const plan = () =>
  cards().evaluateAll((items) =>
    items.map((item) => {
      const part = item.querySelector('.study-card-meta')?.textContent;
      return `${part}: ${item.querySelector('h2')?.textContent}`;
    }),
  );
const expectPlan = (items: string[]) => expect.poll(plan, { timeout: 8000 }).toEqual(items);

const WHOLE_PLAN = ['Ouvido: Rodada do dia', 'Trecho fraco: Escala', 'Música: Velha', 'Retomar: Livre'];

async function openToday(): Promise<void> {
  await page.goto(`${app.url}#/hoje`);
  await expectPlan(WHOLE_PLAN);
}

const focused = () => page.evaluate(() => document.activeElement?.getAttribute('aria-label'));

const expectLoop = (ends: [string, string] | 'música toda') =>
  expect.poll(() => loopRange(page), { timeout: 8000 }).toEqual(ends);

describe('the plan of the day', () => {
  it('says what to practice and why, and is where the app opens', async () => {
    await page.goto(app.url);
    await expectPlan(WHOLE_PLAN);
    expect(await page.locator('.topbar-nav a').first().textContent()).toBe('Hoje');
    expect(await link('Hoje').getAttribute('aria-current')).toBe('page');
    expect(await card('Trecho fraco').textContent()).toContain(
      'Compassos 3 a 4 · 2 compassos com erros · Avaliado há 3 dias',
    );
    expect(await card('Música').textContent()).toContain('Para relembrar · Praticado há 3 dias');
    expect(await card('Música').textContent()).toContain('0 de 6 min');
    await button('Começar: Rodada do dia').click();
    await page.getByRole('heading', { name: 'Ouvido', level: 1 }).waitFor();
  });

  it('opens the stretch in the loop, and leaves the loop of the study as it was', async () => {
    await openToday();
    await button('Começar: Escala').click();
    await expectLoop(['2', '3']);
    await expectPosition(page, '3 / 6');
    expect(await bpm(page).inputValue()).toBe('95');

    // The study is already open: going back to it does not lose the place
    await page.keyboard.press('Shift+Space');
    await expectPosition(page, /^4 \/ 6/);
    await page.keyboard.press('Space');
    await playButton(page).waitFor();
    await link('Hoje').click();
    await button('Continuar: Escala').click();
    await expectLoop(['2', '3']);
    await expectPosition(page, /^4 \/ 6/);

    // Nor does the stretch go along to the next one, or get lost on the way back
    await link('Hoje').click();
    await button('Começar: Velha').click();
    await page.getByRole('heading', { name: 'Velha' }).waitFor();
    await expectLoop('música toda');
    await expectPosition(page, '1 / 6');
    await page.goBack();
    await button('Continuar: Escala').click();
    await expectLoop(['2', '3']);
    await expectPosition(page, '3 / 6');

    // Another change is written, so the file has what would have been saved
    await bpm(page).fill('96');
    const saved = () => readProgress().settings.escala.value;
    await expect.poll(saved, { timeout: 15_000 }).toEqual({
      bpm: 96,
      loop: { enabled: true, range: [0, 1] },
    });
    await page.goto(`${app.url}#/praticar/livre`);
    await page.getByRole('heading', { name: 'Livre' }).waitFor();
    await expectLoop('música toda');
    await page.goto(`${app.url}#/praticar/escala`);
    await expectLoop(['0', '1']);
  });

  it('opens the same study whole when its stretch leaves the plan', async () => {
    await openToday();
    await button('Começar: Escala').click();
    await expectLoop(['2', '3']);
    await link('Hoje').click();
    await button('Trecho fraco').click();
    await expectPlan(['Ouvido: Rodada do dia', 'Música: Velha', 'Retomar: Escala']);
    await button('Começar: Escala').click();
    await expectLoop(['0', '1']);
    await expectPosition(page, '1 / 6');
  });

  it('counts what is played and tells when it is done', async () => {
    practiced(session('repertorio/velha', 0, 6 * 60 - 3));
    await openToday();
    await expect.poll(() => card('Música').textContent()).toContain('5 de 6 min');
    await button('Continuar: Velha').click();
    await playButton(page).click();
    await pauseButton(page).waitFor();
    await expectPosition(page, /volta 2/);
    await page.locator('.loop-icon.is-turning').waitFor();
    await link('Hoje').click();
    await expect.poll(() => card('Música').textContent()).toContain('Concluído · 6 min');
    expect(await page.getByRole('status').allTextContents()).toContain(
      '6 de 20 min · 1 de 4 concluídos',
    );
    // What comes next stands out, and not what is done
    expect(await page.locator('.plan-card.is-next').textContent()).toContain('Rodada do dia');
    // Opening it again the same day, it is still the same plan
    await page.reload();
    await expectPlan(WHOLE_PLAN);
    await expect.poll(() => card('Música').textContent()).toContain('Concluído');
  });

  it('tells how many questions were answered, and offers another round', async () => {
    const round = { skill: 'intervals', seconds: 60, level: 1, right: 5, items: {}, mixups: {} };
    const write = (questions: number) =>
      fs.writeFileSync(
        path.join(app.dataDir, 'ear.json'),
        JSON.stringify({ version: 1, rounds: { r: { ...round, at: today() + 1000, questions } } }),
      );
    try {
      write(4);
      await openToday();
      await expect.poll(() => card('Ouvido').textContent()).toContain('4 perguntas respondidas');
      await button('Continuar: Rodada do dia').waitFor();
      write(10);
      await page.reload();
      await expect.poll(() => card('Ouvido').textContent()).toContain('10 perguntas respondidas');
      await button('Fazer outra rodada: Rodada do dia').click();
      await page.getByRole('heading', { name: 'Treino de ouvido', level: 1 }).waitFor();
    } finally {
      fs.rmSync(path.join(app.dataDir, 'ear.json'), { force: true });
    }
  });

  it('swaps a suggestion only for today', async () => {
    await openToday();
    expect(await button('Trocar: Livre').count()).toBe(0);
    await button('Trocar: Velha').focus();
    await page.keyboard.press('Enter');
    const swapped = WHOLE_PLAN.map((item) => item.replace('Velha', 'Nova'));
    await expectPlan(swapped);
    // There is no other to swap for, and the button went away with the focus
    await expect.poll(focused).toBe('Começar: Nova');
    await page.reload();
    await expectPlan(swapped);
    expect(await button(/^Trocar/).count()).toBe(0);

    await page.clock.setFixedTime(today() + DAY + 9 * 3_600_000);
    await page.reload();
    await expectPlan(WHOLE_PLAN);
  });

  it('keeps the focus on the swap button while there is another to swap for', async () => {
    const liked = { value: true, at: 1 };
    const favorites = { 'repertorio/velha': liked, 'repertorio/nova': liked };
    fs.writeFileSync(progressFile(), JSON.stringify({ ...readProgress(), favorites }));
    await page.goto(`${app.url}#/hoje`);
    await cards().first().waitFor();
    for (const part of ['Ouvido', 'Trecho fraco', 'Música']) await button(part).click();
    await expectPlan(['Retomar: Escala']);
    await button('Trocar: Escala').focus();
    for (const name of ['Velha', 'Nova']) {
      await page.keyboard.press('Enter');
      await expectPlan([`Retomar: ${name}`]);
      expect(await focused()).toBe(`Trocar: ${name}`);
    }
    await page.keyboard.press('Enter');
    await expectPlan(['Retomar: Livre']);
    await expect.poll(focused).toBe('Começar: Livre');
  });

  it('remembers the length and the parts, and always keeps one of them', async () => {
    await openToday();
    await button('30 min').click();
    await button('Ouvido').click();
    await button('Retomar').click();
    await expectPlan(['Trecho fraco: Escala', 'Música: Velha']);
    await page.reload();
    await expectPlan(['Trecho fraco: Escala', 'Música: Velha']);
    expect(await button('30 min').getAttribute('aria-pressed')).toBe('true');
    expect(await button('Ouvido').getAttribute('aria-pressed')).toBe('false');
    expect(await card('Música').textContent()).toContain('0 de 16 min');

    await button('Música').click();
    await expectPlan(['Trecho fraco: Escala']);
    expect(await button('Trecho fraco').isDisabled()).toBe(true);
    await button('Ouvido').click();
    await expectPlan(['Ouvido: Rodada do dia', 'Trecho fraco: Escala']);
    expect(await button('Trecho fraco').isDisabled()).toBe(false);
  });
});

describe('the strip of the plan', () => {
  const strip = () => page.locator('.plan-strip');
  const stripText = () => strip().locator('p').textContent();

  it('follows the time without stopping the music, and goes on to the next item', async () => {
    practiced(session('escala', 0, 5 * 60 - 3));
    await openToday();
    await button('Continuar: Escala').click();
    await expect.poll(stripText).toBe('Plano do dia · Trecho fraco · 4 de 5 min');
    await playButton(page).click();
    await expect.poll(stripText, { timeout: 15_000 }).toContain('5 min concluídos');
    const animation = () =>
      strip().locator('.plan-done .icon').evaluate((el) => getComputedStyle(el).animationName);
    expect(await animation()).toBe('pop');
    await page.emulateMedia({ reducedMotion: 'reduce' });
    expect(await animation()).toBe('none');
    expect(await pauseButton(page).isVisible()).toBe(true);

    await button('Próximo').click();
    await page.getByRole('heading', { name: 'Velha' }).waitFor();
    await playButton(page).waitFor();
    await expect.poll(stripText).toBe('Plano do dia · Música · 0 de 6 min');
    await expectLoop('música toda');
    await button('Próximo').click();
    await page.getByRole('heading', { name: 'Livre' }).waitFor();
    await expect.poll(stripText).toBe('Plano do dia · Retomar · 0 de 4 min');
    // The only one left behind is not a study
    await button('Próximo').click();
    await page.getByRole('heading', { name: 'Ouvido', level: 1 }).waitFor();
  });

  it('is only there for a study opened from the plan, until it is closed', async () => {
    await openToday();
    await button('Começar: Livre').click();
    await strip().waitFor();
    await link('Toque Livre').click();
    await page.locator('.lab-panel').waitFor();
    await link('Praticar').click();
    await strip().waitFor();
    await button('Fechar').click();
    await expect.poll(() => strip().count()).toBe(0);

    await link('Hoje').click();
    await button('Começar: Livre').click();
    await strip().waitFor();
    // By its address, as from the Biblioteca
    await page.goto(`${app.url}#/praticar/escala`);
    await page.getByRole('heading', { name: 'Escala' }).waitFor();
    await expect.poll(() => strip().count()).toBe(0);
    await page.goto(`${app.url}#/praticar/livre`);
    await page.getByRole('heading', { name: 'Livre' }).waitFor();
    await page.locator('.score-measure-wrapper').first().waitFor();
    expect(await strip().count()).toBe(0);
  });

  it('says so when the whole plan is done', async () => {
    practiced(session('escala', 0, 1200));
    await openToday();
    for (const part of ['Ouvido', 'Música', 'Retomar']) await button(part).click();
    await expectPlan(['Trecho fraco: Escala']);
    await expect.poll(() => page.getByRole('status').allTextContents()).toContain('Plano do dia concluído');
    await button('Praticar mais: Escala').click();
    await expect.poll(stripText).toContain('Tudo concluído por hoje');
    expect(await button('Próximo').count()).toBe(0);
  });
});

describe('on a phone', () => {
  beforeEach(() => page.setViewportSize({ width: 375, height: 740 }));

  const isOnScreen = (name: string) =>
    link(name).evaluate((el) => {
      const { left, right } = el.getBoundingClientRect();
      return left >= 0 && right <= window.innerWidth;
    });

  it('reaches every page from the menu, and shows which one is open', async () => {
    await openToday();
    const names = await page.locator('.topbar-nav a').allTextContents();
    expect(names).toHaveLength(7);
    for (const name of [...names].reverse()) {
      await link(name).click();
      await expect.poll(() => link(name).getAttribute('aria-current')).toBe('page');
      await expect.poll(() => isOnScreen(name), { message: name }).toBe(true);
    }
    // Opened by its address, without touching the menu
    await page.goto(`${app.url}#/progresso`);
    await page.reload();
    await expect.poll(() => isOnScreen('Progresso')).toBe(true);
  });

  it('fits the plan in the screen', async () => {
    await openToday();
    const main = page.locator('.library-page:has(.plan-list)');
    expect(await main.evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0);
    for (const name of [/^Ouvido$/, /^Retomar$/, /^30 min$/, 'Trocar: Velha', 'Começar: Velha']) {
      const box = await button(name).boundingBox();
      expect(box!.x, String(name)).toBeGreaterThanOrEqual(0);
      expect(box!.x + box!.width, String(name)).toBeLessThanOrEqual(375);
    }
    await button('Começar: Velha').click();
    await page.locator('.plan-strip').waitFor();
    for (const name of ['Próximo', 'Fechar']) {
      const box = await button(name).boundingBox();
      expect(box!.x + box!.width, name).toBeLessThanOrEqual(375);
    }
  });
});
