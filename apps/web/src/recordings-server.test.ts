import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import type { HeardNote } from '@epart/core';
import { createServer, type ViteDevServer } from 'vite';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { isTranscriberReady, recordingsPlugin, removeLeftovers } from '../vite-plugin-recordings';
import { sendLikeBrowser } from './send-like-browser.fixture';

type Run = (command: string, args: string[]) => void;

const SETUP = path.resolve(__dirname, '../../../tools/transcribe/setup.mjs');
const isWindows = process.platform === 'win32';

let dir: string;

function write(...parts: string[]): string {
  const file = path.join(dir, '.venv', ...parts);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, '');
  return file;
}
const makePython = () => (isWindows ? write('Scripts', 'python.exe') : write('bin', 'python'));
const makePackage = () =>
  write(
    ...(isWindows ? ['Lib'] : ['lib', 'python3.11']),
    ...['site-packages', 'basic_pitch', 'saved_models', 'icassp_2022', 'nmp.onnx'],
  );

describe('the transcriber', () => {
  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'epart-recordings-'));
  });
  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

  it('is ready once everything is installed, also by a setup from before the mark', () => {
    expect(isTranscriberReady(dir)).toBe(false);
    makePython();
    expect(isTranscriberReady(dir)).toBe(false);
    makePackage();
    expect(isTranscriberReady(dir)).toBe(true);
  });

  it('is not ready while the setup runs, nor after one that stopped halfway', async () => {
    const { install } = (await import(pathToFileURL(SETUP).href)) as {
      install: (dir: string, run: Run) => void;
    };
    const steps: string[] = [];
    const run: Run = (_command, args) => {
      steps.push(args.slice(0, 2).join(' '));
      makePython();
      if (args.some((arg) => arg.startsWith('basic-pitch'))) makePackage();
      expect(isTranscriberReady(dir)).toBe(false);
    };
    expect(() =>
      install(dir, (command, args) => {
        run(command, args);
        if (args.includes('--prepare')) throw new Error('Ctrl+C');
      }),
    ).toThrow('Ctrl+C');
    expect(isTranscriberReady(dir)).toBe(false);

    install(dir, run);
    expect(steps).toHaveLength(8);
    expect(isTranscriberReady(dir)).toBe(true);
  });
});

/** A WAV as far as the server looks at it. */
const WAV = Buffer.concat([Buffer.from('RIFF____WAVE'), Buffer.alloc(2000)]);

