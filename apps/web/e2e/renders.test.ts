import type { Page } from 'playwright-core';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { openPage, startApp, type TestApp } from './app';
import { fakeAudio } from './fake-audio';
import { bassStudy, bpm, expectPosition, playButton } from './player';

const NOTES = ['D2/8@A5 E2@A7 D2@A5 A1@E5 r/2', 'A1/1@E5', 'G2/4@D5 r G2 r', 'D2/2@A5 D2'];

let app: TestApp;
let page: Page;
let crashes: string[];

beforeAll(async () => {
  app = await startApp({ baixo: bassStudy('Teste', 240, NOTES) });
});

afterAll(() => app?.stop());

/** What React builds the page from, only as far as counting needs. */
interface Fiber {
  tag: number;
  flags: number;
  type: { name?: string; displayName?: string; type?: { name?: string } } | null;
  child: Fiber | null;
  sibling: Fiber | null;
  alternate: Fiber | null;
}

interface Counts {
  frames: number;
  /** How many times each component was drawn, by name. */
  drawn: Record<string, number>;
}

/** Counts from outside, by the way React tells its developer tools of what it did. */
async function countRenders(): Promise<void> {
  await page.addInitScript(() => {
    const counts: Counts = { frames: 0, drawn: {} };
    const count = () => {
      counts.frames++;
      requestAnimationFrame(count);
    };
    requestAnimationFrame(count);

    const visit = (fiber: Fiber) => {
      const before = fiber.alternate;
      // Functions, with or without `memo`, that ran this time
      if ([0, 11, 14, 15].includes(fiber.tag) && fiber.flags & 1) {
        const { type } = fiber;
        const name = type?.displayName ?? type?.name ?? type?.type?.name ?? '?';
        counts.drawn[name] = (counts.drawn[name] ?? 0) + 1;
      }
      // The same child as before: nothing below was drawn
      if (before && before.child === fiber.child) return;
      for (let child = fiber.child; child; child = child.sibling) visit(child);
    };
    Object.assign(window, {
      counts,
      __REACT_DEVTOOLS_GLOBAL_HOOK__: {
        supportsFiber: true,
        renderers: new Map(),
        inject: () => 1,
        checkDCE: () => {},
        onScheduleFiberRoot: () => {},
        onCommitFiberUnmount: () => {},
        onPostCommitFiberRoot: () => {},
        onCommitFiberRoot: (_renderer: number, root: { current: Fiber }) => visit(root.current),
      },
    });
  });
}

const reset = () =>
  page.evaluate(() => {
    const { counts } = window as unknown as { counts: Counts };
    Object.assign(counts, { frames: 0, drawn: {} });
  });
const read = () => page.evaluate(() => (window as unknown as { counts: Counts }).counts);

/** Room for the changes that do concern the whole page, such as saving the practice. */
const FEW = 4;

const expectFew = ({ drawn }: Counts, names: readonly string[]) => {
  for (const name of names) expect(drawn[name] ?? 0, name).toBeLessThanOrEqual(FEW);
};

beforeEach(async () => {
  crashes = [];
  page = await openPage(app, crashes);
  page.setDefaultTimeout(8000);
  await countRenders();
  await page.goto(`${app.url}#/praticar/baixo`);
  await page.locator('.score-measure-wrapper').first().waitFor();
});

afterEach(async () => {
  await page.context().close();
  expect(crashes).toEqual([]);
});

describe('while the music plays', () => {
  it('only what follows the notes is drawn again, and not on every frame', async () => {
    // Otherwise a name that changed would pass as never drawn
    const { drawn } = await read();
    const pages = ['PracticePage', 'LibraryPage', 'RepertoirePage'];
    const still = ['App', 'TopBar', ...pages, 'StudyHeader', 'TransportBar'];
    for (const name of [...still, 'ScoreView', 'FretboardView', 'Position']) {
      expect(drawn[name], name).toBeGreaterThan(0);
    }

    await page.keyboard.press('Shift+Space');
    await expectPosition(page, '2 / 4');
    await reset();
    await expectPosition(page, /^2 \/ 4 · volta 2/);
    const counts = await read();
    expect(counts.frames).toBeGreaterThan(40);
    expectFew(counts, still);
    // Four measures, and what makes the whole page be drawn
    expect(counts.drawn.ScoreView).toBeLessThanOrEqual(4 + FEW);
    expect(counts.drawn.Position).toBeGreaterThanOrEqual(4);
    expect(counts.drawn.FretboardView).toBeGreaterThanOrEqual(4);
  });

  it('the strip of the plan follows the practice, and not the music', async () => {
    await page.getByRole('link', { name: 'Hoje', exact: true }).click();
    await page.getByRole('button', { name: /^(Começar|Continuar): Teste$/ }).click();
    await page.locator('.plan-strip').waitFor();
    expect((await read()).drawn.PlanStrip).toBeGreaterThan(0);

    await page.keyboard.press('Shift+Space');
    await expectPosition(page, '2 / 4');
    await reset();
    await expectPosition(page, /^2 \/ 4 · volta 2/);
    const counts = await read();
    expect(counts.frames).toBeGreaterThan(40);
    expectFew(counts, ['App', 'PracticePage', 'PlanStrip', 'StudyHeader', 'TransportBar']);
  });

  it('Toque Livre goes from beat to beat without drawing the page', async () => {
    await page.getByRole('link', { name: 'Toque Livre', exact: true }).click();
    await page.locator('.lab-panel').waitFor();
    const { drawn } = await read();
    const pages = ['LiveLabPage', 'LibraryPage', 'RepertoirePage'];
    const still = ['App', 'TopBar', ...pages, 'LiveLab', 'TransportBar'];
    for (const name of [...still, 'ChordChart']) expect(drawn[name], name).toBeGreaterThan(0);

    await page.getByLabel('Cifras', { exact: true }).fill('| Dm7 | G7 | Cmaj7 | A7 |');
    await page.getByRole('button', { name: 'Aplicar', exact: true }).click();
    await expectPosition(page, '1 / 4');
    await bpm(page).fill('200');
    await playButton(page).click();
    await expectPosition(page, /^2 \/ 4/);
    await reset();
    await expectPosition(page, /^4 \/ 4/);
    const counts = await read();
    expect(counts.frames).toBeGreaterThan(20);
    expectFew(counts, still);
    // Each of the beats, but not the frames between them
    expect(counts.drawn.ChordChart).toBeGreaterThanOrEqual(4);
    expect(counts.drawn.ChordChart).toBeLessThanOrEqual(12 + FEW);
  });

  it('an assessment counts the notes as it hears, without drawing the page', async () => {
    await fakeAudio(page, 'baixo', 0.06);
    await page.reload();
    await bpm(page).fill('60');
    // A single note, four seconds long
    await page.getByLabel('Compasso final do loop').selectOption({ label: '2' });
    await page.getByLabel('Compasso inicial do loop').selectOption({ label: '2' });
    await page.getByRole('button', { name: 'Avaliar', exact: true }).click();
    await page.getByRole('button', { name: 'Começar avaliação', exact: true }).click();
    await expectPosition(page, '2 / 4');
    await page.locator('.review-panel .verdict-counts').waitFor();
    await reset();
    await page.waitForTimeout(2500);
    const counts = await read();
    expect(counts.frames).toBeGreaterThan(50);
    expectFew(counts, ['App', 'PracticePage', 'AssessmentPanel', 'LibraryPage', 'TransportBar']);
    expect(counts.drawn.LiveCounts).toBeGreaterThan(10);
  });
});
