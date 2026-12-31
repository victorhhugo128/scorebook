import type { Page } from 'playwright-core';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { openPage, startApp, type TestApp } from './app';

interface Written {
  key?: string;
  time?: string;
  instrument?: string;
}

function study(
  { key = 'C', time = '4/4', instrument = 'bass_4_eadg' }: Written,
  measures: readonly string[],
): string {
  return `title: "Teste"
mode: study
instrument: ${instrument}
key: ${key}
time: ${time}
tempo: { default: 100, min: 40, max: 240 }
measures:
${measures.map((notes) => `  - { ${notes.includes(':') ? notes : `notes: "${notes}"`} }\n`).join('')}`;
}

const times = <T>(count: number, value: T): T[] => Array.from({ length: count }, () => value);

const SIXTEENTHS =
  'E1/16@E0 G1@E3 A1@E5 B1@A2 D2@A5 E2@D2 D2@A5 B1@A2 A1@E5 G1@E3 E1@E0 G1@E3 A1@E5 B1@A2 A1@E5 G1@E3';

let app: TestApp;
let page: Page;
let crashes: string[];

beforeAll(async () => {
  app = await startApp({
    semicolcheias: study({ key: 'G' }, times(6, SIXTEENTHS)),
  });
});

afterAll(() => app?.stop());

const measure = (number: number) => page.locator(`.score-card [data-measure="${number - 1}"]`);

async function open(id: string, width = 1280, height = 900): Promise<void> {
  await page.setViewportSize({ width, height });
  await page.goto(`${app.url}#/praticar/${id}`);
  await page.locator('.score-card .vf-notehead').first().waitFor();
}

/** How far the last note of each measure is from its barline; negative when it goes over. */
const roomAtTheEnd = () =>
  page.evaluate(() =>
    Array.from(document.querySelectorAll('.score-card [data-measure]'), (el) => {
      const ends = Array.from(
        el.querySelectorAll('.vf-notehead'),
        (head) => head.getBoundingClientRect().right,
      );
      return Math.round(el.getBoundingClientRect().right - Math.max(...ends));
    }),
  );

beforeEach(async () => {
  crashes = [];
  page = await openPage(app, crashes);
  page.setDefaultTimeout(8000);
});

afterEach(async () => {
  await page.context().close();
  expect(crashes).toEqual([]);
});

describe('spacing of the notes', () => {
  it('takes no room for the flags that beamed notes do not have', async () => {
    await open('semicolcheias');
    const room = await roomAtTheEnd();
    expect(room).toHaveLength(6);
    for (const px of room) expect(px).toBeGreaterThan(5);
  });
});
