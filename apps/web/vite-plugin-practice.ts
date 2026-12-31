import fs from 'node:fs';
import path from 'node:path';
import type { ServerResponse } from 'node:http';
import type { Plugin } from 'vite';
import { EMPTY_EAR, mergeEar, parseEar, type EarData } from './src/ear/ear-data';
import {
  EMPTY_PRACTICE,
  mergePractice,
  parsePractice,
  type PracticeData,
} from './src/practice-data';
import { BadRequestError, errorStatus, guardApi, isJson, readJsonBody, sendJson } from './server/http';
import { replaceFile } from './server/replace-file';

/** The first sync of a browser sends its whole history. */
const MAX_BODY_BYTES = 16 * 1024 * 1024;

type Warn = (message: string) => void;

/** Data of the player that is kept in a file of its own. */
interface FileData<T> {
  empty: T;
  parse: (value: unknown) => T | null;
  merge: (current: T, news: T) => T;
}

const PRACTICE: FileData<PracticeData> = {
  empty: EMPTY_PRACTICE,
  parse: parsePractice,
  merge: mergePractice,
};
const EAR: FileData<EarData> = { empty: EMPTY_EAR, parse: parseEar, merge: mergeEar };

/**
 * Reads a file of the player. One that cannot be understood is set aside under another name, never
 * overwritten, while one that cannot be read right now throws.
 */
function readDataFile<T>({ empty, parse }: FileData<T>, file: string, warn: Warn): T {
  let text: string;
  try {
    text = fs.readFileSync(file, 'utf-8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return empty;
    throw error;
  }
  let data: T | null = null;
  try {
    data = parse(JSON.parse(text));
  } catch {
    // Not JSON: handled below
  }
  if (data) return data;
  const aside = file.replace(/\.json$/, `.invalid-${Date.now()}.json`);
  fs.renameSync(file, aside);
  warn(`${path.basename(file)} não pôde ser lido e foi guardado como ${path.basename(aside)}.`);
  return empty;
}

/** Adds the news to the file. */
function saveDataFile<T>(kind: FileData<T>, file: string, news: T, warn: Warn): void {
  const current = readDataFile(kind, file, warn);
  const next = kind.merge(current, news);
  if (next === current) return;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  replaceFile(file, `${JSON.stringify(next, null, 2)}\n`);
}

export const readPracticeFile = (file: string, warn: Warn) => readDataFile(PRACTICE, file, warn);
export const savePractice = (file: string, news: PracticeData, warn: Warn) =>
  saveDataFile(PRACTICE, file, news, warn);
export const readEarFile = (file: string, warn: Warn) => readDataFile(EAR, file, warn);
export const saveEar = (file: string, news: EarData, warn: Warn) =>
  saveDataFile(EAR, file, news, warn);

/** Dev-only routes that keep the player's practice in files, whatever browser they use. */
export function practicePlugin(options: { file: string; earFile: string }): Plugin {
  return {
    name: 'epart-practice',
    apply: 'serve',
    configureServer(server) {
      guardApi(server);
      const warn = (message: string) => server.config.logger.warn(message);
      const fail = (res: ServerResponse, error: unknown) => {
        warn(`Progresso não salvo em arquivo: ${String(error)}`);
        const known = error instanceof BadRequestError ? error.message : undefined;
        sendJson(res, errorStatus(error), {
          ok: false,
          error: known ?? 'Não foi possível acessar o arquivo de progresso.',
        });
      };

      const serveFile = <T>(route: string, kind: FileData<T>, file: string) =>
        server.middlewares.use(route, (req, res, next) => {
          if (req.method === 'GET') {
            try {
              sendJson(res, 200, readDataFile(kind, file, warn));
            } catch (error) {
              fail(res, error);
            }
            return;
          }
          if (req.method !== 'POST') return next();
          // So that other sites cannot write to the file
          if (!isJson(req)) {
            return sendJson(res, 415, { ok: false, error: 'Envie o progresso como JSON.' });
          }
          readJsonBody(req, MAX_BODY_BYTES)
            .then((body) => {
              const news = kind.parse(body);
              if (!news) return sendJson(res, 400, { ok: false, error: 'Progresso inválido.' });
              saveDataFile(kind, file, news, warn);
              sendJson(res, 200, { ok: true });
            })
            .catch((error: unknown) => fail(res, error));
        });

      serveFile('/api/progress', PRACTICE, options.file);
      serveFile('/api/ear', EAR, options.earFile);
    },
  };
}
