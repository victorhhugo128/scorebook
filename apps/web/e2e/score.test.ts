import type { Page } from 'playwright-core';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { openPage, startApp, type TestApp } from './app';
import { expectPosition } from './player';

interface Written {
  key?: string;
  time?: string;
  instrument?: string;
  bpm?: number;
}

function study(
  { key = 'C', time = '4/4', instrument = 'bass_4_eadg', bpm = 100 }: Written,
  measures: readonly string[],
): string {
  return `title: "Teste"
mode: study
instrument: ${instrument}
key: ${key}
time: ${time}
tempo: { default: ${bpm}, min: 40, max: 240 }
measures:
${measures.map((notes) => `  - { ${notes.includes(':') ? notes : `notes: "${notes}"`} }\n`).join('')}`;
}

const times = <T>(count: number, value: T): T[] => Array.from({ length: count }, () => value);

const SIXTEENTHS =
  'E1/16@E0 G1@E3 A1@E5 B1@A2 D2@A5 E2@D2 D2@A5 B1@A2 A1@E5 G1@E3 E1@E0 G1@E3 A1@E5 B1@A2 A1@E5 G1@E3';
/** Almost every one with an accidental, in the key of E. */
const CHROMATIC =
  'E1/16@E0 G1@E3 G#1@E4 A1@E5 A#1@A1 B1@A2 D2@A5 D#2@A6 E2@D2 D#2@A6 D2@A5 B1@A2 A#1@A1 A1@E5 G#1@E4 G1@E3';
/** VexFlow by itself takes these more than 400 px beyond a measure about 1250 px wide. */
const THIRTY_SECONDS =
  'G2/32@D5 E2@D2 F2@D3 E1@E0 B1@A2 A2@D7 B1@A2[S] r G#1@E4[S] F1@E1 E1@E0 G#1@E4 r C#2@A4[S] B1@A2 A1@E5[S] ' +
  'D#2@A6 F2@D3 C#2@A4 A1@E5 Ab2@D6 C#2@A4 D2@A5 G#1@E4 r F1@E1 A1@E5 E1@E0 B1@A2 C3@G5 E1@E0 G2@D5';
const QUARTERS = 'D2/4@A5 E2@A7 D2 E2';

const equal = (figure: string, count: number) => `G1/${figure}@E3${' B1@A2'.repeat(count - 1)}`;

/** The music of a study in each time signature, and how many notes each beam joins. */
const BEAMS: ReadonlyArray<readonly [time: string, measures: string[], expected: number[][]]> = [
  ['3/8', [equal('8', 3), equal('16', 6)], [[3], [6]]],
  ['6/8', [equal('8', 6), equal('16', 12), 'G1/4@E3 B1/8@A2 D2/4.@A5'], [[3, 3], [6, 6], []]],
  ['9/8', [equal('8', 9)], [[3, 3, 3]]],
  ['12/8', [equal('8', 12)], [[3, 3, 3, 3]]],
  ['3/4', [equal('8', 6)], [[2, 2, 2]]],
  ['4/4', [equal('8', 8), equal('16', 16), equal('8t', 12)], [[2, 2, 2, 2], [4, 4, 4, 4], [3, 3, 3, 3]]],
  ['2/2', [equal('8', 8), equal('16', 16), 'G1/4@E3 B1/8@A2 B1 B1 B1 D2/4@A5'], [[4, 4], [8, 8], [2, 2]]],
];
const beamsId = (time: string) => `barras-${time.replace('/', '-')}`;

let app: TestApp;
let page: Page;
let crashes: string[];

beforeAll(async () => {
  app = await startApp({
    semicolcheias: study({ key: 'G' }, times(6, SIXTEENTHS)),
    fusas: study({ key: 'Eb' }, [`chord: E7, notes: "${THIRTY_SECONDS}"`]),
    ...Object.fromEntries(
      BEAMS.map(([time, measures]) => [beamsId(time), study({ time }, measures)]),
    ),
    nomes: study({ time: '3/8' }, ['G2/8@D5 D2@A5 B1@A2']),
    tecnicas: study({}, ['E1/4@E0[S] E2@D2[P] G1@E3[.] A1@E5[h]']),
    piano: study({ instrument: 'piano_88' }, [
      'notes: "C5/2 r", left: "C3/2 G2_"',
      'notes: "C5/1", left: "G2/2_ G2_"',
      'notes: "C5/1", left: "C3/1"',
    ]),
    ligaduras: study({}, ['D2/4@A5_ E2@A7 D2@A5_ r', 'D2/2@A5_ D2@A5']),
    longa: study({ bpm: 40 }, ['D2/1@A5', 'E2/1@A7']),
    base: study({}, [QUARTERS, 'chord: C']).replace('mode: study', 'mode: backing'),
    simples: study({}, times(5, QUARTERS)),
    cheios: study({ key: 'E' }, [
      ...times(3, CHROMATIC),
      ...times(2, QUARTERS),
      // Wider than a row
      `${CHROMATIC.replace('/16', '/32')} ${CHROMATIC.replace('/16', '/32')}`,
    ]),
  });
});

