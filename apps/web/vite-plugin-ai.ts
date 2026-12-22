import fs from 'node:fs';
import path from 'node:path';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Plugin } from 'vite';
import { validateEpartYaml, type InstrumentId } from '@epart/core';
import {
  buildSystemPrompt,
  generateStudy,
  MAX_REQUEST_CHARS,
  StudyGenerationError,
} from './ai/study-generator';
import {
  buildEditSystemPrompt,
  editStudy,
  sanitizeHistory,
  type MeasureRange,
} from './ai/study-editor';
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

/** A request the player has to fix; the message can be shown as is. */
class BadRequestError extends Error {}

type ClaudeModule = typeof import('./ai/claude');
type JsonHandler = (
  body: Record<string, unknown>,
  claude: ClaudeModule,
  signal: AbortSignal,
) => Promise<object>;

/** Wraps a handler with what every AI route needs: JSON only, cancellation and readable errors. */
function aiRoute(handler: JsonHandler, logError: (message: string) => void) {
  return (req: IncomingMessage, res: ServerResponse, next: () => void) => {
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
        const claude = await import('./ai/claude');
        describeError = claude.describeClaudeError;
        sendJson(res, 200, { ok: true, ...(await handler(body, claude, abort.signal)) });
      } catch (error) {
        if (abort.signal.aborted) return;
        if (error instanceof BadRequestError) {
          return sendJson(res, 400, { ok: false, error: error.message });
        }
        const known = error instanceof StudyGenerationError ? error.message : describeError(error);
        if (!known) logError(String(error));
        sendJson(res, 502, { ok: false, error: known ?? 'Não foi possível falar com a IA.' });
      }
    })();
  };
}

function readRequestText(value: unknown): string {
  const text = typeof value === 'string' ? value.trim() : '';
  if (!text || text.length > MAX_REQUEST_CHARS) {
    throw new BadRequestError(`Escreva o pedido em até ${MAX_REQUEST_CHARS} caracteres.`);
  }
  return text;
}

function readRange(value: unknown): MeasureRange | undefined {
  if (value === undefined || value === null) return undefined;
  const { start, end } = value as Partial<MeasureRange>;
  if (!Number.isInteger(start) || !Number.isInteger(end) || start! < 0 || end! < start!) {
    throw new BadRequestError('Trecho de compassos inválido.');
  }
  return { start: start!, end: end! };
}

/** Dev-only routes that write and edit studies with Claude; the credential never reaches the browser. */
export function aiPlugin(options: { knowledgeDir: string }): Plugin {
  const generate: JsonHandler = async (body, claude, signal) => {
    const request = readRequestText(body.request);
    const instrument = INSTRUMENTS.find((id) => id === body.instrument);
    if (!instrument) throw new BadRequestError('Escolha um instrumento.');
    const system = buildSystemPrompt(loadGuides(options.knowledgeDir));
    const { yaml, title, attempts } = await generateStudy(
      request,
      instrument,
      claude.openClaudeConversation(system, signal),
    );
    return { yaml, title, attempts };
  };

  const edit: JsonHandler = async (body, claude, signal) => {
    const request = readRequestText(body.request);
    const range = readRange(body.range);
    const yaml = typeof body.yaml === 'string' ? body.yaml : '';
    const measures = validateEpartYaml(yaml).document?.measures.length ?? 0;
    if (!yaml.trim() || (range && range.end >= measures)) {
      throw new BadRequestError('O trecho escolhido não existe neste estudo.');
    }
    const system = buildEditSystemPrompt(loadGuides(options.knowledgeDir));
    return editStudy(
      yaml,
      request,
      range,
      claude.openClaudeConversation(system, signal, sanitizeHistory(body.history)),
    );
  };

  return {
    name: 'epart-ai',
    apply: 'serve',
    configureServer(server) {
      const logError = (message: string) => server.config.logger.error(message);
      server.middlewares.use('/api/generate', aiRoute(generate, logError));
      server.middlewares.use('/api/edit', aiRoute(edit, logError));
    },
  };
}
