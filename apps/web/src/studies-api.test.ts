import { afterEach, describe, expect, it, vi } from 'vitest';
import { createStudy, deleteStudy, listStudies, restoreStudy, updateStudy } from './studies-api';

/** What the page asked, once the server, or the lack of it, answers. */
function answer(reply: () => Response) {
  const fetch = vi.fn(async (_url: string, _init?: RequestInit) => reply());
  vi.stubGlobal('fetch', fetch);
  return () => {
    const [url, init] = fetch.mock.calls[0];
    return { url, method: init?.method, body: init?.body ? JSON.parse(String(init.body)) : undefined };
  };
}
const says = (body: unknown, status = 200) => () => Response.json(body, { status });
const offline = () => {
  throw new TypeError('Failed to fetch');
};
const page = () => new Response('<!doctype html>', { status: 404 });

afterEach(() => vi.unstubAllGlobals());

const CALLS = {
  create: () => createStudy('Um', 'x'),
  update: () => updateStudy('a.epart.yaml', 'x', 'y'),
  restore: () => restoreStudy('a.epart.yaml', 'x'),
  delete: () => deleteStudy('jazz/dó.epart.yaml'),
};

describe('client of /api/studies', () => {
  it('asks for each change', async () => {
    const asked = async (call: keyof typeof CALLS) => {
      const request = answer(says({ ok: true, filename: 'um.epart.yaml', yaml: 'x' }));
      expect(await CALLS[call]()).toMatchObject({ ok: true, filename: 'um.epart.yaml', yaml: 'x' });
      return request();
    };
    const url = '/api/studies';
    const relativePath = 'a.epart.yaml';
    expect(await asked('create')).toEqual({ url, method: 'POST', body: { title: 'Um', yaml: 'x' } });
    expect(await asked('update')).toEqual({
      url,
      method: 'PUT',
      body: { relativePath, yaml: 'x', expectedYaml: 'y' },
    });
    expect(await asked('restore')).toEqual({
      url,
      method: 'PUT',
      body: { relativePath, yaml: 'x', expectedYaml: null },
    });
    expect(await asked('delete')).toEqual({
      url: `${url}?relativePath=jazz%2Fd%C3%B3.epart.yaml`,
      method: 'DELETE',
      body: undefined,
    });
  });

  it('says why a change was refused', async () => {
    for (const call of Object.values(CALLS)) {
      answer(says({ ok: false, error: 'O arquivo mudou.' }, 409));
      expect(await call()).toEqual({ ok: false, error: 'O arquivo mudou.' });
    }
    answer(says({ error: 'YAML inválido.', errors: [{ message: 'linha 2' }, { message: 'x' }] }, 400));
    expect(await CALLS.create()).toEqual({ ok: false, error: 'YAML inválido. (linha 2)' });
  });

  it.each([
    [
      'create',
      'Não foi possível salvar em data/studies/.',
      'Endpoint local indisponível (disponível no servidor Vite dev).',
      'Endpoint local indisponível (disponível no servidor Vite dev).',
    ],
    [
      'update',
      'Não foi possível salvar.',
      'O servidor local não respondeu.',
      'O servidor local não respondeu.',
    ],
    [
      'restore',
      'Não foi possível restaurar.',
      'O servidor local não respondeu.',
      'O servidor local não respondeu.',
    ],
    [
      'delete',
      'Não foi possível deletar o estudo.',
      'Endpoint local indisponível (disponível no servidor Vite dev).',
      'Não foi possível deletar o estudo.',
    ],
  ] as const)('has a message for when %s fails without a reason', async (call, ...messages) => {
    const errors: unknown[] = [];
    for (const reply of [says({ ok: false }, 500), offline, page]) {
      answer(reply);
      errors.push(await CALLS[call]());
    }
    expect(errors).toEqual(messages.map((error) => ({ ok: false, error })));
  });

  it('lists the studies, or nothing when the server is off', async () => {
    const payload = { studies: [], updatedAt: 1 };
    answer(says(payload));
    expect(await listStudies()).toEqual(payload);
    for (const reply of [says({ error: 'x' }, 500), offline, page]) {
      answer(reply);
      expect(await listStudies()).toBeNull();
    }
  });
});
