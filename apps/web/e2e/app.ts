import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, type Browser, type Page } from 'playwright-core';
import { createServer } from 'vite';

export interface TestApp {
  browser: Browser;
  /** Address of the app, ending in a slash. */
  url: string;
  /** Holds copies of the studies given; the player's own data stays out of this. */
  dataDir: string;
  stop: () => Promise<void>;
}

const web = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/** Opens the app in Chrome, with a server and a data folder of its own. */
export async function startApp(studies: Readonly<Record<string, string>>): Promise<TestApp> {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'epart-e2e-'));
  fs.mkdirSync(path.join(dataDir, 'studies'));
  fs.mkdirSync(path.join(dataDir, 'repertoire'));
  for (const [id, yaml] of Object.entries(studies)) {
    fs.writeFileSync(path.join(dataDir, 'studies', `${id}.epart.yaml`), yaml);
  }
  process.env.EPART_DATA_DIR = dataDir;
  const server = await createServer({
    root: web,
    configFile: path.join(web, 'vite.config.ts'),
    // Apart from the one of `npm run dev`, which may be running
    cacheDir: path.join(web, 'node_modules/.vite-e2e'),
    server: { port: 5190, host: '127.0.0.1' },
    logLevel: 'error',
  });
  await server.listen();
  const browser = await chromium.launch({
    channel: 'chrome',
    args: [
      '--autoplay-policy=no-user-gesture-required',
      '--mute-audio',
      ...(process.env.EPART_E2E_ARGS?.split(' ') ?? []),
    ],
  });
  return {
    browser,
    url: server.resolvedUrls!.local[0],
    dataDir,
    stop: async () => {
      await browser.close();
      await server.close();
      fs.rmSync(dataDir, { recursive: true, force: true });
    },
  };
}

/** Opens a new window of the app; what breaks in it is added to `crashes`. */
export async function openPage({ browser }: TestApp, crashes: string[]): Promise<Page> {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await context.newPage();
  // The first one waits for Vite to prepare the whole app, whatever limit the test sets
  page.setDefaultNavigationTimeout(45_000);
  page.on('pageerror', (error) => crashes.push(String(error)));
  // The timbres come from the internet; without them the app uses its own
  await page.route(/^https?:\/\/(?!127\.0\.0\.1)/, (route) => route.abort());
  return page;
}
