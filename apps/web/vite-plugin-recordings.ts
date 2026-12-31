import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { IncomingMessage } from 'node:http';
import type { Logger, Plugin } from 'vite';
import {
  EmptySongError,
  getInstrument,
  INSTRUMENT_LIST,
  songFromRecording,
  type FretRange,
  type HeardNote,
} from '@epart/core';
import { BadRequestError, errorStatus, guardApi, sendJson } from './server/http';
import { sanitizeStudyFilename } from './server/study-files';
import { REPERTOIRE_PREFIX } from './src/repertoire';

/** Half an hour of stereo audio at 48 kHz and 24 bits. */
const MAX_AUDIO_BYTES = 512 * 1024 * 1024;
const AUDIO_NAME = /^[\w-]+\.wav$/i;
/** The model that tools/transcribe/transcribe.py loads, inside the packages of Python. */
const MODEL = 'basic_pitch/saved_models/icassp_2022/nmp.onnx';

export interface TranscribeRequest {
  title: string;
  artist?: string;
  instrument: (typeof INSTRUMENT_LIST)[number]['id'];
  time: string;
  bpm: number;
  offset: number;
  /** Where on the neck the song is played; anywhere when it was not said. */
  frets?: FretRange;
}

export function readTranscribeRequest(params: URLSearchParams): TranscribeRequest {
  const text = (name: string) => (params.get(name) ?? '').trim().slice(0, 200);
  const title = text('title');
  if (!title) throw new BadRequestError('Escreva o nome da música.');
  const instrument = INSTRUMENT_LIST.find(({ id }) => id === params.get('instrument'))?.id;
  if (!instrument || getInstrument(instrument).family !== 'bass') {
    throw new BadRequestError('Só gravações de baixo podem ser transcritas.');
  }
  const time = text('time');
  if (!/^(?:[2-7]\/4|(?:3|6|9|12)\/8)$/.test(time)) {
    throw new BadRequestError('Fórmula de compasso inválida.');
  }
  const bpm = Number(params.get('bpm'));
  if (!(bpm >= 30 && bpm <= 280)) throw new BadRequestError('Informe o BPM, de 30 a 280.');
  const offset = Number(params.get('offset') || Number.NaN);
  if (!(offset >= 0 && offset < 3600)) throw new BadRequestError('Informe onde começa o tempo 1.');
  const range = text('frets');
  const [lowest, highest] = range.split('-').map(Number);
  if (range && !(/^\d{1,2}-\d{1,2}$/.test(range) && lowest < highest)) {
    throw new BadRequestError('Região do braço inválida.');
  }
  return {
    title,
    artist: text('artist') || undefined,
    instrument,
    time,
    bpm,
    offset,
    ...(range ? { frets: [lowest, highest] as const } : {}),
  };
}

/** Name for the song and its recording that neither of them has taken yet. */
export function uniqueSongName(repertoireDir: string, title: string): string {
  const base = sanitizeStudyFilename(title).replace(/\.epart\.yaml$/, '');
  const taken = (name: string) =>
    ['.epart.yaml', '.wav'].some((ext) => fs.existsSync(path.join(repertoireDir, name + ext)));
  let name = base;
  for (let n = 2; taken(name); n++) name = `${base}-${n}`;
  return name;
}

function pythonOf(toolDir: string): string {
  const parts = process.platform === 'win32' ? ['Scripts', 'python.exe'] : ['bin', 'python'];
  return path.join(toolDir, '.venv', ...parts);
}

/**
 * Whether the setup got to its end. The model is part of the last package it installs, and nothing
 * works without it, so an installation from before there was a mark is known to be whole by it.
 */
export function isTranscriberReady(toolDir: string): boolean {
  const env = path.join(toolDir, '.venv');
  if (!fs.existsSync(pythonOf(toolDir)) || fs.existsSync(path.join(env, '.unfinished'))) return false;
  const lib = path.join(env, process.platform === 'win32' ? 'Lib' : 'lib');
  const folders = process.platform === 'win32' ? [''] : fs.existsSync(lib) ? fs.readdirSync(lib) : [];
  return folders.some((folder) =>
    fs.existsSync(path.join(lib, folder, 'site-packages', MODEL)),
  );
}

