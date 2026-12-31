import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { isTranscriberReady } from '../vite-plugin-recordings';

type Run = (command: string, args: string[]) => void;

const SETUP = path.resolve(__dirname, '../../../tools/transcribe/setup.mjs');
const isWindows = process.platform === 'win32';

let dir: string;

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'epart-recordings-'));
});

afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true });
});

function write(...parts: string[]) {
  const file = path.join(dir, '.venv', ...parts);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, '');
}
const makePython = () => (isWindows ? write('Scripts', 'python.exe') : write('bin', 'python'));
const makePackage = () =>
  write(
    ...(isWindows ? ['Lib'] : ['lib', 'python3.11']),
    ...['site-packages', 'basic_pitch', 'saved_models', 'icassp_2022', 'nmp.onnx'],
  );

describe('the transcriber', () => {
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
