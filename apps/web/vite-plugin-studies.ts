import fs from 'node:fs';
import path from 'node:path';
import type { Plugin, ViteDevServer } from 'vite';
import { validateEpartYaml } from '@epart/core';
import { errorStatus, guardApi, isJson, readJsonBody, sendJson } from './server/http';
import {
  deleteStudyFile,
  loadStudiesFromDisk,
  restoreStudyFile,
  sanitizeStudyFilename,
  uniqueStudyFilename,
  updateStudyFile,
} from './server/study-files';
import { REPERTOIRE_PREFIX } from './src/repertoire';

const VIRTUAL_MODULE_ID = 'virtual:epart-studies';
const RESOLVED_VIRTUAL_ID = '\0' + VIRTUAL_MODULE_ID;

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
      guardApi(server);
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

      const errorText = (err: unknown) => (err instanceof Error ? err.message : String(err));

      server.middlewares.use('/api/studies', (req, res, next) => {
        if (req.method === 'GET') {
          try {
            sendJson(res, 200, loadStudiesFromDisk(studiesDir, repertoireDir));
          } catch (err) {
            sendJson(res, 500, { error: errorText(err) });
          }
          return;
        }

        if (req.method === 'POST') {
          // So that other sites cannot create studies; the other methods always have a preflight
          if (!isJson(req)) {
            return sendJson(res, 415, { ok: false, error: 'Envie o estudo como JSON.' });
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
                return sendJson(res, 400, { error: 'YAML content is required.' });
              }

              const validation = validateEpartYaml(yaml);
              if (!validation.valid) {
                return sendJson(res, 400, {
                  error: 'YAML inválido segundo o validador @epart/core.',
                  errors: validation.errors,
                });
              }

              const safeFilename = uniqueStudyFilename(
                studiesDir,
                sanitizeStudyFilename(requestedName),
              );
              const targetPath = path.resolve(studiesDir, safeFilename);
              if (!targetPath.startsWith(studiesDir + path.sep)) {
                return sendJson(res, 400, { error: 'Nome de arquivo inválido.' });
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
              sendJson(res, 201, { ok: true, id, filename: safeFilename, relativePath });
            } catch (err) {
              sendJson(res, errorStatus(err), { error: errorText(err) });
            }
          })();
          return;
        }

        if (req.method === 'PUT') {
          void (async () => {
            try {
              const { relativePath, yaml, expectedYaml } = await readJsonBody(req);
              if (
                typeof relativePath !== 'string' ||
                typeof yaml !== 'string' ||
                (expectedYaml !== null && typeof expectedYaml !== 'string') ||
                (expectedYaml !== null && !yaml.trim())
              ) {
                return sendJson(res, 400, { ok: false, error: 'Pedido de alteração incompleto.' });
              }
              // Not validated here: undoing a fix must be able to restore a study with errors
              const { dir, target } = locate(relativePath);
              const result =
                expectedYaml === null
                  ? restoreStudyFile(dir, target, yaml)
                  : await updateStudyFile(dir, target, yaml, expectedYaml);
              if (!result.ok) {
                return sendJson(res, result.status, { ok: false, error: result.error });
              }
              notifyChange(expectedYaml === null ? 'add' : 'change', result.targetPath);
              sendJson(res, 200, { ok: true });
            } catch (err) {
              sendJson(res, errorStatus(err), { ok: false, error: errorText(err) });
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
                return sendJson(res, 400, { ok: false, error: 'URL inválida.' });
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
                return sendJson(res, result.status, { ok: false, error: result.error });
              }

              notifyChange('unlink', result.targetPath);
              sendJson(res, 200, {
                ok: true,
                id: prefix + result.id,
                filename: result.filename,
                relativePath: prefix + result.relativePath,
                yaml: result.yaml,
              });
            } catch (err) {
              sendJson(res, errorStatus(err), { ok: false, error: errorText(err) });
            }
          })();
          return;
        }

        next();
      });
    },
  };
}