describe('transcribing', () => {
  let server: ViteDevServer;
  let listener: http.Server;
  let api: string;

  const repertoire = () => path.join(dir, 'repertoire');
  const songs = () => fs.readdirSync(repertoire()).sort();

  beforeAll(async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'epart-recordings-'));
    // Node in place of Python, with a script that tells what it was asked to
    fs.copyFileSync(process.execPath, makePython());
    makePackage();
    server = await createServer({
      root: dir,
      configFile: false,
      cacheDir: path.join(dir, '.vite'),
      optimizeDeps: { noDiscovery: true },
      server: { middlewareMode: true, ws: false },
      logLevel: 'silent',
      plugins: [recordingsPlugin({ repertoireDir: repertoire(), toolDir: dir })],
    });
    listener = http.createServer(server.middlewares);
    await new Promise<void>((resolve) => listener.listen(0, '127.0.0.1', resolve));
    api = `http://127.0.0.1:${(listener.address() as AddressInfo).port}/api`;
  });

  afterAll(async () => {
    listener.closeAllConnections();
    await new Promise((resolve) => listener.close(resolve));
    await server.close();
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
  });

  beforeEach(() => {
    fs.rmSync(repertoire(), { recursive: true, force: true });
    fs.mkdirSync(repertoire());
  });

  const useScript = (script: string) => fs.writeFileSync(path.join(dir, 'transcribe.py'), script);

  /** Makes the transcriber hear these pitches, half a second each. */
  function hear(...pitches: number[]) {
    const notes = pitches.map(
      (midi, i): HeardNote => ({
        start: i / 2,
        end: i / 2 + 0.5,
        midi,
        agreed: true,
        kind: 'attack',
        rise: 8,
        brightness: 8,
      }),
    );
    useScript(`console.log(${JSON.stringify(JSON.stringify({ notes }))})`);
  }

  async function transcribe(
    changes: Record<string, string> = {},
    body: Buffer = WAV,
    signal?: AbortSignal,
  ) {
    const params = new URLSearchParams({
      title: 'Fica',
      instrument: 'bass_4_eadg',
      time: '4/4',
      bpm: '120',
      offset: '0',
      ...changes,
    });
    const response = await fetch(`${api}/transcribe?${params}`, {
      method: 'POST',
      headers: { 'Content-Type': 'audio/wav' },
      body: new Uint8Array(body),
      signal,
    });
    return { status: response.status, body: (await response.json()) as Record<string, unknown> };
  }

  it('saves the song and says how many notes the bass does not have', async () => {
    hear(28, 26, 23, 33);
    const { status, body } = await transcribe();
    expect(status).toBe(200);
    expect(body).toMatchObject({ id: 'repertorio/fica', notes: 2, tooLow: 2, tooHigh: 0 });
    expect(songs()).toEqual(['fica.epart.yaml', 'fica.wav']);
  });

  it('stops with all of its processes when cancelled, and takes the next one', async () => {
    const pidFile = path.join(dir, 'worker.pid');
    // A worker holds the output of the transcriber, as those of Python do
    useScript(`
      const { spawn } = require('node:child_process');
      const wait = ['-e', 'setTimeout(() => {}, 60_000)'];
      const worker = spawn(process.execPath, wait, { stdio: 'inherit' });
      require('node:fs').writeFileSync(${JSON.stringify(pidFile)}, String(worker.pid));
      setTimeout(() => {}, 60_000);
    `);
    const abort = new AbortController();
    const cancelled = transcribe({}, WAV, abort.signal).catch((error: Error) => error.name);
    const worker = await vi.waitFor(
      () => {
        const pid = Number(fs.readFileSync(pidFile, 'utf-8'));
        expect(pid).toBeGreaterThan(0);
        return pid;
      },
      { timeout: 5000 },
    );
    abort.abort();
    expect(await cancelled).toBe('AbortError');

    hear(28);
    await vi.waitFor(async () => expect((await transcribe()).status).toBe(200), {
      timeout: 5000,
      interval: 200,
    });
    await vi.waitFor(() => expect(() => process.kill(worker, 0)).toThrow(), { timeout: 3000 });
  }, 20_000);

  it('works in a folder of its own, and clears those of servers that are gone', async () => {
    const temporary = path.join(dir, 'tmp');
    fs.mkdirSync(temporary);
    for (const name of ['TMPDIR', 'TEMP', 'TMP']) vi.stubEnv(name, temporary);
    try {
      const { pid } = spawnSync(process.execPath, ['--version']);
      const left = path.join(temporary, `epart-take-${pid}-abc123`);
      const inUse = path.join(temporary, `epart-take-${process.pid}-abc123`);
      const other = path.join(temporary, 'epart-test-abc123');
      for (const folder of [left, inUse, other]) {
        fs.mkdirSync(folder);
        fs.writeFileSync(path.join(folder, 'take.wav'), '');
      }
      removeLeftovers();
      const stay = [path.basename(inUse), path.basename(other)].sort();
      expect(fs.readdirSync(temporary).sort()).toEqual(stay);

      useScript('console.log(JSON.stringify({ notes: [] }))');
      const made = vi.spyOn(fs, 'mkdtempSync');
      expect((await transcribe()).status).toBe(400);
      expect(path.basename(String(made.mock.results[0].value))).toMatch(
        new RegExp(`^epart-take-${process.pid}-`),
      );
      expect(fs.readdirSync(temporary).sort()).toEqual(stay);
    } finally {
      vi.unstubAllEnvs();
      vi.restoreAllMocks();
    }
  });

  it('lets go of a recording whose download was interrupted', async () => {
    fs.writeFileSync(path.join(repertoire(), 'longa.wav'), Buffer.alloc(50_000_000));
    const open = vi.spyOn(fs, 'createReadStream');
    const abort = new AbortController();
    const response = await fetch(`${api}/recordings/longa.wav`, { signal: abort.signal });
    expect(response.headers.get('content-length')).toBe('50000000');
    await response.body!.getReader().read();
    abort.abort();
    const stream = open.mock.results[0].value as fs.ReadStream;
    open.mockRestore();
    await vi.waitFor(() => expect(stream.closed).toBe(true), { timeout: 3000 });
  });

  it('takes in all of a file it refuses, so the browser gets to read why', async () => {
    hear(28);
    const params = 'title=Fica&instrument=bass_4_eadg&time=4/4&bpm=120&offset=0';
    const mp3 = Buffer.concat([Buffer.from('ID3 with another name'), Buffer.alloc(20_000_000)]);
    const answer = await sendLikeBrowser(`${api}/transcribe?${params}`, 'audio/wav', mp3);
    expect(answer).toEqual({ status: 400, body: { ok: false, error: 'Envie a gravação em WAV.' } });
    expect(songs()).toEqual([]);
    // And nothing stays in the way of the next one
    expect((await transcribe()).status).toBe(200);
  });

  it('says what to check when none of the notes can be used', async () => {
    hear(23, 24, 26);
    const tooLow = await transcribe();
    hear(33, 35, 36);
    const tooEarly = await transcribe({ offset: '20' });
    for (const { status, body } of [tooLow, tooEarly]) {
      expect(status).toBe(400);
      expect(body.error).toContain('Confira o baixo escolhido e onde começa o tempo 1');
    }
    expect(songs()).toEqual([]);
  });
});
