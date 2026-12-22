import fs from 'node:fs';
import path from 'node:path';
import type { ServerResponse } from 'node:http';
import type { Plugin } from 'vite';
import type { InstrumentId } from '@epart/core';
import {
  buildSystemPrompt,
  generateStudy,
  MAX_REQUEST_CHARS,
  StudyGenerationError,
} from './ai/study-generator';
import { readJsonBody } from './vite-plugin-studies';

const INSTRUMENTS: readonly InstrumentId[] = ['bass_5_beadg', 'bass_4_eadg'];

export function loadGuides(knowledgeDir: string): string[] {
  return fs
    .readdirSync(knowledgeDir)
    .filter((name) => name.endsWith('.md'))
    .sort()
    .map((name) => fs.readFileSync(path.join(knowledgeDir, name), 'utf-8'));
}

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  if (res.destroyed) return;
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.end(JSON.stringify(body));
}

/** Dev-only route that writes studies with Claude; the credential never reaches the browser. */
export function aiPlugin(options: { knowledgeDir: string }): Plugin {
  return {
    name: 'epart-ai',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use('/api/generate', (req, res, next) => {
        if (req.method !== 'POST') return next();
        // Requiring JSON forces a CORS preflight, so other sites cannot spend the user's credits
        if (!/^application\/json\b/i.test(req.headers['content-type'] ?? '')) {
          return sendJson(res, 415, { ok: false, error: 'Envie o pedido como JSON.' });
        }

        void (async () => {
          const abort = new AbortController();
          res.on('close', () => abort.abort());
          let describeError: (error: unknown) => string | undefined = () => undefined;
          try {
            const body = await readJsonBody(req);
            const request = typeof body.request === 'string' ? body.request.trim() : '';
            const instrument = INSTRUMENTS.find((id) => id === body.instrument);
            if (!request || request.length > MAX_REQUEST_CHARS || !instrument) {
              return sendJson(res, 400, {
                ok: false,
                error: `Descreva o estudo em até ${MAX_REQUEST_CHARS} caracteres.`,
              });
            }

            const claude = await import('./ai/claude');
            describeError = claude.describeClaudeError;
            const system = buildSystemPrompt(loadGuides(options.knowledgeDir));
            const { yaml, title, attempts } = await generateStudy(
              request,
              instrument,
              claude.openClaudeConversation(system, abort.signal),
            );
            sendJson(res, 200, { ok: true, yaml, title, attempts });
          } catch (error) {
            if (abort.signal.aborted) return;
            const known =
              error instanceof StudyGenerationError ? error.message : describeError(error);
            if (!known) server.config.logger.error(String(error));
            sendJson(res, 502, { ok: false, error: known ?? 'Não foi possível gerar o estudo.' });
          }
        })();
      });
    },
  };
}