afterAll(() => app?.stop());

/** How many notes each beam of a measure joins, in order. */
const beams = (number: number) =>
  measure(number).evaluate((el) => {
    const stems = Array.from(el.querySelectorAll('.vf-stem'), (s) => s.getBoundingClientRect().x);
    return Array.from(el.querySelectorAll('.vf-beam'), (beam) => {
      const { left, right } = beam.getBoundingClientRect();
      return new Set(stems.filter((x) => x > left - 2 && x < right + 2).map(Math.round)).size;
    });
  });

const measure = (number: number) => page.locator(`.score-card [data-measure="${number - 1}"]`);

async function open(id: string, width = 1280, height = 900): Promise<void> {
  await page.setViewportSize({ width, height });
  await page.goto(`${app.url}#/praticar/${id}`);
  await page.locator('.score-card .vf-notehead').first().waitFor();
}

/** How far the last note of each measure is from its barline; negative when it goes over. */
const roomAtTheEnd = (place = '.score-card') =>
  page.evaluate((selector) =>
    Array.from(document.querySelectorAll(`${selector} [data-measure]`), (el) => {
      const ends = Array.from(
        el.querySelectorAll('.vf-notehead'),
        (head) => head.getBoundingClientRect().right,
      );
      return Math.round(el.getBoundingClientRect().right - Math.max(...ends));
    }),
    place,
  );

/** The number of measures in each row of the score. */
const rows = () =>
  page.evaluate(() => {
    const tops = Array.from(document.querySelectorAll('.score-card [data-measure]'), (el) =>
      Math.round(el.getBoundingClientRect().top),
    );
    return [...new Set(tops)].map((top) => tops.filter((other) => other === top).length);
  });

beforeEach(async () => {
  crashes = [];
  page = await openPage(app, crashes);
  page.setDefaultTimeout(8000);
});

afterEach(async () => {
  await page.context().close();
  expect(crashes).toEqual([]);
});

describe('beams', () => {
  it.each(BEAMS)('join the notes of each beat in %s', async (time, _, expected) => {
    await open(beamsId(time));
    for (const [idx, sizes] of expected.entries()) {
      expect(await beams(idx + 1), `measure ${idx + 1}`).toEqual(sizes);
    }
  });
});

describe('note names', () => {
  it('are written below the beams', async () => {
    await open('nomes');
    const { name, beam } = await measure(1).evaluate((el) => ({
      name: el.querySelector('.vf-annotation')!.getBoundingClientRect().top,
      beam: el.querySelector('.vf-beam')!.getBoundingClientRect().top,
    }));
    // The beam goes down from the first note, so its box begins there
    const BEAM_WIDTH = 5;
    expect(name).toBeGreaterThanOrEqual(beam + BEAM_WIDTH);
  });
});

describe('ties', () => {
  const ties = (number: number) => measure(number).locator('.vf-stavetie').count();

  it('go over the barline in the left hand too', async () => {
    await open('piano');
    // Half of it, then the other half and the one inside; what is held to another pitch has none
    expect([await ties(1), await ties(2), await ties(3)]).toEqual([1, 2, 0]);
  });

  it('only join notes of the same pitch', async () => {
    await open('ligaduras');
    // On the staff and on the tab
    expect([await ties(1), await ties(2)]).toEqual([0, 2]);
  });
});

