import type { Locator, Page } from 'playwright-core';
import { expect } from 'vitest';

/** A study for the bass with one entry of `notes` per measure. */
export function bassStudy(title: string, bpm: number, notes: readonly string[]): string {
  return `title: "${title}"
mode: study
instrument: bass_4_eadg
time: 4/4
tempo: { default: ${bpm}, min: 40, max: 240 }
measures:
${notes.map((measure) => `  - { notes: "${measure}" }\n`).join('')}`;
}

/** Where the music is: "2 / 4", "2 / 4 · volta 3" or, before it begins, "Contagem 1". */
export const position = (page: Page): Locator => page.locator('.transport-position');
export const bpm = (page: Page): Locator => page.locator('#transport-bpm');
/** Only there while the music plays; otherwise the button is "Tocar". */
export const pauseButton = (page: Page): Locator =>
  page.getByRole('button', { name: 'Pausar', exact: true });
export const playButton = (page: Page): Locator =>
  page.getByRole('button', { name: 'Tocar', exact: true });
/** Off when the music is stopped, and on when it is only paused. */
export const stopButton = (page: Page): Locator =>
  page.getByRole('button', { name: /^Parar e voltar ao início/ });

/** Picks something from the "⋯" of the open study. */
export async function chooseAction(page: Page, name: string): Promise<void> {
  await page.getByRole('button', { name: 'Mais ações', exact: true }).click();
  await page
    .getByRole('dialog', { name: 'Mais ações' })
    .getByRole('button', { name, exact: true })
    .click();
}

/** The switches of the "Exibir" menu, which has to be open. */
export const displaySwitch = (page: Page, name: string): Locator =>
  page.getByRole('dialog', { name: 'Exibir' }).getByRole('switch', { name, exact: true });

/** Turns something on or off in the "Exibir" menu, and closes it. */
export async function toggleDisplay(page: Page, name: string): Promise<void> {
  await page.getByRole('button', { name: 'Exibir', exact: true }).click();
  await displaySwitch(page, name).click();
  await page.keyboard.press('Escape');
}

export const expectPosition = (page: Page, text: string | RegExp) => {
  const shown = expect.poll(() => position(page).textContent(), { timeout: 10_000 });
  return typeof text === 'string' ? shown.toBe(text) : shown.toMatch(text);
};

/** Every position shown until the wanted one, which is the last. */
export async function positionsUntil(page: Page, wanted: RegExp): Promise<string[]> {
  const seen: string[] = [];
  await expect
    .poll(
      async () => {
        const text = (await position(page).textContent()) ?? '';
        if (text !== seen.at(-1)) seen.push(text);
        return text;
      },
      { timeout: 20_000 },
    )
    .toMatch(wanted);
  return seen;
}

export async function expectStopped(page: Page): Promise<void> {
  await playButton(page).waitFor();
  await expect.poll(() => stopButton(page).isDisabled(), { timeout: 8000 }).toBe(true);
}
