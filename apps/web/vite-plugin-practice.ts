import fs from 'node:fs';
import path from 'node:path';
import type { ServerResponse } from 'node:http';
import type { Plugin } from 'vite';
import {
  EMPTY_PRACTICE,
  mergePractice,
  parsePractice,
  type PracticeData,
} from './src/practice-data';
import { readJsonBody } from './vite-plugin-studies';

/** The first sync of a browser sends its whole history. */
const MAX_BODY_BYTES = 16 * 1024 * 1024;

/**
 * Reads the practice file. One that cannot be understood is set aside under another name, never
 * overwritten, while one that cannot be read right now throws.
 */
export function readPracticeFile(file: string, warn: (message: string) => void): PracticeData {
  let text: string;
  try {
    text = fs.readFileSync(file, 'utf-8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return EMPTY_PRACTICE;
    throw error;
  }
  let data: PracticeData | null = null;
  try {
    data = parsePractice(JSON.parse(text));
  } catch {
    // Not JSON: handled below
  }
  if (data) return data;
  const aside = file.replace(/\.json$/, `.invalid-${Date.now()}.json`);
  fs.renameSync(file, aside);
  warn(`${path.basename(file)} não pôde ser lido e foi guardado como ${path.basename(aside)}.`);
  return EMPTY_PRACTICE;
}

/** Adds the news to the file, replacing it in one step so a crash cannot leave half of it. */
export function savePractice(file: string, news: PracticeData, warn: (message: string) => void): void {
  const current = readPracticeFile(file, warn);
  const next = mergePractice(current, news);
  if (next === current) return;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const temporary = `${file}.tmp`;
  fs.writeFileSync(temporary, `${JSON.stringify(next, null, 2)}\n`, 'utf-8');
  fs.renameSync(temporary, file);
}

/** Dev-only route that keeps the player's practice in a file, whatever browser they use. */
export function practicePlugin(options: { file: string }): Plugin {
  const send = (res: ServerResponse, status: number, body: unknown) => {
    res.statusCode = status;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
    res.end(JSON.stringify(body));
  };

  return {
    name: 'epart-practice',
    apply: 'serve',
    configureServer(server) {
      const warn = (message: string) => server.config.logger.warn(message);
      const fail = (res: ServerResponse, error: unknown) => {
        warn(`Progresso não salvo em arquivo: ${String(error)}`);
        send(res, 500, { ok: false, error: 'Não foi possível acessar o arquivo de progresso.' });
      };

      server.middlewares.use('/api/progress', (req, res, next) => {
        if (req.method === 'GET') {
          try {
            send(res, 200, readPracticeFile(options.file, warn));
          } catch (error) {
            fail(res, error);
          }
          return;
        }
        if (req.method !== 'POST') return next();
        // Requiring JSON forces a CORS preflight, so other sites cannot write to the file
        if (!/^application\/json\b/i.test(req.headers['content-type'] ?? '')) {
          return send(res, 415, { ok: false, error: 'Envie o progresso como JSON.' });
        }
        readJsonBody(req, MAX_BODY_BYTES)
          .then((body) => {
            const news = parsePractice(body);
            if (!news) return send(res, 400, { ok: false, error: 'Progresso inválido.' });
            savePractice(options.file, news, warn);
            send(res, 200, { ok: true });
          })
          .catch((error: unknown) => fail(res, error));
      });
    },
  };
}
