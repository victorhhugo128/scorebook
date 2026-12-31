import type { StudiesPayload } from './types/studies';

const API = '/api/studies';

/** How a change to a file went; the error can be shown as is. */
export type StudyResult<T = object> = ({ ok: true } & T) | { ok: false; error: string };

interface Messages {
  /** When the server refuses without saying why. */
  failed: string;
  /** When there is no server, or something else answers in its place. */
  offline: string;
  /** For an answer that is not from the server, when it is not the same as `offline`. */
  unreadable?: string;
}

interface Answer {
  ok?: boolean;
  error?: string;
  /** Problems found in the study, when that is the reason. */
  errors?: Array<{ message?: string }>;
}

async function change<T>(
  { failed, offline, unreadable = offline }: Messages,
  init: RequestInit,
  query = '',
): Promise<StudyResult<T>> {
  let res: Response;
  try {
    res = await fetch(API + query, init);
  } catch {
    return { ok: false, error: offline };
  }
  try {
    const data = (await res.json()) as Answer;
    if (res.ok && data.ok) return data as Answer & { ok: true } & T;
    const detail = data.errors?.[0]?.message;
    return { ok: false, error: `${data.error ?? failed}${detail ? ` (${detail})` : ''}` };
  } catch {
    return { ok: false, error: unreadable };
  }
}

const json = (method: string, body: object): RequestInit => ({
  method,
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(body),
});

/** Every study and song; null when the server does not answer. */
export async function listStudies(): Promise<StudiesPayload | null> {
  try {
    const res = await fetch(API, { cache: 'no-store' });
    return res.ok ? ((await res.json()) as StudiesPayload) : null;
  } catch {
    return null;
  }
}

const NO_ENDPOINT = 'Endpoint local indisponível (disponível no servidor Vite dev).';
const NO_ANSWER = 'O servidor local não respondeu.';

/** Creates a study, in a file named after its title. */
export const createStudy = (title: string, yaml: string) =>
  change<{ filename: string }>(
    { failed: 'Não foi possível salvar em data/studies/.', offline: NO_ENDPOINT },
    json('POST', { title, yaml }),
  );

/** Rewrites a study, unless its file no longer matches `expectedYaml`. */
export const updateStudy = (relativePath: string, yaml: string, expectedYaml: string) =>
  change(
    { failed: 'Não foi possível salvar.', offline: NO_ANSWER },
    json('PUT', { relativePath, yaml, expectedYaml }),
  );

/** Brings a deleted study back, unless another file took its place. */
export const restoreStudy = (relativePath: string, yaml: string) =>
  change(
    { failed: 'Não foi possível restaurar.', offline: NO_ANSWER },
    // Null: the file must not exist
    json('PUT', { relativePath, yaml, expectedYaml: null }),
  );

const DELETE_FAILED = 'Não foi possível deletar o estudo.';

/** Deletes a study and answers with what its file had. */
export const deleteStudy = (relativePath: string) =>
  change<{ yaml: string }>(
    { failed: DELETE_FAILED, offline: NO_ENDPOINT, unreadable: DELETE_FAILED },
    { method: 'DELETE' },
    `?relativePath=${encodeURIComponent(relativePath)}`,
  );
