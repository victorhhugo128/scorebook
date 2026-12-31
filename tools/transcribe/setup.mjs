// Prepares the Python environment of the transcriber, inside this folder.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const isWindows = process.platform === 'win32';

/** Installs everything in `here`, with `run` for the commands, which must not return if one fails. */
export function install(here, run) {
  const env = path.join(here, '.venv');
  const python = path.join(env, ...(isWindows ? ['Scripts', 'python.exe'] : ['bin', 'python']));

  // Stays there if this stops halfway. The server looks for it (apps/web/vite-plugin-recordings.ts)
  const unfinished = path.join(env, '.unfinished');
  fs.mkdirSync(env, { recursive: true });
  fs.writeFileSync(unfinished, '');

  run(isWindows ? 'python' : 'python3', ['-m', 'venv', env]);
  const pip = ['-m', 'pip', 'install', '--disable-pip-version-check'];
  run(python, [...pip, '-r', path.join(here, 'requirements.txt')]);
  run(python, [...pip, '--no-deps', 'basic-pitch==0.4.0']);
  console.log('Preparando para o primeiro uso…');
  run(python, [path.join(here, 'transcribe.py'), '--prepare']);
  fs.rmSync(unfinished);
}

function runOrExit(command, args) {
  const { status, error } = spawnSync(command, args, { stdio: 'inherit' });
  if (error?.code === 'ENOENT') {
    console.error('Python não encontrado. Instale o Python 3.11 e tente de novo.');
    process.exit(1);
  }
  if (status !== 0) process.exit(status ?? 1);
}

const thisFile = fileURLToPath(import.meta.url);
if (process.argv[1] && fs.realpathSync(process.argv[1]) === fs.realpathSync(thisFile)) {
  install(path.dirname(thisFile), runOrExit);
  console.log('Pronto: abra o Repertório e escolha "Transcrever gravação".');
}
