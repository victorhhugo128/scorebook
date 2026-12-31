import fs from 'node:fs';
import path from 'node:path';
import { setTimeout } from 'node:timers/promises';
import type { IncomingMessage } from 'node:http';
import type { Plugin, ViteDevServer } from 'vite';
import { validateEpartYaml, type ValidationResult } from '@epart/core';
import { REPERTOIRE_PREFIX } from './src/repertoire';

export interface StudyEntry {
  id: string;
  filename: string;
  relativePath: string;
  mtimeMs: number;
  rawYaml: string;
  validation: ValidationResult;
}

export interface StudiesPayload {
  studies: StudyEntry[];
  updatedAt: number;
}

const VIRTUAL_MODULE_ID = 'virtual:epart-studies';
const RESOLVED_VIRTUAL_ID = '\0' + VIRTUAL_MODULE_ID;

/** Appends `-2`, `-3`… when the file already exists, so saving never overwrites a study. */
export function uniqueStudyFilename(studiesDir: string, filename: string): string {
  const base = filename.replace(/\.epart\.yaml$/i, '');
  let candidate = filename;
  for (let n = 2; fs.existsSync(path.join(studiesDir, candidate)); n++) {
    candidate = `${base}-${n}.epart.yaml`;
  }
  return candidate;
}

export function sanitizeStudyFilename(rawName: string): string {
  const withoutExt = rawName.replace(/\.epart\.yaml$/i, '').trim();
  const slug = withoutExt
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 72);
  const safeBase = slug || `backing-${Date.now()}`;
  return `${safeBase}.epart.yaml`;
}

export function resolveStudyFilePath(
  studiesDir: string,
  idOrRelativePath: string,
): string | null {
  const trimmed = idOrRelativePath.trim().replace(/\\/g, '/').replace(/^\/+/, '');
  if (!trimmed || trimmed.includes('\0') || trimmed.includes(':')) {
    return null;
  }

  const segments = trimmed.split('/');
  if (segments.some((seg) => !seg || seg === '.' || seg === '..')) {
    return null;
  }

  const withExt = /\.epart\.yaml$/i.test(trimmed) ? trimmed : `${trimmed}.epart.yaml`;
  const baseDir = path.resolve(studiesDir);
  const targetPath = path.resolve(baseDir, withExt);
  const rel = path.relative(baseDir, targetPath);

  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) {
    return null;
  }
  if (!/\.epart\.yaml$/i.test(targetPath)) {
    return null;
  }
  return targetPath;
}

export type DeleteStudyResult =
  | {
      ok: true;
      id: string;
      filename: string;
      relativePath: string;
      targetPath: string;
      /** What the file had, so the player can change their mind. */
      yaml: string;
    }
  | {
      ok: false;
      status: number;
      error: string;
    };

export function deleteStudyFile(
  studiesDir: string,
  idOrRelativePath: string,
): DeleteStudyResult {
  const targetPath = resolveStudyFilePath(studiesDir, idOrRelativePath);
  if (!targetPath) {
    return {
      ok: false,
      status: 400,
      error: 'Identificador ou caminho de estudo inválido.',
    };
  }

  if (!fs.existsSync(targetPath)) {
    return {
      ok: false,
      status: 404,
      error: 'Estudo não encontrado na pasta data/studies/.',
    };
  }

  const stat = fs.lstatSync(targetPath);
  if (!stat.isFile()) {
    return {
      ok: false,
      status: 400,
      error: 'O caminho informado não é um arquivo regular.',
    };
  }

  const realBaseDir = fs.realpathSync(path.resolve(studiesDir));
  const realTargetPath = fs.realpathSync(targetPath);
  const realRel = path.relative(realBaseDir, realTargetPath);
  if (!realRel || realRel.startsWith('..') || path.isAbsolute(realRel)) {
    return {
      ok: false,
      status: 400,
      error: 'Caminho de estudo fora da pasta data/studies/.',
    };
  }

  const yaml = fs.readFileSync(targetPath, 'utf-8');
  fs.unlinkSync(targetPath);

  const relativePath = path.relative(path.resolve(studiesDir), targetPath).replace(/\\/g, '/');
  const filename = path.basename(targetPath);
  const id = relativePath.replace(/\.epart\.yaml$/i, '');

  return {
    ok: true,
    id,
    filename,
    relativePath,
    targetPath,
    yaml,
  };
}

