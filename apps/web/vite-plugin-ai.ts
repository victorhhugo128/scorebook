import fs from 'node:fs';
import path from 'node:path';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Plugin } from 'vite';
import { getInstrument, INSTRUMENT_LIST, validateEpartYaml, type InstrumentId } from '@epart/core';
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
import { isAiEffort, type AiEffort } from './ai/effort';
import type { ProviderEnv } from './ai/provider';
import { readJsonBody } from './vite-plugin-studies';

/** The shared DSL guide followed by the ones written for the instrument's family. */
export function loadGuides(knowledgeDir: string, instrument: InstrumentId): string[] {
  const readGuides = (dir: string) =>
    fs
      .readdirSync(dir)
      .filter((name) => name.endsWith('.md'))
      .sort()
      .map((name) => fs.readFileSync(path.join(dir, name), 'utf-8'));
  return [
    ...readGuides(knowledgeDir),
    ...readGuides(path.join(knowledgeDir, getInstrument(instrument).family)),
  ];
}

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  if (res.destroyed) return;
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.end(JSON.stringify(body));
}

/** A request the player has to fix; the message can be shown as is. */
class BadRequestError extends Error {}

type ProviderModule = typeof import('./ai/provider');
type JsonHandler = (
  body: Record<string, unknown>,
  provider: ProviderModule,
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
        const provider = await import('./ai/provider');
        describeError = provider.describeProviderError;
        sendJson(res, 200, { ok: true, ...(await handler(body, provider, abort.signal)) });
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

function readEffort(value: unknown): AiEffort | undefined {
  if (value === undefined || value === null) return undefined;
  if (!isAiEffort(value)) throw new BadRequestError('Nível de esforço inválido.');
  return value;
}

/** Dev-only routes that write and edit studies with AI; the credential never reaches the browser. */
export function aiPlugin(options: { knowledgeDir: string; env: ProviderEnv }): Plugin {
  const { env } = options;
  const generate: JsonHandler = async (body, provider, signal) => {
    const request = readRequestText(body.request);
    const effort = readEffort(body.effort);
    const instrument = INSTRUMENT_LIST.find(({ id }) => id === body.instrument)?.id;
    if (!instrument) throw new BadRequestError('Escolha um instrumento.');
    const system = buildSystemPrompt(loadGuides(options.knowledgeDir, instrument));
    const { yaml, title, attempts } = await generateStudy(
      request,
      instrument,
      provider.openConversation(system, { env, signal, effort }),
    );
    return { yaml, title, attempts };
  };

  const edit: JsonHandler = async (body, provider, signal) => {
    const request = readRequestText(body.request);
    const range = readRange(body.range);
    const effort = readEffort(body.effort);
    const yaml = typeof body.yaml === 'string' ? body.yaml : '';
    const { document } = validateEpartYaml(yaml);
    const measures = document?.measures.length ?? 0;
    if (!yaml.trim() || (range && range.end >= measures)) {
      throw new BadRequestError('O trecho escolhido não existe neste estudo.');
    }
    // A study too broken to parse still names its instrument, or falls back to the DSL's default
    const named = INSTRUMENT_LIST.find(({ id }) => yaml.includes(id))?.id;
    const system = buildEditSystemPrompt(
      loadGuides(options.knowledgeDir, document?.instrument ?? named ?? 'bass_5_beadg'),
    );
    return editStudy(
      yaml,
      request,
      range,
      provider.openConversation(system, {
        env,
        signal,
        effort,
        history: sanitizeHistory(body.history),
      }),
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
