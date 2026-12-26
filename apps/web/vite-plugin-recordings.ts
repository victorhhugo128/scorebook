import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Logger, Plugin } from 'vite';
import {
  getInstrument,
  INSTRUMENT_LIST,
  songFromRecording,
  type FretRange,
  type HeardNote,
} from '@epart/core';
import { REPERTOIRE_PREFIX } from './src/repertoire';
import { sanitizeStudyFilename } from './vite-plugin-studies';

/** Half an hour of stereo audio at 48 kHz and 24 bits. */
const MAX_AUDIO_BYTES = 512 * 1024 * 1024;
const AUDIO_NAME = /^[\w-]+\.wav$/i;

/** A request the player has to fix; the message can be shown as is. */
class BadRequestError extends Error {}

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

/** Stops the listener together with the processes it started. */
function killTree(child: ChildProcess): void {
  if (process.platform === 'win32' && child.pid) {
    spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F']);
  } else {
    child.kill();
  }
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

/** Saves the body of the request, giving up when it is not a WAV or is too big. */
async function receiveAudio(req: IncomingMessage, file: string): Promise<void> {
  let size = 0;
  let head = Buffer.alloc(0);
  const check = new Transform({
    transform(chunk: Buffer, _encoding, done) {
      size += chunk.length;
      if (size > MAX_AUDIO_BYTES) return done(new BadRequestError('A gravação é grande demais.'));
      if (head.length < 12) {
        head = Buffer.concat([head, chunk.subarray(0, 12 - head.length)]);
        if (head.length === 12 && head.toString('latin1', 8) !== 'WAVE') {
          return done(new BadRequestError('Envie a gravação em WAV.'));
        }
      }
      done(null, chunk);
    },
  });
  await pipeline(req, check, fs.createWriteStream(file));
  if (head.length < 12) throw new BadRequestError('Envie a gravação em WAV.');
}

/** Dev-only routes that turn a recording into a song, on this computer, and play it back. */
export function recordingsPlugin(options: { repertoireDir: string; toolDir: string }): Plugin {
  const { repertoireDir, toolDir } = options;
  const isReady = () => fs.existsSync(pythonOf(toolDir));
  let busy = false;

  const send = (res: ServerResponse, status: number, body: unknown) => {
    if (res.destroyed) return;
    res.statusCode = status;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
    res.end(JSON.stringify(body));
  };

  const transcribe = async (req: IncomingMessage, signal: AbortSignal, logger: Logger) => {
    const request = readTranscribeRequest(new URL(req.url ?? '/', 'http://localhost').searchParams);
    const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'epart-'));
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
      return { id: REPERTOIRE_PREFIX + name, notes: written.notes, review: written.review };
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
      server.middlewares.use('/api/recordings', (req, res, next) => {
        if (req.method !== 'GET') return next();
        const name = (req.url ?? '').replace(/^\//, '').replace(/\?.*$/, '');
        const file = path.join(repertoireDir, name);
        if (!AUDIO_NAME.test(name) || !fs.existsSync(file)) {
          return send(res, 404, { ok: false, error: 'Gravação não encontrada.' });
        }
        res.setHeader('Content-Type', 'audio/wav');
        res.setHeader('Content-Length', fs.statSync(file).size);
        fs.createReadStream(file)
          .on('error', () => res.destroy())
          .pipe(res);
      });

      server.middlewares.use('/api/transcribe', (req, res, next) => {
        if (req.method === 'GET') return send(res, 200, { ready: isReady() });
        if (req.method !== 'POST') return next();
        // This type forces a CORS preflight, so other sites cannot start a transcription
        if (req.headers['content-type'] !== 'audio/wav') {
          return send(res, 415, { ok: false, error: 'Envie a gravação em WAV.' });
        }
        if (!isReady()) {
          return send(res, 503, {
            ok: false,
            error: 'Falta instalar o transcritor: rode npm run transcribe:setup.',
          });
        }
        if (busy) return send(res, 409, { ok: false, error: 'Já há uma transcrição em andamento.' });

        busy = true;
        const abort = new AbortController();
        res.on('close', () => abort.abort());
        transcribe(req, abort.signal, server.config.logger)
          .then((song) => song && send(res, 200, { ok: true, ...song }))
          .catch((error: unknown) => {
            if (abort.signal.aborted) return;
            const known = error instanceof BadRequestError;
            if (!known) server.config.logger.error(String(error));
            send(res, known ? 400 : 500, {
              ok: false,
              error: known ? error.message : 'A transcrição falhou. O motivo está no terminal.',
            });
          })
          .finally(() => {
            busy = false;
          });
      });
    },
  };
}
