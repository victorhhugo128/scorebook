/*
 * The only file that talks to the AI service. It speaks the "chat completions" protocol that most
 * services offer, so changing service is a matter of settings, read from the root `.env`:
 *   AI_API_KEY   required
 *   AI_BASE_URL  address of the API, without `/chat/completions`
 *   AI_MODEL     model name
 *   AI_EFFORT    effort used when the interface does not choose one (see `effort.ts`)
 */
import { StudyGenerationError, type SendMessage } from './study-generator';
import type { ChatTurn } from './study-editor';
import type { AiEffort } from './effort';

const DEFAULT_BASE_URL = 'https://api.deepseek.com';
const DEFAULT_MODEL = 'deepseek-flash';
/** The service's own default is `high`, which takes minutes; the validator catches mistakes anyway. */
const DEFAULT_EFFORT = 'low';

/** The `AI_*` variables. */
export type ProviderEnv = Record<string, string | undefined>;

export interface ConversationOptions {
  env: ProviderEnv;
  signal: AbortSignal;
  /** The player's choice; when absent, `AI_EFFORT` or the default applies. */
  effort?: AiEffort;
  history?: readonly ChatTurn[];
}

interface Message {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

interface StreamChunk {
  choices?: Array<{ delta?: { content?: string | null }; finish_reason?: string | null }>;
  error?: { message?: string };
}

/** The service answered with an error status. */
class ProviderError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

/** The service could not be reached, or the connection dropped. */
class ConnectionError extends Error {}

/** Reads a streamed reply; streaming keeps long answers from hitting idle timeouts. */
async function readReply(
  body: ReadableStream<Uint8Array>,
): Promise<{ text: string; finishReason?: string }> {
  const decoder = new TextDecoder();
  let buffer = '';
  let text = '';
  let finishReason: string | undefined;

  const readLine = (line: string) => {
    const data = /^data:\s*(.*)$/.exec(line.trim())?.[1];
    if (!data || data === '[DONE]') return;
    const chunk = JSON.parse(data) as StreamChunk;
    if (chunk.error) throw new ProviderError(500, chunk.error.message ?? '');
    const choice = chunk.choices?.[0];
    text += choice?.delta?.content ?? '';
    finishReason = choice?.finish_reason ?? finishReason;
  };

  const reader = body.getReader();
  for (;;) {
    const { done, value } = await reader.read().catch((error: unknown) => {
      throw new ConnectionError(String(error));
    });
    buffer += done ? decoder.decode() : decoder.decode(value, { stream: true });
    const lines = buffer.split('\n');
    buffer = done ? '' : (lines.pop() ?? '');
    lines.forEach(readLine);
    if (done) return { text, finishReason };
  }
}

/** Opens a conversation that keeps its history, so corrections build on the previous reply. */
export function openConversation(
  system: string,
  { env, signal, effort: chosenEffort, history = [] }: ConversationOptions,
): SendMessage {
  const apiKey = env.AI_API_KEY?.trim();
  const baseUrl = (env.AI_BASE_URL?.trim() || DEFAULT_BASE_URL).replace(/\/+$/, '');
  const model = env.AI_MODEL?.trim() || DEFAULT_MODEL;
  // Other services may reject the parameter, so there it is only sent when asked for
  const effort =
    chosenEffort ??
    (env.AI_EFFORT?.trim() || (baseUrl === DEFAULT_BASE_URL ? DEFAULT_EFFORT : undefined));
  const messages: Message[] = [
    { role: 'system', content: system },
    ...history.map(({ role, text }) => ({ role, content: text })),
  ];

  return async (text) => {
    if (!apiKey) {
      throw new StudyGenerationError(
        'Nenhuma chave de IA encontrada. Preencha AI_API_KEY no arquivo .env do projeto.',
      );
    }
    messages.push({ role: 'user', content: text });
    const response = await fetch(`${baseUrl}/chat/completions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
      body: JSON.stringify({ model, messages, stream: true, reasoning_effort: effort }),
      signal,
    }).catch((error: unknown) => {
      throw new ConnectionError(String(error));
    });
    if (!response.ok || !response.body) {
      const detail = (await response.json().catch(() => null)) as StreamChunk | null;
      throw new ProviderError(response.status, detail?.error?.message ?? response.statusText);
    }

    const reply = await readReply(response.body);
    if (reply.finishReason === 'content_filter') {
      throw new StudyGenerationError('O modelo recusou este pedido. Tente reformulá-lo.');
    }
    if (reply.finishReason === 'length') {
      throw new StudyGenerationError('O estudo ficou longo demais. Peça menos compassos.');
    }
    // A reply cut short could still look like a valid, shorter study
    if (reply.finishReason !== 'stop' || !reply.text.trim()) {
      throw new StudyGenerationError('A resposta da IA veio incompleta. Tente de novo.');
    }
    messages.push({ role: 'assistant', content: reply.text });
    return reply.text;
  };
}

/** Explains a service failure to the player; undefined when it is not a known one. */
export function describeProviderError(error: unknown): string | undefined {
  if (error instanceof ConnectionError) {
    return 'Sem conexão com o serviço de IA. Confira a internet e o AI_BASE_URL no arquivo .env.';
  }
  if (!(error instanceof ProviderError)) return undefined;
  switch (error.status) {
    case 401:
      return 'O serviço de IA recusou a chave. Confira AI_API_KEY no arquivo .env.';
    case 402:
      return 'Sua conta no serviço de IA está sem saldo.';
    case 429:
      return 'Limite de uso da IA atingido. Aguarde um pouco e tente de novo.';
    default:
      return `O serviço de IA respondeu com erro ${error.status}: ${error.message}`;
  }
}