export type UpdateStudyResult = { ok: true; targetPath: string } | { ok: false; status: number; error: string };

/**
 * Replaces a file in one step, so a crash cannot leave half of it. When it throws, the file is as
 * it was.
 */
function replaceFile(file: string, text: string): void {
  // The name does not end like a study, so neither the list nor the watcher takes it for one
  const temporary = `${file}.tmp`;
  try {
    fs.writeFileSync(temporary, text, { encoding: 'utf-8', flush: true });
    fs.renameSync(temporary, file);
  } catch (error) {
    try {
      fs.rmSync(temporary, { force: true });
    } catch {
      // The next save writes over it
    }
    throw error;
  }
}

/** What Windows answers while another program, such as an antivirus, holds the file. */
const BUSY_CODES = ['EPERM', 'EACCES', 'EBUSY'];
const REPLACE_ATTEMPTS = 5;
const REPLACE_RETRY_MS = 100;

/**
 * Rewrites an existing study, only if the file still holds the text the change was based on,
 * so an edit made meanwhile in another program is never lost.
 */
export async function updateStudyFile(
  studiesDir: string,
  idOrRelativePath: string,
  yaml: string,
  expectedYaml: string,
): Promise<UpdateStudyResult> {
  const targetPath = resolveStudyFilePath(studiesDir, idOrRelativePath);
  if (!targetPath) return { ok: false, status: 400, error: 'Caminho de estudo inválido.' };

  for (let attempt = 1; ; attempt++) {
    try {
      // Compared again each time: whoever held the file may have changed it
      return replaceExpected(targetPath, yaml, expectedYaml);
    } catch (error) {
      if (!BUSY_CODES.includes((error as NodeJS.ErrnoException).code ?? '')) throw error;
      if (attempt === REPLACE_ATTEMPTS) {
        return {
          ok: false,
          status: 423,
          error: 'O arquivo está protegido ou em uso por outro programa. Nada foi salvo; tente de novo.',
        };
      }
    }
    await setTimeout(REPLACE_RETRY_MS);
  }
}

function replaceExpected(targetPath: string, yaml: string, expectedYaml: string): UpdateStudyResult {
  if (!fs.existsSync(targetPath) || !fs.lstatSync(targetPath).isFile()) {
    return { ok: false, status: 404, error: 'Estudo não encontrado na pasta data/studies/.' };
  }

  const current = fs.readFileSync(targetPath, 'utf-8');
  const normalize = (text: string) => text.replace(/\r\n/g, '\n');
  if (normalize(current) !== normalize(expectedYaml)) {
    return {
      ok: false,
      status: 409,
      error: 'O arquivo mudou enquanto isso. Nada foi salvo; tente de novo.',
    };
  }

  const next = normalize(yaml);
  replaceFile(targetPath, current.includes('\r\n') ? next.replace(/\n/g, '\r\n') : next);
  return { ok: true, targetPath };
}

/** Brings a deleted study back exactly as it was, unless another file took its place. */
export function restoreStudyFile(
  studiesDir: string,
  idOrRelativePath: string,
  yaml: string,
): UpdateStudyResult {
  const targetPath = resolveStudyFilePath(studiesDir, idOrRelativePath);
  if (!targetPath) return { ok: false, status: 400, error: 'Caminho de estudo inválido.' };
  if (fs.existsSync(targetPath)) {
    return { ok: false, status: 409, error: 'Já existe outro estudo com esse nome de arquivo.' };
  }
  fs.mkdirSync(path.dirname(targetPath), { recursive: true });
  fs.writeFileSync(targetPath, yaml, { encoding: 'utf-8', flag: 'wx' });
  return { ok: true, targetPath };
}

