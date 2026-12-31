import type { IncomingMessage, ServerResponse } from 'node:http';
import { isIP } from 'node:net';
import type { ViteDevServer } from 'vite';

/** A request the player has to fix; the message can be shown as is. */
export class BadRequestError extends Error {
  constructor(
    message: string,
    readonly status = 400,
  ) {
    super(message);
  }
}

/** Status of the answer to a request that ended in this error. */
export const errorStatus = (error: unknown) =>
  error instanceof BadRequestError ? error.status : 500;

export function sendJson(res: ServerResponse, status: number, body: unknown): void {
  if (res.destroyed) return;
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(body));
}

/**
 * Whether the body is said to be JSON. A POST that requires it forces a CORS preflight, so other
 * sites open in the browser cannot send one.
 */
export const isJson = (req: IncomingMessage) =>
  /^application\/json\b/i.test(req.headers['content-type'] ?? '');

type HostSettings = Pick<ViteDevServer['config']['server'], 'host' | 'allowedHosts' | 'https'>;

/** The rule Vite has for its own pages. An address by number is safe: no site can take it over. */
function isAllowedHost(header: string, { host, allowedHosts, https }: HostSettings): boolean {
  if (allowedHosts === true || https) return true;
  const address = /^\[(.+)\](?::\d+)?$/.exec(header)?.[1];
  if (address) return isIP(address) === 6;
  const name = header.replace(/:\d*$/, '');
  return (
    isIP(name) === 4 ||
    name === 'localhost' ||
    name.endsWith('.localhost') ||
    name === host ||
    (allowedHosts ?? []).some(
      (allowed) =>
        name === allowed ||
        (allowed.startsWith('.') && (name === allowed.slice(1) || name.endsWith(allowed))),
    )
  );
}

/**
 * Refuses requests that come by an unknown name. Another site can make its own name lead to this
 * computer, and the browser then takes it for the owner of the API. Vite only checks what its
 * plugins did not answer, so each of them must call this before adding its routes.
 */
export function guardApi(server: ViteDevServer): void {
  server.middlewares.use('/api', (req, res, next) => {
    const host = req.headers.host ?? '';
    if (isAllowedHost(host, server.config.server)) return next();
    sendJson(res, 403, {
      ok: false,
      error: `O endereço ${host} não está em server.allowedHosts, no vite.config.ts.`,
    });
  });
}

/**
 * Reads the whole body, even one that is too big, only without keeping it: the browser does not
 * look at the answer before sending everything.
 */
export function readJsonBody(req: IncomingMessage, maxBytes = 256 * 1024): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let total = 0;
    req.on('data', (chunk: Buffer) => {
      total += chunk.length;
      if (total <= maxBytes) chunks.push(chunk);
      else chunks.length = 0;
    });
    req.on('end', () => {
      if (total > maxBytes) return reject(new BadRequestError('O pedido é grande demais.', 413));
      try {
        const raw = Buffer.concat(chunks).toString('utf-8');
        const parsed = JSON.parse(raw || '{}');
        if (typeof parsed !== 'object' || parsed === null) {
          reject(new Error('JSON body must be an object'));
          return;
        }
        resolve(parsed as Record<string, unknown>);
      } catch (err) {
        reject(err);
      }
    });
    req.on('error', reject);
  });
}
