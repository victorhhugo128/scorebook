import fs from 'node:fs';
import path from 'node:path';
import { setTimeout } from 'node:timers/promises';
import { validateEpartYaml, type ValidationResult } from '@epart/core';
import { REPERTOIRE_PREFIX } from '../src/repertoire';
import type { StudiesPayload, StudyEntry } from '../src/types/studies';
import { replaceFile } from './replace-file';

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
export function loadStudiesFromDisk(studiesDir: string, repertoireDir?: string): StudiesPayload {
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