/** Folders for the recordings being transcribed; the id of the process that made each one follows. */
const WORK_PREFIX = 'epart-take-';

function isRunning(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM';
  }
}

/** Deletes the recordings left by servers that were closed in the middle of a transcription. */
export function removeLeftovers(): void {
  for (const name of fs.readdirSync(os.tmpdir())) {
    if (!name.startsWith(WORK_PREFIX)) continue;
    const pid = Number.parseInt(name.slice(WORK_PREFIX.length), 10);
    if (!pid || isRunning(pid)) continue;
    try {
      fs.rmSync(path.join(os.tmpdir(), name), { recursive: true, force: true });
    } catch {
      // Still held by another program: the next server tries again
    }
  }
}

/** Stops the listener together with the processes it started. */
function killTree(child: ChildProcess): void {
  if (process.platform === 'win32' && child.pid) {
    spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F']);
    return;
  }
  // The signal reaches only one process, and the others would go on by themselves
  if (child.pid) spawnSync('pkill', ['-P', String(child.pid)]);
  child.kill();
  // Without `pkill`, one that is left must not keep this transcription open with its output
  child.stdout?.destroy();
  child.stderr?.destroy();
}

function listen(toolDir: string, audio: string, signal: AbortSignal): Promise<HeardNote[]> {
  return new Promise((resolve, reject) => {
    const child = spawn(pythonOf(toolDir), [path.join(toolDir, 'transcribe.py'), audio], {
      windowsHide: true,
    });
    const stop = () => killTree(child);
    signal.addEventListener('abort', stop, { once: true });
    if (signal.aborted) stop();
    let out = '';
    let log = '';
    child.stdout.on('data', (chunk) => (out += chunk));
    child.stderr.on('data', (chunk) => (log = (log + chunk).slice(-4000)));
    child.on('error', reject);
    child.on('close', (code) => {
      signal.removeEventListener('abort', stop);
      if (code !== 0) return reject(new Error(`transcribe.py: ${log.trim() || `saiu com ${code}`}`));
      try {
        resolve((JSON.parse(out) as { notes: HeardNote[] }).notes);
      } catch (error) {
        reject(error);
      }
    });
  });
}

/**
 * Saves the body of the request, unless it is not a WAV or is too big. Even then all of it is
 * read, because the browser does not look at the answer before sending everything.
 */
async function receiveAudio(req: IncomingMessage, file: string): Promise<void> {
  let size = 0;
  let head = Buffer.alloc(0);
  let refusal: BadRequestError | undefined;
  const check = new Transform({
    transform(chunk: Buffer, _encoding, done) {
      size += chunk.length;
      if (size > MAX_AUDIO_BYTES) {
        refusal ??= new BadRequestError('A gravação é grande demais.', 413);
      }
      if (head.length < 12) {
        head = Buffer.concat([head, chunk.subarray(0, 12 - head.length)]);
        if (head.length === 12 && head.toString('latin1', 8) !== 'WAVE') {
          refusal ??= new BadRequestError('Envie a gravação em WAV.');
        }
      }
      if (refusal) done();
      else done(null, chunk);
    },
  });
  await pipeline(req, check, fs.createWriteStream(file));
  if (refusal) throw refusal;
  if (head.length < 12) throw new BadRequestError('Envie a gravação em WAV.');
}