export function readJsonBody(req: IncomingMessage, maxBytes = 256 * 1024): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let total = 0;
    req.on('data', (chunk: Buffer) => {
      total += chunk.length;
      if (total > maxBytes) {
        reject(new Error('Payload too large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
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

function collectYamlFiles(dir: string, baseDir: string): string[] {
  if (!fs.existsSync(dir)) return [];
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  const results: string[] = [];

  for (const entry of entries) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...collectYamlFiles(fullPath, baseDir));
    } else if (entry.isFile() && entry.name.endsWith('.epart.yaml')) {
      results.push(fullPath);
    }
  }

  return results.sort((a, b) =>
    path.relative(baseDir, a).localeCompare(path.relative(baseDir, b), undefined, {
      numeric: true,
      sensitivity: 'base',
    }),
  );
}

/** Last result for each file, as only one changes at a time and checking them all is slow. */
const validated = new Map<string, { rawYaml: string; validation: ValidationResult }>();

function validateFile(filePath: string, rawYaml: string): ValidationResult {
  const known = validated.get(filePath);
  if (known?.rawYaml === rawYaml) return known.validation;
  const validation = validateEpartYaml(rawYaml);
  validated.set(filePath, { rawYaml, validation });
  return validation;
}

function loadFolder(studiesDir: string): StudyEntry[] {
  const files = collectYamlFiles(studiesDir, studiesDir);
  return files.map((filePath) => {
    const relativePath = path.relative(studiesDir, filePath).replace(/\\/g, '/');
    const filename = path.basename(filePath);
    const id = relativePath.replace(/\.epart\.yaml$/i, '');

    let rawYaml = '';
    let mtimeMs = Date.now();
    try {
      const stat = fs.statSync(filePath);
      mtimeMs = stat.mtimeMs;
      rawYaml = fs.readFileSync(filePath, 'utf-8');
    } catch (err) {
      return {
        id,
        filename,
        relativePath,
        mtimeMs,
        rawYaml: '',
        validation: {
          valid: false,
          errors: [
            {
              severity: 'error',
              code: 'READ_ERROR',
              message: `Failed to read file: ${err instanceof Error ? err.message : String(err)}`,
            },
          ],
          warnings: [],
        },
      };
    }

    const validation = validateFile(filePath, rawYaml);
    return {
      id,
      filename,
      relativePath,
      mtimeMs,
      rawYaml,
      validation,
    };
  });
}

/** The studies followed by the songs of the repertoire, which carry its prefix. */
function loadStudiesFromDisk(studiesDir: string, repertoireDir?: string): StudiesPayload {
  const studies = loadFolder(studiesDir);
  if (!repertoireDir) return { studies, updatedAt: Date.now() };
  const songs = loadFolder(repertoireDir).map((song) => ({
    ...song,
    id: REPERTOIRE_PREFIX + song.id,
    relativePath: REPERTOIRE_PREFIX + song.relativePath,
  }));
  // A folder of studies with the name of the prefix would share its ids with the songs
  const own = studies.filter(({ id }) => !id.startsWith(REPERTOIRE_PREFIX));
  return { studies: [...own, ...songs], updatedAt: Date.now() };
}

export function studiesPlugin(options: { studiesDir: string; repertoireDir?: string }): Plugin {
  const studiesDir = path.resolve(options.studiesDir);
  const repertoireDir = options.repertoireDir && path.resolve(options.repertoireDir);

  /** Folder that holds a study or song, and its path in there. */
  const locate = (target: string) =>
    repertoireDir && target.startsWith(REPERTOIRE_PREFIX)
      ? { dir: repertoireDir, target: target.slice(REPERTOIRE_PREFIX.length), prefix: REPERTOIRE_PREFIX }
      : { dir: studiesDir, target, prefix: '' };

  return {
    name: 'epart-studies-hot-reload',

    resolveId(id) {
      if (id === VIRTUAL_MODULE_ID) {
        return RESOLVED_VIRTUAL_ID;
      }
      return undefined;
    },

    load(id) {
      if (id === RESOLVED_VIRTUAL_ID) {
        const payload = loadStudiesFromDisk(studiesDir, repertoireDir);
        return `export const initialStudiesPayload = ${JSON.stringify(payload)};`;
      }
      return undefined;
    },

    configureServer(server: ViteDevServer) {
      // Watch the folders for any .epart.yaml changes
      const folders = [studiesDir, ...(repertoireDir ? [repertoireDir] : [])];
      for (const folder of folders) {
        fs.mkdirSync(folder, { recursive: true });
        server.watcher.add(folder);
      }

      const notifyChange = (eventName: string, filePath: string) => {
        const normalized = path.resolve(filePath);
        const folder = folders.find((dir) => normalized.startsWith(dir + path.sep));
        if (!folder || !normalized.endsWith('.epart.yaml')) return;

        const rel =
          (folder === repertoireDir ? REPERTOIRE_PREFIX : '') +
          path.relative(folder, normalized).replace(/\\/g, '/');
        const mod = server.moduleGraph.getModuleById(RESOLVED_VIRTUAL_ID);
        if (mod) {
          server.moduleGraph.invalidateModule(mod);
        }

        server.ws.send({
          type: 'custom',
          event: 'epart:studies-updated',
          data: {
            event: eventName,
            file: rel,
            updatedAt: Date.now(),
          },
        });
      };

      server.watcher.on('add', (p) => notifyChange('add', p));
      server.watcher.on('change', (p) => notifyChange('change', p));
      server.watcher.on('unlink', (p) => notifyChange('unlink', p));

      server.middlewares.use('/api/studies', (req, res, next) => {
        if (req.method === 'GET') {
          try {
            const payload = loadStudiesFromDisk(studiesDir, repertoireDir);
            res.statusCode = 200;
            res.setHeader('Content-Type', 'application/json; charset=utf-8');
            res.setHeader('Cache-Control', 'no-store');
            res.end(JSON.stringify(payload));
          } catch (err) {
            res.statusCode = 500;
            res.setHeader('Content-Type', 'application/json; charset=utf-8');
            res.end(
              JSON.stringify({
                error: err instanceof Error ? err.message : String(err),
              }),
            );
          }
          return;
        }

        if (req.method === 'POST') {
          // Requiring JSON forces a CORS preflight, so other sites cannot create studies. The
          // other methods always have one
          if (!/^application\/json\b/i.test(req.headers['content-type'] ?? '')) {
            res.statusCode = 415;
            res.setHeader('Content-Type', 'application/json; charset=utf-8');
            res.end(JSON.stringify({ ok: false, error: 'Envie o estudo como JSON.' }));
            return;
          }
          void (async () => {
            try {
              const body = await readJsonBody(req);
              const yaml = typeof body.yaml === 'string' ? body.yaml : '';
              const requestedName =
                typeof body.filename === 'string' && body.filename.trim()
                  ? body.filename
                  : typeof body.title === 'string' && body.title.trim()
                    ? body.title
                    : 'backing-custom';

              if (!yaml.trim()) {
                res.statusCode = 400;
                res.setHeader('Content-Type', 'application/json; charset=utf-8');
                res.end(JSON.stringify({ error: 'YAML content is required.' }));
                return;
              }

              const validation = validateEpartYaml(yaml);
              if (!validation.valid) {
                res.statusCode = 400;
                res.setHeader('Content-Type', 'application/json; charset=utf-8');
                res.end(
                  JSON.stringify({
                    error: 'YAML inválido segundo o validador @epart/core.',
                    errors: validation.errors,
                  }),
                );
                return;
              }

              const safeFilename = uniqueStudyFilename(
                studiesDir,
                sanitizeStudyFilename(requestedName),
              );
              const targetPath = path.resolve(studiesDir, safeFilename);
              if (!targetPath.startsWith(studiesDir + path.sep)) {
                res.statusCode = 400;
                res.setHeader('Content-Type', 'application/json; charset=utf-8');
                res.end(JSON.stringify({ error: 'Nome de arquivo inválido.' }));
                return;
              }

              if (!fs.existsSync(studiesDir)) {
                fs.mkdirSync(studiesDir, { recursive: true });
              }
              fs.writeFileSync(targetPath, yaml.endsWith('\n') ? yaml : `${yaml}\n`, {
                encoding: 'utf-8',
                flag: 'wx',
              });

              const relativePath = path.relative(studiesDir, targetPath).replace(/\\/g, '/');
              const id = relativePath.replace(/\.epart\.yaml$/i, '');
              notifyChange('add', targetPath);

              res.statusCode = 201;
              res.setHeader('Content-Type', 'application/json; charset=utf-8');
              res.end(
                JSON.stringify({
                  ok: true,
                  id,
                  filename: safeFilename,
                  relativePath,
                }),
              );
            } catch (err) {
              res.statusCode = 500;
              res.setHeader('Content-Type', 'application/json; charset=utf-8');
              res.end(
                JSON.stringify({
                  error: err instanceof Error ? err.message : String(err),
                }),
              );
            }
          })();
          return;
        }

        if (req.method === 'PUT') {
          void (async () => {
            const reply = (status: number, body: unknown) => {
              res.statusCode = status;
              res.setHeader('Content-Type', 'application/json; charset=utf-8');
              res.end(JSON.stringify(body));
            };
            try {
              const { relativePath, yaml, expectedYaml } = await readJsonBody(req);
              if (
                typeof relativePath !== 'string' ||
                typeof yaml !== 'string' ||
                (expectedYaml !== null && typeof expectedYaml !== 'string') ||
                (expectedYaml !== null && !yaml.trim())
              ) {
                return reply(400, { ok: false, error: 'Pedido de alteração incompleto.' });
              }
              // Not validated here: undoing a fix must be able to restore a study with errors
              const { dir, target } = locate(relativePath);
              const result =
                expectedYaml === null
                  ? restoreStudyFile(dir, target, yaml)
                  : await updateStudyFile(dir, target, yaml, expectedYaml);
              if (!result.ok) return reply(result.status, { ok: false, error: result.error });
              notifyChange(expectedYaml === null ? 'add' : 'change', result.targetPath);
              reply(200, { ok: true });
            } catch (err) {
              reply(500, { ok: false, error: err instanceof Error ? err.message : String(err) });
            }
          })();
          return;
        }

        if (req.method === 'DELETE') {
          void (async () => {
            try {
              const reqUrl = new URL(req.url ?? '/', 'http://localhost');
              const queryTarget =
                reqUrl.searchParams.get('id') ?? reqUrl.searchParams.get('relativePath') ?? '';
              let pathPart = '';
              try {
                pathPart = decodeURIComponent(reqUrl.pathname.replace(/^\/+/, ''));
              } catch {
                res.statusCode = 400;
                res.setHeader('Content-Type', 'application/json; charset=utf-8');
                res.end(JSON.stringify({ ok: false, error: 'URL inválida.' }));
                return;
              }

              let target = queryTarget.trim() || pathPart.trim();
              if (!target) {
                const body = await readJsonBody(req);
                if (typeof body.id === 'string' && body.id.trim()) {
                  target = body.id.trim();
                } else if (typeof body.relativePath === 'string' && body.relativePath.trim()) {
                  target = body.relativePath.trim();
                }
              }

              const { prefix, ...place } = locate(target);
              const result = deleteStudyFile(place.dir, place.target);
              if (!result.ok) {
                res.statusCode = result.status;
                res.setHeader('Content-Type', 'application/json; charset=utf-8');
                res.end(JSON.stringify({ ok: false, error: result.error }));
                return;
              }

              notifyChange('unlink', result.targetPath);

              res.statusCode = 200;
              res.setHeader('Content-Type', 'application/json; charset=utf-8');
              res.end(
                JSON.stringify({
                  ok: true,
                  id: prefix + result.id,
                  filename: result.filename,
                  relativePath: prefix + result.relativePath,
                  yaml: result.yaml,
                }),
              );
            } catch (err) {
              res.statusCode = 500;
              res.setHeader('Content-Type', 'application/json; charset=utf-8');
              res.end(
                JSON.stringify({
                  ok: false,
                  error: err instanceof Error ? err.message : String(err),
                }),
              );
            }
          })();
          return;
        }

        next();
      });
    },
  };
}
