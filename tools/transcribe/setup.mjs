// Prepares the Python environment of the transcriber, inside this folder.
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const isWindows = process.platform === 'win32';
const env = path.join(here, '.venv');
const python = path.join(env, ...(isWindows ? ['Scripts', 'python.exe'] : ['bin', 'python']));

function run(command, args) {
  const { status, error } = spawnSync(command, args, { stdio: 'inherit' });
  if (error?.code === 'ENOENT') {
    console.error('Python não encontrado. Instale o Python 3.11 e tente de novo.');
    process.exit(1);
  }
  if (status !== 0) process.exit(status ?? 1);
}

run(isWindows ? 'python' : 'python3', ['-m', 'venv', env]);
const install = ['-m', 'pip', 'install', '--disable-pip-version-check'];
run(python, [...install, '-r', path.join(here, 'requirements.txt')]);
run(python, [...install, '--no-deps', 'basic-pitch==0.4.0']);
console.log('Preparando para o primeiro uso…');
run(python, [path.join(here, 'transcribe.py'), '--prepare']);
console.log('Pronto: abra o Repertório e escolha "Transcrever gravação".');
