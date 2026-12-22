import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AiEffort } from '../ai/effort';
import { describeProviderError, openConversation, type ProviderEnv } from '../ai/provider';

const line = (content: string, finish: string | null = null) =>
  `data: ${JSON.stringify({ choices: [{ delta: { content }, finish_reason: finish }] })}\n\n`;

/** Streams the text in small byte slices, splitting lines and accented characters. */
function streamed(text: string): Response {
  const bytes = new TextEncoder().encode(text);
  return new Response(
    new ReadableStream({
      start(controller) {
        for (let i = 0; i < bytes.length; i += 7) controller.enqueue(bytes.slice(i, i + 7));
        controller.close();
      },
    }),
  );
}

const fetchMock = vi.fn<typeof fetch>();
let env: ProviderEnv;
const open = (effort?: AiEffort) =>
  openConversation('sistema', { env, effort, signal: new AbortController().signal });
const describeFailure = () =>
  open()('oi').then(
    () => 'sem erro',
    (error: unknown) => describeProviderError(error) ?? (error as Error).message,
  );

describe('AI provider', () => {
  beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal('fetch', fetchMock);
    env = {
      AI_API_KEY: 'chave',
      AI_BASE_URL: 'https://ia.example/v1/',
      AI_MODEL: 'modelo',
    };
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('joins the streamed reply and keeps the conversation going', async () => {
    const ok = () =>
      streamed(`: keep-alive\n\n${line('Lição ')}${line('nº 1')}${line('', 'stop')}data: [DONE]\n\n`);
    fetchMock.mockImplementation(async () => ok());
    const send = open();
    expect(await send('primeiro')).toBe('Lição nº 1');
    await send('segundo');

    const [url, init] = fetchMock.mock.calls[1];
    expect(url).toBe('https://ia.example/v1/chat/completions');
    expect(init?.headers).toMatchObject({ Authorization: 'Bearer chave' });
    expect(JSON.parse(String(init?.body))).toMatchObject({
      model: 'modelo',
      messages: [
        { role: 'system', content: 'sistema' },
        { role: 'user', content: 'primeiro' },
        { role: 'assistant', content: 'Lição nº 1' },
        { role: 'user', content: 'segundo' },
      ],
    });
  });

  it('limits the thinking effort, but only sends it elsewhere on request', async () => {
    const effortSent = async (chosen?: AiEffort) => {
      fetchMock.mockResolvedValueOnce(streamed(line('ok', 'stop')));
      await open(chosen)('oi');
      return JSON.parse(String(fetchMock.mock.lastCall?.[1]?.body)).reasoning_effort;
    };
    expect(await effortSent()).toBeUndefined();
    expect(await effortSent('max')).toBe('max');
    env.AI_EFFORT = 'high';
    expect(await effortSent()).toBe('high');
    expect(await effortSent('none')).toBe('none');
    env.AI_EFFORT = '';
    env.AI_BASE_URL = '';
    expect(await effortSent()).toBe('low');
  });

  it('refuses replies that were cut short', async () => {
    fetchMock.mockResolvedValueOnce(streamed(line('title: A')));
    expect(await describeFailure()).toContain('incompleta');
    fetchMock.mockResolvedValueOnce(streamed(line('title: A', 'length')));
    expect(await describeFailure()).toContain('longo demais');
  });

  it('explains failures', async () => {
    fetchMock.mockResolvedValueOnce(new Response('{}', { status: 401 }));
    expect(await describeFailure()).toContain('recusou a chave');
    fetchMock.mockResolvedValueOnce(new Response('{}', { status: 402 }));
    expect(await describeFailure()).toContain('sem saldo');
    fetchMock.mockResolvedValueOnce(
      new Response('{"error":{"message":"bad model"}}', { status: 400 }),
    );
    expect(await describeFailure()).toContain('erro 400: bad model');
    fetchMock.mockRejectedValueOnce(new TypeError('fetch failed'));
    expect(await describeFailure()).toContain('Sem conexão');
  });

  it('asks for the key before calling anything', async () => {
    env.AI_API_KEY = '';
    expect(await describeFailure()).toContain('Preencha AI_API_KEY');
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