describe('while the notes are reviewed', () => {
  it('puts a note in a measure with nothing written', async () => {
    await open('base');
    await page.getByRole('button', { name: 'Revisar notas', exact: true }).click();
    await measure(2).locator('.score-measure-svg-host').click();
    await expect.poll(() => measure(2).locator('.note-mark.is-selected').count()).toBe(1);
    await page.keyboard.press('Enter');
    await expect
      .poll(() => measure(2).locator('.vf-tabnote text').allTextContents())
      .toContain('7');
  });

  it('does not ask for another click to complete the loop', async () => {
    await open('simples');
    await page.getByRole('button', { name: 'Revisar notas', exact: true }).click();
    await measure(2).locator('.vf-notehead').first().click();
    await page.getByRole('button', { name: 'Ouvir trecho', exact: true }).click();
    const toolbar = page.locator('.score-toolbar');
    await expect.poll(() => toolbar.innerText()).toContain('Repetindo o compasso 2');
    expect(await toolbar.innerText()).not.toContain('Clique em outro');
  });

  it('keeps the light on the note being played when the measure is drawn again', async () => {
    await open('longa');
    await page.getByRole('button', { name: 'Revisar notas', exact: true }).click();
    await measure(1).locator('.vf-notehead').click();
    await page.keyboard.press('Shift+Space');
    // On the staff and on the tab
    const lit = measure(1).locator('[data-epart-active="true"]');
    await expect.poll(() => lit.count()).toBe(2);
    await page.keyboard.press('ArrowUp');
    await expect
      .poll(() => measure(1).locator('.vf-tabnote text').allTextContents())
      .toEqual(['6']);
    expect(await lit.count()).toBe(2);
    await expectPosition(page, /^1 \/ 2/);
  });
});

describe('without the staff', () => {
  it('writes slap, pop and staccato over the tab', async () => {
    await open('tecnicas');
    const written = () => measure(1).locator('.vf-annotation').allTextContents();
    const before = await written();
    expect(before).toEqual(expect.arrayContaining(['S', 'Pop']));
    await page.getByRole('button', { name: 'Partitura', exact: true }).click();
    await measure(1).locator('.vf-stavenote').first().waitFor({ state: 'detached' });
    expect(await written()).toEqual(before);
    const dots = (note: number) => measure(1).locator('.vf-tabnote').nth(note).locator('> path');
    expect([await dots(1).count(), await dots(2).count()]).toEqual([0, 1]);
  });
});

describe('spacing of the notes', () => {
  it('takes no room for the flags that beamed notes do not have', async () => {
    await open('semicolcheias');
    const room = await roomAtTheEnd();
    expect(room).toHaveLength(6);
    for (const px of room) expect(px).toBeGreaterThan(5);
  });

  it('gives a busy measure the width it needs, in any window', async () => {
    for (const width of [1024, 1280, 1440]) {
      await open('cheios', width);
      const room = await roomAtTheEnd();
      expect(room).toHaveLength(6);
      for (const px of room) expect(px, `${width} px`).toBeGreaterThan(5);
      const viewport = page.locator('.score-viewport');
      expect(await viewport.evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0);
    }
    // The simple ones stay as they were
    await open('simples');
    expect(await rows()).toEqual([4, 1]);
  });

  it('keeps many short notes inside the measure', async () => {
    await open('fusas', 1333);
    const [room] = await roomAtTheEnd();
    expect(room).toBeGreaterThan(5);
    expect(room).toBeLessThan(100);
  });

  it('gives a busy measure the width it needs on paper too', async () => {
    await page.addInitScript(() => {
      window.print = () => {};
    });
    await open('cheios');
    await page.getByRole('button', { name: 'Mais ações', exact: true }).click();
    await page.getByRole('button', { name: 'Exportar PDF' }).click();
    await page.locator('.print-sheet .vf-notehead').first().waitFor({ state: 'attached' });
    const room = await roomAtTheEnd('.print-sheet');
    expect(room).toHaveLength(6);
    for (const px of room) expect(px).toBeGreaterThan(3);
    const widest = await page
      .locator('.print-row-measures')
      .evaluateAll((all) => Math.max(...all.map((el) => el.scrollWidth - el.clientWidth)));
    expect(widest).toBeLessThanOrEqual(1);
  });

  it('selects the note that is clicked, up to the last one of a busy measure', async () => {
    await open('cheios', 800);
    await page.getByRole('button', { name: 'Revisar notas', exact: true }).click();
    const zoom = (number: number) =>
      measure(number).evaluate((el) => Number(getComputedStyle(el.parentElement!).zoom));
    expect(await zoom(1)).toBe(1);
    // It does not fit even by itself
    expect(await zoom(6)).toBeLessThan(1);
    for (const number of [1, 6]) {
      await measure(number).locator('.vf-notehead').last().click();
      const title = page.locator('.review-title');
      await expect.poll(() => title.innerText()).toContain(`compasso ${number}`);
      const { mark, fret } = await measure(number).evaluate((el) => {
        const middle = (found: Element) => {
          const { left, right } = found.getBoundingClientRect();
          return (left + right) / 2;
        };
        return {
          mark: middle(el.querySelector('.note-mark.is-selected')!),
          fret: middle([...el.querySelectorAll('.vf-tabnote text')].at(-1)!),
        };
      });
      expect(Math.abs(mark - fret)).toBeLessThan(5);
    }
  });
});
