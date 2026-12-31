import type { Page } from 'playwright-core';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { openPage, startApp, type TestApp } from './app';
import { bassStudy } from './player';

let app: TestApp;
let page: Page;
let crashes: string[];

beforeAll(async () => {
  app = await startApp({
    a: bassStudy('Primeiro', 100, ['E1/1@E0']),
    b: bassStudy('Segundo', 100, ['A1/1@E5']),
  });
});

afterAll(() => app?.stop());

const heading = (name: string) => page.getByRole('heading', { name, exact: true, level: 1 });
const chat = () => page.getByRole('complementary', { name: 'Editar com IA' });
const message = () => chat().getByRole('textbox');

beforeEach(async () => {
  crashes = [];
  page = await openPage(app, crashes);
  page.setDefaultTimeout(8000);
  await page.goto(`${app.url}#/praticar/a`);
  await heading('Primeiro').waitFor();
  await page.getByRole('button', { name: 'Editar com IA', exact: true }).click();
});

afterEach(async () => {
  await page.context().close();
  expect(crashes).toEqual([]);
});

describe('the chat about a study', () => {
  it('keeps to it what is being written and what went wrong', async () => {
    let answer = () => {};
    const answered = new Promise<void>((resolve) => (answer = resolve));
    await page.route('**/api/edit', async (route) => {
      await answered;
      await route.fulfill({ status: 502, json: { ok: false, error: 'Limite de uso da IA atingido.' } });
    });
    await message().fill('pedido do primeiro');
    await message().press('Enter');
    await chat().getByText('Pensando…').waitFor();

    await page.getByTitle('Próximo estudo: Segundo').click();
    await heading('Segundo').waitFor();
    answer();
    // The answer is in when another message can be sent
    await chat().getByRole('button', { name: 'Enviar' }).waitFor();
    expect(await message().inputValue()).toBe('');
    expect(await chat().getByRole('alert').count()).toBe(0);
    await message().fill('pedido do segundo');

    await page.getByTitle('Estudo anterior: Primeiro').click();
    await heading('Primeiro').waitFor();
    await chat().getByRole('alert').getByText('Limite de uso da IA atingido.').waitFor();
    expect(await message().inputValue()).toBe('pedido do primeiro');
  });
});
