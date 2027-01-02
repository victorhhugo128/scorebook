import type { Page } from 'playwright-core';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { openPage, startApp, type TestApp } from './app';
import { bassStudy } from './player';

const NOTES = Array.from({ length: 6 }, () => 'D2/4@A5 E2@A7 D2 E2');

let app: TestApp;
let page: Page;
let crashes: string[];

beforeAll(async () => {
  app = await startApp({
    baixo: bassStudy('Teste', 240, NOTES),
    cheio: bassStudy('Cheio', 100, [`E1/16@E0${' F#1@E2 G1@E3'.repeat(7)} E1@E0`]),
    // Enough of them for the Biblioteca to scroll
    ...Object.fromEntries(
      Array.from({ length: 12 }, (_, i) => [`lista-${i}`, bassStudy(`Lista ${i}`, 100, NOTES)]),
    ),
  });
});

afterAll(() => app?.stop());

beforeEach(async () => {
  crashes = [];
  page = await openPage(app, crashes);
  page.setDefaultTimeout(8000);
  await page.setViewportSize({ width: 375, height: 740 });
  await page.goto(`${app.url}#/praticar/baixo`);
  await page.locator('.score-measure-wrapper').first().waitFor();
});

afterEach(async () => {
  await page.context().close();
  expect(crashes).toEqual([]);
});

/** Opens a menu and tells which of its controls are covered by something else. */
async function coveredIn(name: string): Promise<string[]> {
  await page.getByRole('button', { name, exact: true }).click();
  const panel = page.locator('.popover-panel');
  await panel.waitFor();
  const { controls, covered } = await panel.evaluate((el) => {
    const all = [...el.querySelectorAll('button, input, select')];
    const isCovered = (control: Element) => {
      // The list scrolls when it is longer than the screen
      control.scrollIntoView({ block: 'nearest' });
      const { x, y, width, height } = control.getBoundingClientRect();
      const top = document.elementFromPoint(x + width / 2, y + height / 2);
      return !(top && (control.contains(top) || top.closest('label')?.contains(control)));
    };
    return {
      controls: all.length,
      covered: all.filter(isCovered).map((c) => c.textContent || c.closest('label')?.textContent || c.id),
    };
  });
  expect(controls, name).toBeGreaterThan(0);
  await page.keyboard.press('Escape');
  return covered;
}

describe('on a phone', () => {
  it('opens the menus over the transport bar', async () => {
    for (const name of ['Exibir', 'Tema de cores', 'Mais ações']) {
      expect(await coveredIn(name), name).toEqual([]);
    }
    await page.goto(`${app.url}#/toque-livre`);
    expect(await coveredIn('Salvar'), 'Salvar').toEqual([]);
  });

  it('changes pages without the menu moving the page up or down', async () => {
    const library = page.locator('.library-page').filter({ hasText: 'Lista 11' });
    await page.goto(`${app.url}#/biblioteca`);
    const card = page.getByRole('link', { name: /Lista 11/ });
    await card.scrollIntoViewIfNeeded();
    const scrolled = await library.evaluate((el) => el.scrollTop);
    expect(scrolled).toBeGreaterThan(300);
    await card.click();
    await page.getByRole('heading', { name: 'Lista 11' }).waitFor();
    await page.goBack();
    await card.waitFor();
    await expect.poll(() => library.evaluate((el) => el.scrollTop)).toBe(scrolled);

    // As when the bar of the browser takes room from the app, and the top of it goes out of sight
    await page.addStyleTag({ content: '.studio-shell { height: calc(100vh + 300px) }' });
    await page.evaluate(() => window.scrollTo(0, 300));
    for (const [hash, name] of [['#/progresso', 'Progresso'], ['#/hoje', 'Hoje']]) {
      await page.evaluate((to) => (window.location.hash = to), hash);
      const open = page.locator('.topbar-nav [aria-current="page"]');
      await expect.poll(() => open.textContent()).toBe(name);
      expect(await page.evaluate(() => window.scrollY), name).toBe(300);
    }
  });

  it('keeps the actions of the study on the screen', async () => {
    const main = page.locator('.workspace-main');
    expect(await main.evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0);
    for (const name of ['Avaliar', 'Corrigir notas', 'Mais ações']) {
      const box = await page.getByRole('button', { name, exact: true }).boundingBox();
      expect(box!.x, name).toBeGreaterThanOrEqual(0);
      expect(box!.x + box!.width, name).toBeLessThanOrEqual(375);
    }
    // All in one line, which leaves the room for the score
    const middles = await page
      .locator('.page-header-actions .btn:visible')
      .evaluateAll((all) =>
        all.map((el) => el.getBoundingClientRect()).map(({ y, height }) => Math.round(y + height / 2)),
      );
    expect(middles.length).toBeGreaterThan(4);
    expect(new Set(middles).size).toBe(1);
    await page.getByRole('button', { name: 'Mais ações', exact: true }).click();
    const menu = page.getByRole('dialog', { name: 'Mais ações' });
    for (const name of ['Exportar PDF', 'Editar com IA']) {
      const box = await menu.getByRole('button', { name, exact: true }).boundingBox();
      expect(box!.x, name).toBeGreaterThanOrEqual(0);
      expect(box!.x + box!.width, name).toBeLessThanOrEqual(375);
    }
  });

  it('shows every note without scrolling the score sideways', async () => {
    for (const id of ['baixo', 'cheio']) {
      await page.goto(`${app.url}#/praticar/${id}`);
      await page.getByRole('heading', { name: id === 'cheio' ? 'Cheio' : 'Teste' }).waitFor();
      for (const width of [375, 390]) {
        await page.setViewportSize({ width, height: 780 });
        const hidden = () =>
          page.locator('.score-viewport').evaluate((view) => {
            const { left, right } = view.getBoundingClientRect();
            const heads = [...view.querySelectorAll('.vf-notehead')];
            const isHidden = (head: Element) => {
              const box = head.getBoundingClientRect();
              return box.left < left || box.right > right;
            };
            return heads.length === 0 ? 'no notes' : heads.filter(isHidden).length;
          });
        await expect.poll(hidden, { message: `${id}, ${width} px` }).toBe(0);
      }
    }
  });
});
