import type { Page } from 'playwright-core';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { openPage, startApp, type TestApp } from './app';
import { bassStudy } from './player';

const NOTES = Array.from({ length: 6 }, () => 'D2/4@A5 E2@A7 D2 E2');

let app: TestApp;
let page: Page;
let crashes: string[];

beforeAll(async () => {
  app = await startApp({ baixo: bassStudy('Teste', 240, NOTES) });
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
});