/** Dev-only routes that turn a recording into a song, on this computer, and play it back. */
export function recordingsPlugin(options: { repertoireDir: string; toolDir: string }): Plugin {
  const { repertoireDir, toolDir } = options;
  const isReady = () => isTranscriberReady(toolDir);
  let busy = false;

  const transcribe = async (req: IncomingMessage, signal: AbortSignal, logger: Logger) => {
    const request = readTranscribeRequest(new URL(req.url ?? '/', 'http://localhost').searchParams);
    const workDir = fs.mkdtempSync(path.join(os.tmpdir(), `${WORK_PREFIX}${process.pid}-`));
    try {
      const audio = path.join(workDir, 'take.wav');
      await receiveAudio(req, audio);
      const heard = await listen(toolDir, audio, signal);
      if (signal.aborted) return null;
      if (heard.length === 0) {
        throw new BadRequestError('Não ouvi nenhuma nota. Confira se a gravação tem só o baixo.');
      }
      const name = uniqueSongName(repertoireDir, request.title);
      const { bpm, offset, ...song } = request;
      const written = songFromRecording(heard, {
        ...song,
        recording: { file: `${name}.wav`, bpm, offset },
      });
      fs.mkdirSync(repertoireDir, { recursive: true });
      // The audio first: the page opens the song as soon as its file shows up
      fs.copyFileSync(audio, path.join(repertoireDir, `${name}.wav`), fs.constants.COPYFILE_EXCL);
      fs.writeFileSync(path.join(repertoireDir, `${name}.epart.yaml`), written.yaml, {
        encoding: 'utf-8',
        flag: 'wx',
      });
      const { notes, review, tooLow, tooHigh } = written;
      return { id: REPERTOIRE_PREFIX + name, notes, review, tooLow, tooHigh };
    } finally {
      // Windows may take a moment to let go of the file; a leftover must not hide the real error
      await fs.promises
        .rm(workDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
        .catch((error: unknown) => logger.warn(String(error)));
    }
  };

  return {
    name: 'epart-recordings',
    apply: 'serve',
    configureServer(server) {
      removeLeftovers();
      guardApi(server);
      server.middlewares.use('/api/recordings', (req, res, next) => {
        if (req.method !== 'GET') return next();
        const name = (req.url ?? '').replace(/^\//, '').replace(/\?.*$/, '');
        const file = path.join(repertoireDir, name);
        if (!AUDIO_NAME.test(name) || !fs.existsSync(file)) {
          return sendJson(res, 404, { ok: false, error: 'Gravação não encontrada.' });
        }
        res.setHeader('Content-Type', 'audio/wav');
        res.setHeader('Content-Length', fs.statSync(file).size);
        // Closes the file too if the page goes away halfway; there is nobody to tell about it
        pipeline(fs.createReadStream(file), res).catch(() => res.destroy());
      });

      server.middlewares.use('/api/transcribe', (req, res, next) => {
        if (req.method === 'GET') return sendJson(res, 200, { ready: isReady() });
        if (req.method !== 'POST') return next();
        // This type forces a CORS preflight, so other sites cannot start a transcription
        if (req.headers['content-type'] !== 'audio/wav') {
          return sendJson(res, 415, { ok: false, error: 'Envie a gravação em WAV.' });
        }
        if (!isReady()) {
          return sendJson(res, 503, {
            ok: false,
            error: 'Falta terminar de instalar o transcritor: rode npm run transcribe:setup.',
          });
        }
        if (busy) return sendJson(res, 409, { ok: false, error: 'Já há uma transcrição em andamento.' });

        busy = true;
        const abort = new AbortController();
        res.on('close', () => abort.abort());
        transcribe(req, abort.signal, server.config.logger)
          .then((song) => song && sendJson(res, 200, { ok: true, ...song }))
          .catch((cause: unknown) => {
            if (abort.signal.aborted) return;
            const error =
              cause instanceof EmptySongError
                ? new BadRequestError(
                    'Ouvi notas, mas nenhuma serve. Confira o baixo escolhido e onde começa o tempo 1.',
                  )
                : cause;
            const known = error instanceof BadRequestError ? error.message : undefined;
            if (!known) server.config.logger.error(String(error));
            sendJson(res, errorStatus(error), {
              ok: false,
              error: known ?? 'A transcrição falhou. O motivo está no terminal.',
            });
          })
          .finally(() => {
            busy = false;
          });
      });
    },
  };
}
