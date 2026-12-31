import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { createServer, type ViteDevServer } from 'vite';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { studiesPlugin } from '../vite-plugin-studies';
import { sendLikeBrowser } from './send-like-browser.fixture';
import type { StudiesPayload } from './types/studies';

const YAML = 'title: A # fica\r\nmode: backing\r\nmeasures:\r\n  - chord: Dm7\r\n';

let dir: string;
let server: ViteDevServer;
let listener: http.Server;
let api: string;
/** What the page is told about the files, such as `change a.epart.yaml`. */
let told: string[];

const fileOf = (id: string) => path.join(dir, 'studies', `${id}.epart.yaml`);
const files = () => fs.readdirSync(path.join(dir, 'studies')).sort();
const send = (method: string, body: unknown, headers: Record<string, string> = {}) =>
  fetch(api, {
    method,
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(body),
  });

beforeEach(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'epart-server-'));
  fs.mkdirSync(path.join(dir, 'studies'));
  fs.writeFileSync(fileOf('a'), YAML);
  server = await createServer({
    root: dir,
    configFile: false,
    cacheDir: path.join(dir, '.vite'),
    optimizeDeps: { noDiscovery: true },
    // In a port of its own, whatever is free: Vite would insist on the one of `npm run dev`
    server: { middlewareMode: true, ws: false },
    logLevel: 'error',
    plugins: [studiesPlugin({ studiesDir: path.join(dir, 'studies') })],
  });
  told = [];
  vi.spyOn(server.ws, 'send').mockImplementation((message: unknown) => {
    const { data } = message as { data: { event: string; file: string } };
    told.push(`${data.event} ${data.file}`);
  });
  listener = http.createServer(server.middlewares);
  await new Promise<void>((resolve) => listener.listen(0, '127.0.0.1', resolve));
  api = `http://127.0.0.1:${(listener.address() as AddressInfo).port}/api/studies`;
});

afterEach(async () => {
  listener.closeAllConnections();
  await new Promise((resolve) => listener.close(resolve));
  await server.close();
  vi.restoreAllMocks();
  fs.rmSync(dir, { recursive: true, force: true });
});

describe('saving a study', () => {
  it('replaces the file and tells the page, which never sees the temporary one', async () => {
    const watched = () => server.watcher.getWatched()[path.join(dir, 'studies')];
    await vi.waitFor(() => expect(watched()).toContain('a.epart.yaml'), { timeout: 4000 });
    const events: string[] = [];
    server.watcher.on('all', (event, file) => events.push(`${event} ${path.basename(file)}`));
    const rename = vi.spyOn(fs, 'renameSync');

    const yaml = YAML.replace('Dm7', 'G7');
    const response = await send('PUT', { relativePath: 'a.epart.yaml', yaml, expectedYaml: YAML });
    expect([response.status, await response.json()]).toEqual([200, { ok: true }]);
    expect(fs.readFileSync(fileOf('a'), 'utf-8')).toBe(yaml);
    expect(files()).toEqual(['a.epart.yaml']);
    // The watcher notices it by itself too
    await vi.waitFor(() => expect(events).toContain('change a.epart.yaml'), { timeout: 4000 });

    // As a crash would leave it
    const temporary = String(rename.mock.calls[0][0]);
    expect(path.dirname(temporary)).toBe(path.join(dir, 'studies'));
    fs.writeFileSync(temporary, YAML);
    const added = `add ${path.basename(temporary)}`;
    await vi.waitFor(() => expect(events).toContain(added), { timeout: 4000 });
    const { studies } = (await (await fetch(api)).json()) as StudiesPayload;
    expect(studies.map(({ id }) => id)).toEqual(['a']);
    expect(new Set(told)).toEqual(new Set(['change a.epart.yaml']));
  }, 15_000);
});

describe('a request that is too big', () => {
  it('is taken in to the end, so the browser gets to read why it was refused', async () => {
    const body = Buffer.from(JSON.stringify({ yaml: 'x'.repeat(20_000_000) }));
    expect(await sendLikeBrowser(api, 'application/json', body)).toEqual({
      status: 413,
      body: { error: 'O pedido é grande demais.' },
    });
    expect(files()).toEqual(['a.epart.yaml']);
  });
});

describe('listing the studies', () => {
  it('shows the others when one has text that YAML reads as an alias', async () => {
    fs.writeFileSync(fileOf('b'), YAML.replace('Dm7', 'Dm7\r\n    tip: *Importante*'));
    const response = await fetch(api);
    expect(response.status).toBe(200);
    const { studies } = (await response.json()) as StudiesPayload;
    expect(studies.map(({ id, validation }) => [id, validation.valid])).toEqual([
      ['a', true],
      ['b', false],
    ]);
  });
});

describe('requests from another site', () => {
  /** What a page can send anywhere without asking the browser for permission. */
  const SIMPLE_TYPES = ['text/plain;charset=UTF-8', 'application/x-www-form-urlencoded', null];
  const origin = 'https://outro.example';

  it('cannot create studies, because that takes JSON', async () => {
    const study = { title: 'Novo', yaml: YAML };
    for (const type of SIMPLE_TYPES) {
      const response = await fetch(api, {
        method: 'POST',
        headers: { Origin: origin, ...(type ? { 'Content-Type': type } : {}) },
        // Bytes, because fetch names the type of a text by itself
        body: new TextEncoder().encode(JSON.stringify(study)),
      });
      expect(response.status).toBe(415);
      expect(await response.json()).toEqual({ ok: false, error: 'Envie o estudo como JSON.' });
    }
    expect(files()).toEqual(['a.epart.yaml']);
    expect(told).toEqual([]);

    const response = await send('POST', study);
    expect(response.status).toBe(201);
    expect(await response.json()).toMatchObject({ ok: true, id: 'novo' });
    expect(files()).toEqual(['a.epart.yaml', 'novo.epart.yaml']);
  });

  it('do not get the permission that the browser asks for', async () => {
    for (const method of ['POST', 'PUT', 'DELETE']) {
      const ask = (from: string) =>
        fetch(api, {
          method: 'OPTIONS',
          headers: {
            Origin: from,
            'Access-Control-Request-Method': method,
            'Access-Control-Request-Headers': 'content-type',
          },
        }).then((response) => response.headers.get('Access-Control-Allow-Origin'));
      expect(await ask(origin)).toBeNull();
      expect(await ask('http://localhost:5173')).toBe('http://localhost:5173');
    }
  });
});
