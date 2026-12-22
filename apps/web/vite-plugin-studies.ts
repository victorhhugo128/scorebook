import fs from 'node:fs';
import path from 'node:path';
import type { IncomingMessage } from 'node:http';
import type { Plugin, ViteDevServer } from 'vite';
import { validateEpartYaml, type ValidationResult } from '@epart/core';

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

function readJsonBody(req: IncomingMessage, maxBytes = 256 * 1024): Promise<Record<string, unknown>> {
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

function loadStudiesFromDisk(studiesDir: string): StudiesPayload {
  const files = collectYamlFiles(studiesDir, studiesDir);
  const studies: StudyEntry[] = files.map((filePath) => {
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

    const validation = validateEpartYaml(rawYaml);
    return {
      id,
      filename,
      relativePath,
      mtimeMs,
      rawYaml,
      validation,
    };
  });

  return {
    studies,
    updatedAt: Date.now(),
  };
}

export function studiesPlugin(options: { studiesDir: string }): Plugin {
  const studiesDir = path.resolve(options.studiesDir);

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
        const payload = loadStudiesFromDisk(studiesDir);
        return `export const initialStudiesPayload = ${JSON.stringify(payload)};`;
      }
      return undefined;
    },

    configureServer(server: ViteDevServer) {
      // Watch the studies directory for any .epart.yaml changes
      if (!fs.existsSync(studiesDir)) {
        fs.mkdirSync(studiesDir, { recursive: true });
      }
      server.watcher.add(studiesDir);

      const notifyChange = (eventName: string, filePath: string) => {
        const normalized = path.resolve(filePath);
        if (
          !normalized.startsWith(studiesDir) ||
          !normalized.endsWith('.epart.yaml')
        ) {
          return;
        }

        const rel = path.relative(studiesDir, normalized).replace(/\\/g, '/');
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
            const payload = loadStudiesFromDisk(studiesDir);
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

        next();
      });
    },
  };
}
